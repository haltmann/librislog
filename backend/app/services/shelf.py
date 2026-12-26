"""Bookshelf view: shelf order, front-facing books, and spine photos.

Spine photos are decoded with Pillow, scaled down, stripped of metadata and
written atomically to ``settings.spines_dir``. They are private: unlike covers
they show the owner's own shelf, so they are only served to their owner.
"""

import hashlib
import io
import logging
import os
import time
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlmodel import Session, col, select

from app.config import settings
from app.models import Book, ShelfPlacement
from app.schemas import ShelfItem
from app.services.authors import load_authors_batch

logger = logging.getLogger(__name__)

MAX_SPINE_BYTES = 10 * 1024 * 1024
_MAX_SPINE_PIXELS = 40_000_000
_MAX_SPINE_SIZE = (800, 1200)
_ALLOWED_FORMATS = ("JPEG", "PNG", "WEBP")


def ordered_books(session: Session, user_id: int) -> list[tuple[Book, ShelfPlacement | None]]:
    """Return every book of a user in shelf order, new books last."""
    return list(
        session.exec(
            select(Book, ShelfPlacement)
            .join(ShelfPlacement, col(ShelfPlacement.book_id) == col(Book.id), isouter=True)
            .where(Book.user_id == user_id)
            .order_by(
                col(ShelfPlacement.position).is_(None),
                col(ShelfPlacement.position),
                col(Book.date_added),
                col(Book.id),
            )
        ).all()
    )


def shelf_item(book_id: int, placement: ShelfPlacement | None) -> ShelfItem:
    """Build the API representation of one book on the shelf."""
    if placement is None:
        return ShelfItem(book_id=book_id)
    url = None
    if placement.spine_filename:
        # The digest in the query changes with the photo, so browsers may cache it.
        version = placement.spine_filename.rsplit("__", 1)[-1].split(".")[0]
        url = f"/api/shelf/books/{book_id}/spine?v={version}"
    return ShelfItem(
        book_id=book_id,
        front_facing=placement.front_facing,
        spine_url=url,
        spine_aspect=placement.spine_aspect,
    )


def list_shelf(session: Session, user_id: int) -> list[ShelfItem]:
    """Return the whole shelf of a user in shelf order."""
    return [shelf_item(book.id or 0, placement) for book, placement in ordered_books(session, user_id)]


def find_placement(session: Session, book: Book) -> ShelfPlacement | None:
    """Return the placement row of a book, if it has one."""
    return session.exec(select(ShelfPlacement).where(ShelfPlacement.book_id == book.id)).first()


def get_or_create_placement(session: Session, book: Book) -> ShelfPlacement:
    """Return the placement row of a book, adding a blank one when missing."""
    placement = find_placement(session, book)
    if placement is None:
        placement = ShelfPlacement(book_id=book.id or 0, user_id=book.user_id)
        session.add(placement)
    return placement


def _store_order(session: Session, rows: list[tuple[Book, ShelfPlacement | None]]) -> None:
    for position, (book, placement) in enumerate(rows):
        if placement is None:
            placement = ShelfPlacement(book_id=book.id or 0, user_id=book.user_id)
        placement.position = position
        session.add(placement)
    session.commit()


def move_book(session: Session, user_id: int, book_id: int, before_book_id: int | None) -> bool:
    """Move a book before another one, or to the end. False when a book is unknown."""
    rows = ordered_books(session, user_id)
    ids = [book.id for book, _ in rows]
    if book_id not in ids or (before_book_id is not None and before_book_id not in ids):
        return False
    if book_id == before_book_id:
        return True
    row = rows.pop(ids.index(book_id))
    ids.remove(book_id)
    rows.insert(len(rows) if before_book_id is None else ids.index(before_book_id), row)
    _store_order(session, rows)
    return True


def arrange(session: Session, user_id: int, by: str) -> None:
    """Sort the whole shelf by title or by the surname of the first author."""
    rows = ordered_books(session, user_id)
    authors = load_authors_batch(session, [book.id or 0 for book, _ in rows])

    def key(row: tuple[Book, ShelfPlacement | None]) -> tuple:
        book = row[0]
        title = book.title.casefold()
        if by == "title":
            return (title,)
        names = authors.get(book.id or 0) or []
        surname = names[0].split()[-1].casefold() if names and names[0].strip() else ""
        # Books without an author go last instead of first.
        return (not surname, surname, names[0].casefold() if names else "", title)

    _store_order(session, sorted(rows, key=key))


def save_spine(body: bytes, user_id: int, book_id: int) -> tuple[str, float] | None:
    """Normalise and store a spine photo.

    Returns ``(filename, aspect)`` or None when the bytes are not a usable image.
    """
    try:
        with Image.open(io.BytesIO(body), formats=_ALLOWED_FORMATS) as source:
            if source.width * source.height > _MAX_SPINE_PIXELS:
                logger.warning("Spine photo is too large: %dx%d", source.width, source.height)
                return None
            image = ImageOps.exif_transpose(source).convert("RGB")
            image.thumbnail(_MAX_SPINE_SIZE, Image.Resampling.LANCZOS)
            output = io.BytesIO()
            image.save(output, format="JPEG", quality=86)
            aspect = image.width / image.height
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError, ValueError) as exc:
        logger.warning("Spine photo could not be decoded: %s", exc)
        return None

    encoded = output.getvalue()
    digest = hashlib.sha256(encoded).hexdigest()[:32]
    filename = f"{user_id}__{book_id}__{digest}.jpg"
    directory = Path(settings.spines_dir)
    directory.mkdir(parents=True, exist_ok=True)
    tmp_path = directory / f"{filename}.tmp"
    tmp_path.write_bytes(encoded)
    os.replace(tmp_path, directory / filename)
    return filename, aspect


def spine_path(filename: str) -> Path:
    """Return the path of a stored spine photo, never leaving the spine directory."""
    return Path(settings.spines_dir) / Path(filename).name


def delete_spine_file(filename: str | None) -> None:
    """Delete a stored spine photo if there is one."""
    if not filename:
        return
    try:
        spine_path(filename).unlink(missing_ok=True)
    except OSError as exc:
        logger.warning("Failed to delete spine photo %s: %s", filename, exc)


def delete_placements(
    session: Session, *, book_id: int | None = None, user_id: int | None = None
) -> None:
    """Delete the shelf rows and spine photos of a book or of a whole user."""
    statement = select(ShelfPlacement)
    if book_id is not None:
        statement = statement.where(ShelfPlacement.book_id == book_id)
    elif user_id is not None:
        statement = statement.where(ShelfPlacement.user_id == user_id)
    else:
        raise ValueError("book_id or user_id is required")
    for placement in session.exec(statement).all():
        delete_spine_file(placement.spine_filename)
        session.delete(placement)


def cleanup_orphan_spines(session: Session, grace_minutes: int = 60) -> int:
    """Delete spine photos on disk that no shelf row refers to any more."""
    directory = Path(settings.spines_dir)
    if not directory.exists():
        return 0
    referenced = set(session.exec(select(ShelfPlacement.spine_filename)).all())
    cutoff = time.time() - grace_minutes * 60
    deleted = 0
    for path in directory.iterdir():
        if path.is_file() and path.name not in referenced and path.stat().st_mtime <= cutoff:
            delete_spine_file(path.name)
            deleted += 1
    return deleted
