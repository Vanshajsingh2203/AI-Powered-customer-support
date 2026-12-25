"""
Admin knowledge-base document management.

Mounted at /api/v1/admin/knowledge (see app/api/v1/router.py).
Every route requires the ADMIN role. Endpoints own the transaction:
services flush, endpoints commit or roll back.
"""

import logging
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.background import (
    SessionFactory,
    get_background_session_factory,
    schedule_document_job,
)
from app.core.permissions import require_roles
from app.database.session import get_db
from app.models.knowledge import KnowledgeDocument
from app.models.user import User
from app.schemas.knowledge import (
    KnowledgeChunkListResponse,
    KnowledgeChunkResponse,
    KnowledgeDocumentListResponse,
    KnowledgeDocumentResponse,
    KnowledgeDocumentStatus,
    KnowledgeDocumentUpdate,
)
from app.services import knowledge_service

logger = logging.getLogger(__name__)

router = APIRouter()


async def _get_document_or_404(db: AsyncSession, document_id: UUID) -> KnowledgeDocument:
    document = await knowledge_service.get_document(db, document_id)
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    return document


@router.post(
    "/documents",
    response_model=KnowledgeDocumentResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    title: str | None = Form(default=None, max_length=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
    session_factory: SessionFactory = Depends(get_background_session_factory),
):
    """
    Upload a PDF or TXT file (max 10 MB). The document is stored as PENDING
    and processed in the background; poll the document to see its status.
    """
    upload = await knowledge_service.read_and_validate_upload(file)

    try:
        document = await knowledge_service.create_document(
            db,
            upload=upload,
            uploaded_by=current_user,
            title=title,
        )
        await db.commit()
    except HTTPException:
        await db.rollback()
        raise
    except IntegrityError:
        # Two identical uploads at the same moment: the unique hash wins.
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A document with exactly the same content already exists.",
        )
    except Exception:
        await db.rollback()
        raise

    # The bytes are saved; do not keep them attached to this session.
    db.expire(document, ["file_data"])

    schedule_document_job(
        background_tasks,
        knowledge_service.process_document,
        document.id,
        session_factory=session_factory,
    )
    return document


@router.get("/documents", response_model=KnowledgeDocumentListResponse)
async def list_documents(
    status_filter: KnowledgeDocumentStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    documents, total = await knowledge_service.list_documents(db, status_filter, page, limit)
    return KnowledgeDocumentListResponse(
        items=[KnowledgeDocumentResponse.model_validate(document) for document in documents],
        total=total,
        page=page,
        limit=limit,
        total_pages=knowledge_service.page_count_for(total, limit),
    )


@router.get("/documents/{document_id}", response_model=KnowledgeDocumentResponse)
async def get_document(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    return await _get_document_or_404(db, document_id)


@router.get("/documents/{document_id}/chunks", response_model=KnowledgeChunkListResponse)
async def list_document_chunks(
    document_id: UUID,
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    await _get_document_or_404(db, document_id)
    chunks, total = await knowledge_service.list_chunks(db, document_id, page, limit)
    return KnowledgeChunkListResponse(
        document_id=document_id,
        items=[KnowledgeChunkResponse.model_validate(chunk) for chunk in chunks],
        total=total,
        page=page,
        limit=limit,
        total_pages=knowledge_service.page_count_for(total, limit),
    )


@router.post(
    "/documents/{document_id}/reprocess",
    response_model=KnowledgeDocumentResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def reprocess_document(
    document_id: UUID,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
    session_factory: SessionFactory = Depends(get_background_session_factory),
):
    """
    Process a READY or FAILED document again (its chunks are replaced).
    Returns 409 if it is already PENDING or PROCESSING.
    """
    document = await _get_document_or_404(db, document_id)

    try:
        await knowledge_service.mark_for_reprocessing(db, document)
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    schedule_document_job(
        background_tasks,
        knowledge_service.process_document,
        document.id,
        session_factory=session_factory,
    )
    return document


@router.patch("/documents/{document_id}", response_model=KnowledgeDocumentResponse)
async def update_document(
    document_id: UUID,
    data: KnowledgeDocumentUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    """Rename and/or publish. Only READY documents can be published."""
    document = await _get_document_or_404(db, document_id)

    try:
        await knowledge_service.update_document(
            db,
            document,
            title=data.title,
            is_published=data.is_published,
        )
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return document


@router.delete("/documents/{document_id}")
async def delete_document(
    document_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_roles("ADMIN")),
):
    """Delete a document and (through the database cascade) all its chunks."""
    try:
        deleted = await knowledge_service.delete_document(db, document_id)
        if not deleted:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return {"message": "Document deleted successfully"}
