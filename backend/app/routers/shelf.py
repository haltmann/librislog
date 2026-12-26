"""Bookshelf endpoints: shelf order, front-facing books, and spine photos."""

import logging
from typing import List

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlmodel import Session

from app.auth import require_user
from app.database import get_session
from app.models import Book, User
from app.schemas import ShelfArrange, ShelfItem, ShelfItemUpdate, ShelfMove
from app.services import shelf

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/shelf", tags=["shelf"])


def _own_book(book_id: int, user: User, session: Session) -> Book:
    book = session.get(Book, book_id)
    if not book or book.user_id != user.id:
        raise HTTPException(status_code=404, detail="Book not found")
    return book


@router.get("", response_model=List[ShelfItem])
def get_shelf(
    current_user: User = Depends(require_user),
    session: Session = Depends(get_session),
) -> List[ShelfItem]:
    """Return all books of the current user in shelf order."""
    assert current_user.id is not None
    return shelf.list_shelf(session, current_user.id)


@router.post("/move", response_model=List[ShelfItem])
def move_on_shelf(
    data: ShelfMove,
    current_user: User = Depends(require_user),
    session: Session = Depends(get_session),
) -> List[ShelfItem]:
    """Move a book or its whole series before another book (or to the end)."""
    assert current_user.id is not None
    if not shelf.move_book(session, current_user.id, data.book_id, data.before_book_id, data.whole_series):
        raise HTTPException(status_code=404, detail="Book not found")
    return shelf.list_shelf(session, current_user.id)


@router.post("/arrange", response_model=List[ShelfItem])
def arrange_shelf(
    data: ShelfArrange,
    current_user: User = Depends(require_user),
    session: Session = Depends(get_session),
) -> List[ShelfItem]:
    """Sort the shelf by title or author, or bring series together."""
    assert current_user.id is not None
    shelf.arrange(session, current_user.id, data.by)
    return shelf.list_shelf(session, current_user.id)


@router.patch("/books/{book_id}", response_model=ShelfItem)
def update_shelf_item(
    book_id: int,
    data: ShelfItemUpdate,
    current_user: User = Depends(require_user),
    session: Session = Depends(get_session),
) -> ShelfItem:
    """Turn a book so that its cover or its spine faces the front."""
    placement = shelf.get_or_create_placement(session, _own_book(book_id, current_user, session))
    placement.front_facing = data.front_facing
    session.commit()
    return shelf.shelf_item(book_id, placement)


@router.put("/books/{book_id}/spine", response_model=ShelfItem)
def upload_spine(
    book_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(require_user),
    session: Session = Depends(get_session),
) -> ShelfItem:
    """Store a photo of the book's spine, replacing an earlier one."""
    book = _own_book(book_id, current_user, session)
    assert current_user.id is not None
    body = file.file.read(shelf.MAX_SPINE_BYTES + 1)
    if len(body) > shelf.MAX_SPINE_BYTES:
        raise HTTPException(status_code=413, detail="The photo is too large.")
    stored = shelf.save_spine(body, current_user.id, book_id)
    if stored is None:
        raise HTTPException(status_code=422, detail="Not a usable JPEG, PNG or WebP image.")

    placement = shelf.get_or_create_placement(session, book)
    previous = placement.spine_filename
    placement.spine_filename, placement.spine_aspect = stored
    session.commit()
    if previous != placement.spine_filename:
        shelf.delete_spine_file(previous)
    logger.info("Stored spine photo for book id=%s", book_id)
    return shelf.shelf_item(book_id, placement)


@router.get("/books/{book_id}/spine")
def get_spine(
    book_id: int,
    current_user: User = Depends(require_user),
    session: Session = Depends(get_session),
) -> FileResponse:
    """Serve the spine photo of one of the current user's books."""
    placement = shelf.find_placement(session, _own_book(book_id, current_user, session))
    path = shelf.spine_path(placement.spine_filename) if placement and placement.spine_filename else None
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="No spine photo")
    return FileResponse(
        path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=31536000"}
    )


@router.delete("/books/{book_id}/spine", response_model=ShelfItem)
def delete_spine(
    book_id: int,
    current_user: User = Depends(require_user),
    session: Session = Depends(get_session),
) -> ShelfItem:
    """Remove the spine photo of a book."""
    placement = shelf.get_or_create_placement(session, _own_book(book_id, current_user, session))
    previous = placement.spine_filename
    placement.spine_filename = placement.spine_aspect = None
    session.commit()
    shelf.delete_spine_file(previous)
    return shelf.shelf_item(book_id, placement)
