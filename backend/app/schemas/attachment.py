"""Response schema for ticket attachments."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel


class AttachmentResponse(BaseModel):
    id: UUID
    ticket_id: UUID
    file_name: str
    # Derived from the checked file extension, never from what the
    # uploading browser claimed.
    content_type: str
    file_size: int
    uploaded_by: UUID
    uploader_name: str | None = None
    uploader_role: str | None = None
    created_at: datetime
