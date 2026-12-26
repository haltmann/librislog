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

ShelfRow = tuple[Book, ShelfPlacement | None]


def ordered_books(session: Session, user_id: int) -> list[ShelfRow]:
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


def _store_order(session: Session, rows: list[ShelfRow]) -> None:
    for position, (book, placement) in enumerate(rows):
        if placement is None:
            placement = ShelfPlacement(book_id=book.id or 0, user_id=book.user_id)
        placement.position = position
        session.add(placement)
    session.commit()


def _series_key(book: Book) -> str | None:
    return book.series.casefold() if book.series else None


def _volume_key(row: ShelfRow) -> tuple:
    """Sort key inside a series. Volumes without a number go last."""
    book = row[0]
    return (book.series_position is None, book.series_position or 0, book.title.casefold())


def _groups(rows: list[ShelfRow]) -> list[list[ShelfRow]]:
    """Split the shelf into series (volumes in order) and single books."""
    series: dict[str, list[ShelfRow]] = {}
    groups: list[list[ShelfRow]] = []
    for row in rows:
        key = _series_key(row[0])
        if key is not None and key in series:
            series[key].append(row)
            continue
        group = [row]
        groups.append(group)
        if key is not None:
            series[key] = group
    for group in series.values():
        group.sort(key=_volume_key)
    return groups


def move_book(
    session: Session,
    user_id: int,
    book_id: int,
    before_book_id: int | None,
    whole_series: bool = False,
) -> bool:
    """Move a book before another one, or to the end. False when a book is unknown.

    With ``whole_series`` all volumes move along and are put in series order. A
    target inside the series then means: put it in order where it stands.
    """
    rows = ordered_books(session, user_id)
    by_id = {book.id: (book, placement) for book, placement in rows}
    if book_id not in by_id or (before_book_id is not None and before_book_id not in by_id):
        return False
    moved = [by_id[book_id]]
    key = _series_key(moved[0][0])
    if whole_series and key is not None:
        moved = sorted((row for row in rows if _series_key(row[0]) == key), key=_volume_key)
    moved_ids = {book.id for book, _ in moved}
    rest = [row for row in rows if row[0].id not in moved_ids]
    ids = [book.id for book, _ in rows]
    if before_book_id is None:
        index = len(rest)
    else:
        # Everything in front of the target stays in front of it. If the target itself
        # moves, the series goes where its first volume stands now.
        stop = (
            min(ids.index(i) for i in moved_ids)
            if before_book_id in moved_ids
            else ids.index(before_book_id)
        )
        index = sum(1 for i in ids[:stop] if i not in moved_ids)
    _store_order(session, rest[:index] + moved + rest[index:])
    return True


def place_in_series(session: Session, book: Book) -> None:
    """Put a book next to the other volumes of its series, if there are any.

    It goes right behind the volume before it, or in front of the one after it. The
    other books keep the places the owner gave them.
    """
    key = _series_key(book)
    if key is None or book.user_id is None:
        return
    rows = ordered_books(session, book.user_id)
    own = next(row for row in rows if row[0].id == book.id)
    rest = [row for row in rows if row[0].id != book.id]
    volumes = [(_volume_key(row), index) for index, row in enumerate(rest) if _series_key(row[0]) == key]
    if not volumes:
        return
    before = [volume for volume in volumes if volume[0] <= _volume_key(own)]
    index = max(before)[1] + 1 if before else min(volumes)[1]
    _store_order(session, [*rest[:index], own, *rest[index:]])


def arrange(session: Session, user_id: int, by: str) -> None:
    """Sort the whole shelf by title or by the surname of the first author.

    A series counts as one unit that stands under its name and its first volume's
    author. ``series`` keeps the order and only brings the volumes together.
    """
    rows = ordered_books(session, user_id)
    groups = _groups(rows)
    if by == "series":
        _store_order(session, [row for group in groups for row in group])
        return
    authors = load_authors_batch(session, [book.id or 0 for book, _ in rows])

    def key(group: list[ShelfRow]) -> tuple:
        book = group[0][0]
        title = (book.series or book.title).casefold()
        if by == "title":
            return (title,)
        names = authors.get(book.id or 0) or []
        surname = names[0].split()[-1].casefold() if names and names[0].strip() else ""
        # Books without an author go last instead of first.
        return (not surname, surname, names[0].casefold() if names else "", title)

    _store_order(session, [row for group in sorted(groups, key=key) for row in group])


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
