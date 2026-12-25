"""
Turn uploaded file bytes into a list of pages of raw text.

Everything here is synchronous and CPU-bound (pypdf is pure Python), so
callers run it with ``asyncio.to_thread`` to keep the event loop free.
"""

import io
import logging
from dataclasses import dataclass

from pypdf import PdfReader
from pypdf.errors import PdfReadError

logger = logging.getLogger(__name__)

PDF_MAGIC = b"%PDF-"


class DocumentProcessingError(Exception):
    """A processing failure whose message is safe to show to admins."""


@dataclass(frozen=True)
class ExtractedPage:
    """Raw text of one page. Page numbers start at 1."""

    page_number: int
    text: str


def is_pdf_bytes(data: bytes) -> bool:
    """True if the bytes start with the PDF signature (%PDF-)."""
    return data.startswith(PDF_MAGIC)


def decode_text_bytes(data: bytes) -> str:
    """
    Decode TXT bytes as UTF-8 (a leading UTF-8 BOM is allowed and removed).

    Raises ValueError for invalid UTF-8 or for binary content (NUL bytes).
    """
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError("Text files must be UTF-8 encoded") from exc

    if "\x00" in text:
        raise ValueError("The file looks like binary data, not plain text")

    return text


def extract_pdf_pages(data: bytes) -> list[ExtractedPage]:
    """Extract text page by page with pypdf."""
    try:
        reader = PdfReader(io.BytesIO(data))

        if reader.is_encrypted:
            # Some PDFs are "encrypted" with an empty password; try that only.
            try:
                if not reader.decrypt(""):
                    raise DocumentProcessingError("Password-protected PDFs are not supported.")
            except DocumentProcessingError:
                raise
            except Exception as exc:
                raise DocumentProcessingError("Password-protected PDFs are not supported.") from exc

        pages: list[ExtractedPage] = []
        for index, page in enumerate(reader.pages, start=1):
            try:
                text = page.extract_text() or ""
            except Exception:
                # One unreadable page should not lose the whole document.
                logger.warning("Could not extract text from PDF page %s", index)
                text = ""
            pages.append(ExtractedPage(page_number=index, text=text))

    except DocumentProcessingError:
        raise
    except (PdfReadError, ValueError, KeyError, TypeError, OSError) as exc:
        raise DocumentProcessingError("The PDF file is damaged or could not be read.") from exc

    if not pages:
        raise DocumentProcessingError("The PDF has no pages.")

    return pages


def extract_txt_pages(data: bytes) -> list[ExtractedPage]:
    """A TXT file is treated as one logical page (page 1)."""
    try:
        text = decode_text_bytes(data)
    except ValueError as exc:
        raise DocumentProcessingError(str(exc)) from exc

    return [ExtractedPage(page_number=1, text=text)]


def extract_pages(file_type: str, data: bytes) -> list[ExtractedPage]:
    """Dispatch on the stored file type ('PDF' or 'TXT')."""
    if file_type == "PDF":
        return extract_pdf_pages(data)
    if file_type == "TXT":
        return extract_txt_pages(data)
    raise DocumentProcessingError("Unsupported file type.")
