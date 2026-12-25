from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


KnowledgeDocumentStatus = Literal["PENDING", "PROCESSING", "READY", "FAILED"]


class KnowledgeDocumentResponse(BaseModel):
    """Safe document metadata. The original file bytes are never included."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    original_filename: str
    file_type: Literal["PDF", "TXT"]
    file_size: int
    status: KnowledgeDocumentStatus
    error_message: str | None
    page_count: int | None
    chunk_count: int
    char_count: int
    is_published: bool
    uploaded_by: UUID | None
    created_at: datetime
    updated_at: datetime
    processed_at: datetime | None


class KnowledgeDocumentListResponse(BaseModel):
    items: list[KnowledgeDocumentResponse]
    total: int
    page: int
    limit: int
    total_pages: int


class KnowledgeDocumentUpdate(BaseModel):
    """Fields an admin may change. Omitted fields are left as they are."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    is_published: bool | None = None

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str | None) -> str | None:
        if value is None:
            return value
        value = value.strip()
        if not value:
            raise ValueError("Title cannot be empty")
        return value


class KnowledgeChunkResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    chunk_index: int
    page_start: int
    page_end: int
    content: str
    char_count: int


class KnowledgeChunkListResponse(BaseModel):
    document_id: UUID
    items: list[KnowledgeChunkResponse]
    total: int
    page: int
    limit: int
    total_pages: int
