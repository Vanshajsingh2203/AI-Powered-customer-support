import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from pgvector.sqlalchemy import VECTOR
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base


KNOWLEDGE_FILE_TYPES = ("PDF", "TXT")
KNOWLEDGE_DOCUMENT_STATUSES = ("PENDING", "PROCESSING", "READY", "FAILED")


class KnowledgeDocument(Base):
    """
    A knowledge-base document uploaded by an admin (PDF or TXT).

    The original file bytes are kept in `file_data` so the document can be
    reprocessed later without relying on local disk (free hosts often have
    none). That column is deferred: it is only loaded when explicitly asked
    for, never by list or detail queries.
    """

    __tablename__ = "knowledge_documents"

    __table_args__ = (
        CheckConstraint(
            "file_type IN ('PDF', 'TXT')",
            name="check_knowledge_document_file_type",
        ),
        CheckConstraint(
            "status IN ('PENDING', 'PROCESSING', 'READY', 'FAILED')",
            name="check_knowledge_document_status",
        ),
        CheckConstraint(
            "file_size > 0",
            name="check_knowledge_document_file_size",
        ),
        Index("ix_knowledge_documents_content_sha256", "content_sha256", unique=True),
        Index("ix_knowledge_documents_status", "status"),
        Index("ix_knowledge_documents_created_at", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    title: Mapped[str] = mapped_column(
        String(200),
        nullable=False,
    )

    original_filename: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
    )

    file_type: Mapped[str] = mapped_column(
        String(10),
        nullable=False,
    )

    file_size: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
    )

    content_sha256: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
    )

    # Original bytes; deferred so ordinary queries never load them.
    file_data: Mapped[bytes] = mapped_column(
        LargeBinary,
        nullable=False,
        deferred=True,
    )

    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="PENDING",
    )

    # Safe, human-readable reason when status is FAILED.
    error_message: Mapped[str | None] = mapped_column(
        String(500),
        nullable=True,
    )

    page_count: Mapped[int | None] = mapped_column(
        Integer,
        nullable=True,
    )

    chunk_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
    )

    char_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
    )

    # Only published (and READY) documents will be used for customer answers.
    is_published: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
    )

    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    processed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    # The database deletes chunks (ON DELETE CASCADE); passive_deletes stops
    # SQLAlchemy from loading every chunk just to delete it.
    chunks = relationship(
        "KnowledgeChunk",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="KnowledgeChunk.chunk_index",
    )


class KnowledgeChunk(Base):
    """A piece of a document's cleaned text, with the pages it came from."""

    __tablename__ = "knowledge_chunks"

    __table_args__ = (
        UniqueConstraint(
            "document_id",
            "chunk_index",
            name="uq_knowledge_chunks_document_id_chunk_index",
        ),
        CheckConstraint(
            "chunk_index >= 0",
            name="check_knowledge_chunk_index",
        ),
        CheckConstraint(
            "page_start >= 1 AND page_end >= page_start",
            name="check_knowledge_chunk_pages",
        ),
        # A vector is meaningless without knowing which model produced it,
        # so the two are always set (or cleared) together.
        CheckConstraint(
            "(embedding IS NULL) = (embedding_model IS NULL)",
            name="check_knowledge_chunk_embedding_pair",
        ),
        Index("ix_knowledge_chunks_document_id", "document_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("knowledge_documents.id", ondelete="CASCADE"),
        nullable=False,
    )

    chunk_index: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
    )

    page_start: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
    )

    page_end: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
    )

    content: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )

    char_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
    )

    # pgvector column. No fixed dimension yet: it will become VECTOR(N)
    # once the Gemini embedding model is verified. Until then the app
    # checks the length. NULL means "not embedded" (embeddings are off by
    # default). Values are read back as plain Python lists of floats.
    embedding: Mapped[list[float] | None] = mapped_column(
        VECTOR(),
        nullable=True,
        deferred=True,
    )

    # Which embedding model produced `embedding`, so vectors from different
    # models are never compared with each other.
    embedding_model: Mapped[str | None] = mapped_column(
        String(100),
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    document = relationship(
        "KnowledgeDocument",
        back_populates="chunks",
    )
