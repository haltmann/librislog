"""Tests for the bookshelf: order, front-facing books, and spine photos."""

import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, inspect, text
from sqlmodel import Session, select

from app.config import settings
from app.database import ensure_shelf_schema
from app.models import Book, ShelfPlacement, User
from app.services.shelf import cleanup_orphan_spines
from app.services.user_deletion import cleanup_orphaned_user_data, delete_user_account_data


@pytest.fixture(autouse=True)
def spines_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    directory = tmp_path / "spines"
    monkeypatch.setattr(settings, "spines_dir", str(directory))
    monkeypatch.setattr(settings, "covers_dir", str(tmp_path / "covers"))
    return directory


def add_book(client: TestClient, title: str, author: str = "Jane Tester") -> int:
    response = client.post("/api/books", json={
        "title": title, "authors": [author], "page_count": 100, "acquisition_status": "owned",
    })
    assert response.status_code == 201, response.text
    return response.json()["id"]


def photo(color: str = "red", size: tuple[int, int] = (100, 1000), fmt: str = "JPEG") -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", size, color).save(buffer, format=fmt)
    return buffer.getvalue()


def upload(client: TestClient, book_id: int, body: bytes | None = None):
    return client.put(
        f"/api/shelf/books/{book_id}/spine", files={"file": ("spine.jpg", body or photo(), "image/jpeg")}
    )


def order(client: TestClient) -> list[int]:
    return [item["book_id"] for item in client.get("/api/shelf").json()]


@pytest.fixture(name="foreign_book")
def foreign_book_fixture(session: Session, client: TestClient) -> int:
    user = User(firstname="Other", lastname="User", email="other@example.com", hashed_password="x")
    session.add(user)
    session.commit()
    book = Book(title="Foreign", user_id=user.id, page_count=1)
    session.add(book)
    session.commit()
    assert book.id is not None
    return book.id


def test_new_books_stand_at_the_end(client: TestClient) -> None:
    a, b, c = (add_book(client, t) for t in "ABC")
    assert order(client) == [a, b, c]
    moved = client.post("/api/shelf/move", json={"book_id": c, "before_book_id": a})
    assert [item["book_id"] for item in moved.json()] == [c, a, b]
    d = add_book(client, "D")
    assert order(client) == [c, a, b, d]
    client.post("/api/shelf/move", json={"book_id": c})
    assert order(client) == [a, b, d, c]
    client.post("/api/shelf/move", json={"book_id": a, "before_book_id": a})
    assert order(client) == [a, b, d, c]


def test_arrange_by_title_and_author(client: TestClient) -> None:
    a = add_book(client, "Zebra", "Anna Adler")
    b = add_book(client, "apfel", "Bert Zander")
    c = add_book(client, "Mitte", "Zoe Berg")
    client.post("/api/shelf/arrange", json={"by": "title"})
    assert order(client) == [b, c, a]
    client.post("/api/shelf/arrange", json={"by": "author"})
    assert order(client) == [a, c, b]
    assert client.post("/api/shelf/arrange", json={"by": "colour"}).status_code == 422


def test_front_facing(client: TestClient) -> None:
    book_id = add_book(client, "A")
    response = client.patch(f"/api/shelf/books/{book_id}", json={"front_facing": True})
    assert response.json()["front_facing"] is True
    assert client.get("/api/shelf").json()[0]["front_facing"] is True


def test_spine_photo_lifecycle(client: TestClient, spines_dir: Path) -> None:
    book_id = add_book(client, "A")
    assert client.get(f"/api/shelf/books/{book_id}/spine").status_code == 404

    item = upload(client, book_id).json()
    assert item["spine_aspect"] == pytest.approx(0.1)
    image = client.get(item["spine_url"])
    assert image.status_code == 200
    assert image.headers["content-type"] == "image/jpeg"
    assert "private" in image.headers["cache-control"]

    replaced = upload(client, book_id, photo("blue", (400, 2400), "PNG")).json()
    assert replaced["spine_url"] != item["spine_url"]
    assert len(list(spines_dir.iterdir())) == 1
    with Image.open(next(spines_dir.iterdir())) as stored:
        assert stored.size == (200, 1200)

    assert client.delete(f"/api/shelf/books/{book_id}/spine").json()["spine_url"] is None
    assert list(spines_dir.iterdir()) == []


def test_spine_rejects_unusable_files(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    book_id = add_book(client, "A")
    assert upload(client, book_id, b"no image").status_code == 422
    assert upload(client, book_id, photo(fmt="GIF")).status_code == 422
    monkeypatch.setattr("app.services.shelf.MAX_SPINE_BYTES", 10)
    assert upload(client, book_id).status_code == 413


def test_other_users_books_are_out_of_reach(client: TestClient, foreign_book: int) -> None:
    own = add_book(client, "A")
    assert order(client) == [own]
    base = f"/api/shelf/books/{foreign_book}"
    assert upload(client, foreign_book).status_code == 404
    assert client.get(f"{base}/spine").status_code == 404
    assert client.delete(f"{base}/spine").status_code == 404
    assert client.patch(base, json={"front_facing": True}).status_code == 404
    assert client.post("/api/shelf/move", json={"book_id": foreign_book}).status_code == 404
    assert client.post(
        "/api/shelf/move", json={"book_id": own, "before_book_id": foreign_book}
    ).status_code == 404


def test_shelf_requires_login(client: TestClient) -> None:
    client.headers.pop("X-API-Key", None)
    assert client.get("/api/shelf").status_code == 401


def test_deleting_a_book_removes_row_and_photo(
    client: TestClient, session: Session, spines_dir: Path
) -> None:
    book_id = add_book(client, "A")
    upload(client, book_id)
    assert client.delete(f"/api/books/{book_id}").status_code == 204
    assert session.exec(select(ShelfPlacement)).all() == []
    assert list(spines_dir.iterdir()) == []


def test_deleting_an_account_removes_rows_and_photos(
    client: TestClient, session: Session, spines_dir: Path
) -> None:
    upload(client, add_book(client, "A"))
    user = session.exec(select(User)).one()
    delete_user_account_data(session, user, settings.covers_dir)
    session.commit()
    assert session.exec(select(ShelfPlacement)).all() == []
    assert list(spines_dir.iterdir()) == []


def test_startup_sweep_and_file_cleanup(
    client: TestClient, session: Session, spines_dir: Path, tmp_path: Path
) -> None:
    kept = add_book(client, "A")
    upload(client, kept)
    # A book deleted by a release that does not know the shelf leaves its row behind.
    session.add(ShelfPlacement(book_id=9999, user_id=1, spine_filename="1__9999__x.jpg"))
    session.commit()
    (spines_dir / "1__9999__x.jpg").write_bytes(b"x")

    counts = cleanup_orphaned_user_data(session, settings.covers_dir, str(tmp_path / "avatars"))
    assert counts == {"shelf_placement": 1}
    assert cleanup_orphan_spines(session, grace_minutes=60) == 0
    assert cleanup_orphan_spines(session, grace_minutes=-1) == 1
    assert len(list(spines_dir.iterdir())) == 1


def add_volume(client: TestClient, title: str, position: float | None, series: str = "Saga", author: str = "Jane Tester") -> int:
    response = client.post("/api/books", json={
        "title": title, "authors": [author], "page_count": 100,
        "series": series, "series_position": position,
    })
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_series_is_stored_changed_and_cleared(client: TestClient) -> None:
    book_id = add_volume(client, "One", 1.5, "  Saga ")
    assert client.get(f"/api/books/{book_id}").json()["series"] == "Saga"
    assert client.get("/api/books", params={"q": "saga"}).json()["total"] == 1
    assert client.get("/api/books", params={"q": "series:sag"}).json()["books"][0]["series_position"] == 1.5
    assert client.get("/api/books/suggestions/series", params={"q": "sa"}).json() == {"suggestions": ["Saga"]}
    cleared = client.patch(f"/api/books/{book_id}", json={"series": " "}).json()
    assert (cleared["series"], cleared["series_position"]) == (None, None)
    assert client.patch(f"/api/books/{book_id}", json={"series_position": -1}).status_code == 422


def test_new_volumes_join_their_series(client: TestClient) -> None:
    a = add_book(client, "A")
    two = add_volume(client, "Two", 2)
    b = add_book(client, "B")
    assert order(client) == [a, two, b]
    three = add_volume(client, "Three", 3, "SAGA")
    one = add_volume(client, "One", 1)
    unnumbered = add_volume(client, "Extra", None)
    assert order(client) == [a, one, two, three, unnumbered, b]
    client.patch(f"/api/books/{b}", json={"series": "Saga", "series_position": 2.5})
    assert order(client) == [a, one, two, b, three, unnumbered]


def test_editing_other_fields_keeps_the_place(client: TestClient) -> None:
    one, two = add_volume(client, "One", 1), add_volume(client, "Two", 2)
    client.post("/api/shelf/move", json={"book_id": one})
    client.patch(f"/api/books/{one}", json={"notes": "x", "series": "Saga", "series_position": 1})
    assert order(client) == [two, one]


def test_whole_series_moves_in_order(client: TestClient) -> None:
    a, b = add_book(client, "A"), add_book(client, "B")
    one, two, three = (add_volume(client, str(n), n) for n in (1, 2, 3))
    client.post("/api/shelf/move", json={"book_id": three, "before_book_id": a})
    assert order(client) == [three, a, b, one, two]

    def move(before: int | None) -> list[int]:
        body = {"book_id": two, "before_book_id": before, "whole_series": True}
        return [i["book_id"] for i in client.post("/api/shelf/move", json=body).json()]

    assert move(b) == [a, one, two, three, b]
    client.post("/api/shelf/move", json={"book_id": three, "before_book_id": one})
    assert move(three) == [a, one, two, three, b]
    assert move(None) == [a, b, one, two, three]
    assert move(a) == [one, two, three, a, b]


def test_arranging_keeps_series_together(client: TestClient) -> None:
    z = add_book(client, "Zebra", "Ann Adams")
    two = add_volume(client, "A second", 2, "Middle", "Bob Baker")
    b = add_book(client, "Beta", "Cid Clark")
    one = add_volume(client, "Z first", 1, "Middle", "Bob Baker")
    client.post("/api/shelf/move", json={"book_id": one})
    assert order(client) == [z, two, b, one]
    client.post("/api/shelf/arrange", json={"by": "series"})
    assert order(client) == [z, one, two, b]
    client.post("/api/shelf/arrange", json={"by": "title"})
    assert order(client) == [b, one, two, z]
    client.post("/api/shelf/arrange", json={"by": "author"})
    assert order(client) == [z, one, two, b]


def test_ensure_shelf_schema_adds_the_series_columns() -> None:
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE book (id INTEGER PRIMARY KEY, title VARCHAR)"))
    ensure_shelf_schema(engine)
    ensure_shelf_schema(engine)
    names = [column["name"] for column in inspect(engine).get_columns("book")]
    assert names == ["id", "title", "shelf_series", "shelf_series_position"]
    engine.dispose()


def test_ensure_shelf_schema_is_repeatable() -> None:
    engine = create_engine("sqlite://")
    ensure_shelf_schema(engine)
    ensure_shelf_schema(engine)
    assert inspect(engine).get_table_names() == ["shelf_placement"]
    engine.dispose()
