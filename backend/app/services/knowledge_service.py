"""
Knowledge-base documents: upload validation, management and processing.

Transaction rules follow the rest of the app: functions used by endpoints
only ``flush()``; the endpoint commits. The background job
``process_document`` is the exception: it runs after the response, owns
its sessions (from the injected ``session_factory``) and commits itself.
"""

import asyncio
import hashlib
import logging
import math
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.ingestion.chunking import TextChunk, chunk_limits_for, chunk_pages
from app.ai.ingestion.cleaning import clean_pages
from app.ai.ingestion.extraction import (
    DocumentProcessingError,
    decode_text_bytes,
    extract_pages,
    is_pdf_bytes,
)
from app.ai.services import embedding_service
from app.ai.services.embedding_service import (
    EmbeddingError,
    EmbeddingModelUnavailableError,
    EmbeddingNotConfiguredError,
    EmbeddingRateLimitError,
    EmbeddingTimeoutError,
)
from app.config import settings
from app.core.background import SessionFactory
from app.models.knowledge import KnowledgeChunk, KnowledgeDocument
from app.models.user import User

logger = logging.getLogger(__name__)

MAX_KNOWLEDGE_FILE_SIZE = 10 * 1024 * 1024  # 10 MB
READ_CHUNK_SIZE = 1024 * 1024               # stream uploads 1 MB at a time
ALLOWED_EXTENSIONS = {".pdf": "PDF", ".txt": "TXT"}

# A PDF with less extracted text than this is treated as image-only.
MIN_EXTRACTED_CHARS = 20

NO_TEXT_MESSAGE = (
    "No extractable text was found. Scanned (image-only) PDFs need OCR, "
    "which is not supported."
)
UNEXPECTED_ERROR_MESSAGE = "Processing failed due to an unexpected error. Please try reprocessing."
INTERRUPTED_MESSAGE = (
    "Processing was interrupted because the server restarted. Please reprocess the document."
)
EMBEDDING_NOT_CONFIGURED_MESSAGE = (
    "Embeddings are enabled but the embedding model or dimension is not configured. "
    "Fix the configuration, then reprocess the document."
)
EMBEDDING_RATE_LIMIT_MESSAGE = (
    "The embedding service's rate limit or free quota was reached. "
    "Please reprocess the document later."
)
EMBEDDING_MODEL_UNAVAILABLE_MESSAGE = (
    "The local embedding model is not available on the server. "
    "Download it (scripts/download_embedding_model.py), then reprocess the document."
)
EMBEDDING_TIMEOUT_MESSAGE ="The embedding service did not respond in time. Please try reprocessing."
EMBEDDING_FAILED_MESSAGE = "Creating embeddings failed. Please try reprocessing."
# Prefix used when a reprocess fails but the previous version is kept.
PREVIOUS_VERSION_KEPT_PREFIX = "The last reprocessing failed; the previous version is still in use. Reason: "


@dataclass(frozen=True)
class ValidatedUpload:
    """An upload that passed every check, ready to be stored."""

    original_filename: str
    file_type: str
    data: bytes
    sha256: str

    @property
    def size(self) -> int:
        return len(self.data)


@dataclass(frozen=True)
class ProcessedContent:
    """Result of extraction + cleaning + chunking."""

    page_count: int
    char_count: int
    chunks: list[TextChunk]


@dataclass(frozen=True)
class ChunkEmbeddings:
    """One vector per chunk (same order), and the model that made them."""

    model: str
    vectors: list[list[float]]


def _bad_request(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


# --------------------------------------------------------------------------
# Upload validation
# --------------------------------------------------------------------------

async def read_and_validate_upload(
    file: UploadFile,
    max_size: int = MAX_KNOWLEDGE_FILE_SIZE,
) -> ValidatedUpload:
    """
    Check an uploaded file and return its bytes.

    - extension must be .pdf or .txt                        (400)
    - read in 1 MB pieces; stop as soon as it is too large  (413)
    - must not be empty                                     (400)
    - PDF must start with %PDF-; TXT must be UTF-8 text     (400)
    The client's MIME type is ignored: only the content is trusted.
    """
    original_filename = Path(file.filename or "").name.strip()
    extension = Path(original_filename).suffix.lower()
    file_type = ALLOWED_EXTENSIONS.get(extension)
    if not original_filename or file_type is None:
        raise _bad_request("Only PDF (.pdf) and plain-text (.txt) files are supported.")

    buffer = bytearray()
    hasher = hashlib.sha256()
    while piece := await file.read(READ_CHUNK_SIZE):
        if len(buffer) + len(piece) > max_size:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"File is larger than the {max_size // (1024 * 1024)} MB limit.",
            )
        buffer.extend(piece)
        hasher.update(piece)

    data = bytes(buffer)
    if not data:
        raise _bad_request("The file is empty.")

    if file_type == "PDF":
        if not is_pdf_bytes(data):
            raise _bad_request("The file is not a valid PDF.")
    else:
        try:
            text = decode_text_bytes(data)
        except ValueError as exc:
            raise _bad_request(f"{exc}.") from exc
        if not text.strip():
            raise _bad_request("The file is empty.")

    return ValidatedUpload(
        original_filename=original_filename[:255],
        file_type=file_type,
        data=data,
        sha256=hasher.hexdigest(),
    )


def default_title(filename: str) -> str:
    """'Refund_policy-2026.pdf' -> 'Refund policy 2026'."""
    stem = Path(filename).stem.replace("_", " ").replace("-", " ")
    title = " ".join(stem.split())
    return (title or "Untitled document")[:200]


# --------------------------------------------------------------------------
# Database operations used by the endpoints (flush only, never commit)
# --------------------------------------------------------------------------

async def create_document(
    db: AsyncSession,
    upload: ValidatedUpload,
    uploaded_by: User,
    title: str | None = None,
) -> KnowledgeDocument:
    """Store a new PENDING document. Raises 409 if the same content exists."""
    existing = await db.execute(
        select(KnowledgeDocument.id).where(KnowledgeDocument.content_sha256 == upload.sha256)
    )
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A document with exactly the same content already exists.",
        )

    document = KnowledgeDocument(
        title=(title.strip() if title and title.strip() else default_title(upload.original_filename)),
        original_filename=upload.original_filename,
        file_type=upload.file_type,
        file_size=upload.size,
        content_sha256=upload.sha256,
        file_data=upload.data,
        status="PENDING",
        chunk_count=0,
        char_count=0,
        is_published=False,
        uploaded_by=uploaded_by.id,
    )
    db.add(document)
    await db.flush()
    return document


async def list_documents(
    db: AsyncSession,
    status_filter: str | None,
    page: int,
    limit: int,
) -> tuple[list[KnowledgeDocument], int]:
    """Newest first. file_data is deferred, so bytes are never loaded here."""
    conditions = []
    if status_filter:
        conditions.append(KnowledgeDocument.status == status_filter)

    total = (
        await db.execute(select(func.count()).select_from(KnowledgeDocument).where(*conditions))
    ).scalar_one()

    result = await db.execute(
        select(KnowledgeDocument)
        .where(*conditions)
        .order_by(KnowledgeDocument.created_at.desc(), KnowledgeDocument.id)
        .offset((page - 1) * limit)
        .limit(limit)
    )
    return list(result.scalars().all()), total


async def get_document(db: AsyncSession, document_id: uuid.UUID) -> KnowledgeDocument | None:
    result = await db.execute(select(KnowledgeDocument).where(KnowledgeDocument.id == document_id))
    return result.scalar_one_or_none()


async def list_chunks(
    db: AsyncSession,
    document_id: uuid.UUID,
    page: int,
    limit: int,
) -> tuple[list[KnowledgeChunk], int]:
    total = (
        await db.execute(
            select(func.count()).select_from(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id)
        )
    ).scalar_one()

    result = await db.execute(
        select(KnowledgeChunk)
        .where(KnowledgeChunk.document_id == document_id)
        .order_by(KnowledgeChunk.chunk_index)
        .offset((page - 1) * limit)
        .limit(limit)
    )
    return list(result.scalars().all()), total


async def mark_for_reprocessing(db: AsyncSession, document: KnowledgeDocument) -> KnowledgeDocument:
    """
    Queue a READY or FAILED document again.

    PENDING/PROCESSING documents are already queued or running, so a second
    job is refused (409) to prevent duplicate concurrent processing.
    The publication flag and the current chunks are kept. If the new
    processing fails, this previous version stays in use (see _mark_failed).
    """
    if document.status in ("PENDING", "PROCESSING"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This document is already queued or being processed.",
        )

    document.status = "PENDING"
    document.error_message = None
    await db.flush()
    return document


async def update_document(
    db: AsyncSession,
    document: KnowledgeDocument,
    title: str | None = None,
    is_published: bool | None = None,
) -> KnowledgeDocument:
    """Change the title and/or publication. Only READY documents can be published."""
    if title is not None:
        document.title = title

    if is_published is not None:
        if is_published and document.status != "READY":
            raise _bad_request("Only documents that finished processing (READY) can be published.")
        document.is_published = is_published

    await db.flush()
    return document


async def delete_document(db: AsyncSession, document_id: uuid.UUID) -> bool:
    """
    Delete a document; the database cascades to its chunks.

    A bulk DELETE is used so neither the file bytes nor the chunks are
    loaded into memory.
    """
    result = await db.execute(delete(KnowledgeDocument).where(KnowledgeDocument.id == document_id))
    await db.flush()
    return result.rowcount > 0


def page_count_for(total: int, limit: int) -> int:
    return math.ceil(total / limit) if total else 0


# --------------------------------------------------------------------------
# Background processing
# --------------------------------------------------------------------------

def build_processed_content(file_type: str, data: bytes) -> ProcessedContent:
    """Extract -> clean -> chunk. Synchronous and CPU-bound (run in a thread)."""
    pages = clean_pages(extract_pages(file_type, data))
    char_count = sum(len(page.text) for page in pages)

    # Image-only PDFs often yield a few stray characters, so PDFs need a
    # minimum amount of text. A short TXT note is fine as long as it has text.
    if file_type == "PDF" and char_count < MIN_EXTRACTED_CHARS:
        raise DocumentProcessingError(NO_TEXT_MESSAGE)
    if char_count == 0:
        raise DocumentProcessingError("The file contains no usable text.")

    chunk_size, chunk_overlap = chunk_limits_for(settings.KNOWLEDGE_EMBEDDING_PROVIDER)
    chunks = chunk_pages(pages, chunk_size=chunk_size, chunk_overlap=chunk_overlap)
    if not chunks:
        raise DocumentProcessingError("The file contains no usable text.")

    return ProcessedContent(page_count=len(pages), char_count=char_count, chunks=chunks)


async def _claim_document(
    session_factory: SessionFactory,
    document_id: uuid.UUID,
) -> tuple[str, bytes] | None:
    """
    Atomically move PENDING -> PROCESSING and return (file_type, bytes).

    Returns None if the document was deleted or is not PENDING (for
    example another job already took it). The session is closed before
    the slow work starts, so no database connection is held meanwhile.
    """
    async with session_factory() as session:
        claimed = await session.execute(
            update(KnowledgeDocument)
            .where(KnowledgeDocument.id == document_id, KnowledgeDocument.status == "PENDING")
            .values(status="PROCESSING", error_message=None, updated_at=datetime.now(timezone.utc))
            .returning(KnowledgeDocument.file_type, KnowledgeDocument.file_data)
        )
        row = claimed.one_or_none()
        await session.commit()

    if row is None:
        return None
    return row.file_type, row.file_data


async def _save_result(
    session_factory: SessionFactory,
    document_id: uuid.UUID,
    content: ProcessedContent,
    embeddings: ChunkEmbeddings | None = None,
) -> bool:
    """
    Replace the document's chunks (and their embeddings, if any) and mark
    it READY, all in one transaction. If anything fails before the commit,
    nothing is saved: the old chunks stay as they were.
    """
    if embeddings is not None and len(embeddings.vectors) != len(content.chunks):
        raise ValueError("Embedding count does not match chunk count")

    async with session_factory() as session:
        document = await session.get(KnowledgeDocument, document_id)
        if document is None or document.status != "PROCESSING":
            # Deleted (or changed) while we were working: nothing to save.
            await session.rollback()
            return False

        # Reprocessing replaces old chunks instead of adding duplicates.
        await session.execute(delete(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id))
        session.add_all(
            KnowledgeChunk(
                document_id=document_id,
                chunk_index=chunk.chunk_index,
                page_start=chunk.page_start,
                page_end=chunk.page_end,
                content=chunk.content,
                char_count=chunk.char_count,
                embedding=embeddings.vectors[position] if embeddings else None,
                embedding_model=embeddings.model if embeddings else None,
            )
            for position, chunk in enumerate(content.chunks)
        )

        document.status = "READY"
        document.error_message = None
        document.page_count = content.page_count
        document.char_count = content.char_count
        document.chunk_count = len(content.chunks)
        document.processed_at = datetime.now(timezone.utc)

        await session.commit()
        return True


async def _mark_failed(
    session_factory: SessionFactory,
    document_id: uuid.UUID,
    message: str,
) -> None:
    """
    Record a safe failure reason.

    - Reprocessing a document that was processed successfully before
      (chunk_count > 0; only a successful save sets it): keep the previous
      chunks, embeddings and publication, and return it to READY. The
      failure reason is shown in error_message.
    - First processing (no previous version): remove any chunks, mark it
      FAILED and unpublish it.
    """
    now = datetime.now(timezone.utc)
    async with session_factory() as session:
        kept = await session.execute(
            update(KnowledgeDocument)
            .where(KnowledgeDocument.id == document_id, KnowledgeDocument.chunk_count > 0)
            .values(
                status="READY",
                error_message=(PREVIOUS_VERSION_KEPT_PREFIX + message)[:500],
                updated_at=now,
            )
            .returning(KnowledgeDocument.id)
        )
        if kept.one_or_none() is not None:
            await session.commit()
            return

        await session.execute(delete(KnowledgeChunk).where(KnowledgeChunk.document_id == document_id))
        await session.execute(
            update(KnowledgeDocument)
            .where(KnowledgeDocument.id == document_id)
            .values(
                status="FAILED",
                error_message=message[:500],
                chunk_count=0,
                char_count=0,
                is_published=False,
                processed_at=now,
                updated_at=now,
            )
        )
        await session.commit()


def _embedding_failure_message(exc: Exception) -> str:
    """Turn an embedding error into a reason that is safe to show admins."""
    if isinstance(exc, EmbeddingNotConfiguredError):
        return EMBEDDING_NOT_CONFIGURED_MESSAGE
    if isinstance(exc, EmbeddingModelUnavailableError):
        return EMBEDDING_MODEL_UNAVAILABLE_MESSAGE
    if isinstance(exc, EmbeddingRateLimitError):
        return EMBEDDING_RATE_LIMIT_MESSAGE
    if isinstance(exc, EmbeddingTimeoutError):
        return EMBEDDING_TIMEOUT_MESSAGE
    if isinstance(exc, EmbeddingError):
        return EMBEDDING_FAILED_MESSAGE
    return UNEXPECTED_ERROR_MESSAGE


async def _embed_chunks(content: ProcessedContent) -> ChunkEmbeddings:
    """
    Embed every chunk with the configured embedding provider.

    Called while no database session is open: embedding can take a while.
    The service either returns one valid vector per chunk or raises, so
    a document is never partly embedded.
    """
    # Read the model label before embedding, so the label always matches
    # the provider that produced the vectors.
    model, _ = embedding_service.active_model()
    vectors = await embedding_service.embed_documents([chunk.content for chunk in content.chunks])
    return ChunkEmbeddings(model=model, vectors=vectors)


async def process_document(document_id: uuid.UUID, *, session_factory: SessionFactory) -> None:
    """
    Background job: PENDING -> PROCESSING -> READY (or FAILED).

    1. Claim the document and read its bytes (short session, then closed).
    2. Extract, clean and chunk in a worker thread (no DB connection held).
    3. Only if KNOWLEDGE_EMBEDDINGS_ENABLED: embed the chunks (still no DB
       connection held). If this fails the document becomes FAILED, never
       READY without its embeddings.
    4. Save chunks (+ embeddings) and statistics in one new transaction.
    Any failure ends in FAILED with a message that is safe to show.
    Running it again for the same document is safe: chunks are replaced.
    """
    claimed = await _claim_document(session_factory, document_id)
    if claimed is None:
        logger.info("Knowledge document %s is not pending; skipping", document_id)
        return

    file_type, data = claimed
    try:
        content = await asyncio.to_thread(build_processed_content, file_type, data)
    except DocumentProcessingError as exc:
        logger.info("Knowledge document %s failed processing: %s", document_id, exc)
        await _mark_failed(session_factory, document_id, str(exc))
        return
    except Exception:
        logger.exception("Unexpected error while processing knowledge document %s", document_id)
        await _mark_failed(session_factory, document_id, UNEXPECTED_ERROR_MESSAGE)
        return
    finally:
        del data  # do not keep the file bytes around longer than needed

    embeddings = None
    if settings.KNOWLEDGE_EMBEDDINGS_ENABLED:
        try:
            embeddings = await _embed_chunks(content)
        except Exception as exc:
            # Error type only: never log chunk text or API details.
            logger.warning(
                "Embedding failed for knowledge document %s: %s", document_id, type(exc).__name__
            )
            await _mark_failed(session_factory, document_id, _embedding_failure_message(exc))
            return

    try:
        saved = await _save_result(session_factory, document_id, content, embeddings)
    except Exception:
        logger.exception("Could not save chunks for knowledge document %s", document_id)
        await _mark_failed(session_factory, document_id, UNEXPECTED_ERROR_MESSAGE)
        return

    if saved:
        logger.info(
            "Knowledge document %s is READY (%s chunks, embedded=%s)",
            document_id,
            len(content.chunks),
            embeddings is not None,
        )


async def recover_interrupted_documents(session_factory: SessionFactory) -> int:
    """
    Startup recovery: background jobs do not survive a restart, so any
    document still PENDING or PROCESSING was interrupted. A document with
    a previous successful version goes back to READY (that version stays
    in use); one without becomes FAILED. Either way the admin sees the
    interruption message and can press Reprocess.

    Assumes a single server process (as BackgroundTasks itself does).
    Returns how many documents were recovered.
    """
    now = datetime.now(timezone.utc)
    interrupted = KnowledgeDocument.status.in_(("PENDING", "PROCESSING"))
    async with session_factory() as session:
        kept = await session.execute(
            update(KnowledgeDocument)
            .where(interrupted, KnowledgeDocument.chunk_count > 0)
            .values(
                status="READY",
                error_message=(PREVIOUS_VERSION_KEPT_PREFIX + INTERRUPTED_MESSAGE)[:500],
                updated_at=now,
            )
        )
        failed = await session.execute(
            update(KnowledgeDocument)
            .where(interrupted)
            .values(
                status="FAILED",
                error_message=INTERRUPTED_MESSAGE,
                is_published=False,
                updated_at=now,
            )
        )
        await session.commit()
        return (kept.rowcount or 0) + (failed.rowcount or 0)
