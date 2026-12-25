"""
Split cleaned pages into overlapping chunks that remember their pages.

Sizes are character-based, so no tokenizer is needed: about 1,500
characters with 200 overlap by default, or about 900 with 150 overlap
for the local embedding model, which only reads ~256 tokens (see
chunk_limits_for). The splitter
prefers paragraph, then line, then word boundaries, so words are only cut
if a single "word" is longer than a whole chunk.
"""

import bisect
from dataclasses import dataclass

from langchain_text_splitters import RecursiveCharacterTextSplitter

from app.ai.ingestion.extraction import ExtractedPage

CHUNK_SIZE = 1500
CHUNK_OVERLAP = 200
PAGE_SEPARATOR = "\n\n"

# The local embedding model (all-MiniLM-L6-v2) reads at most 256 tokens
# of a text and silently ignores the rest. A 1,500-character chunk is
# about 280-380 tokens, so its end would never be searchable. ~900
# characters is about 170-230 tokens, which fits.
LOCAL_MODEL_CHUNK_SIZE = 900
LOCAL_MODEL_CHUNK_OVERLAP = 150


def chunk_limits_for(embedding_provider: str) -> tuple[int, int]:
    """(chunk size, overlap) in characters suited to the embedding provider."""
    if embedding_provider == "local":
        return LOCAL_MODEL_CHUNK_SIZE, LOCAL_MODEL_CHUNK_OVERLAP
    return CHUNK_SIZE, CHUNK_OVERLAP


@dataclass(frozen=True)
class TextChunk:
    chunk_index: int
    page_start: int
    page_end: int
    content: str

    @property
    def char_count(self) -> int:
        return len(self.content)


def _build_splitter(chunk_size: int, chunk_overlap: int) -> RecursiveCharacterTextSplitter:
    return RecursiveCharacterTextSplitter(
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        separators=["\n\n", "\n", " ", ""],
        add_start_index=True,
        strip_whitespace=True,
    )


def chunk_pages(
    pages: list[ExtractedPage],
    *,
    chunk_size: int = CHUNK_SIZE,
    chunk_overlap: int = CHUNK_OVERLAP,
) -> list[TextChunk]:
    """
    Join pages into one text, split it, and map each chunk back to pages.

    Each page's start offset in the joined text is recorded, so a chunk's
    first and last characters tell us its page_start and page_end.
    Empty pages are skipped; the result is deterministic.
    """
    parts: list[str] = []
    page_starts: list[int] = []   # offset where each kept page begins
    page_numbers: list[int] = []  # page number for each kept page
    offset = 0

    for page in pages:
        if not page.text.strip():
            continue
        if parts:
            parts.append(PAGE_SEPARATOR)
            offset += len(PAGE_SEPARATOR)
        page_starts.append(offset)
        page_numbers.append(page.page_number)
        parts.append(page.text)
        offset += len(page.text)

    if not parts:
        return []

    full_text = "".join(parts)
    documents = _build_splitter(chunk_size, chunk_overlap).create_documents([full_text])

    def page_at(position: int) -> int:
        return page_numbers[max(bisect.bisect_right(page_starts, position) - 1, 0)]

    chunks: list[TextChunk] = []
    for document in documents:
        content = document.page_content.strip()
        if not content:
            continue
        start = document.metadata.get("start_index", -1)
        if start is None or start < 0:
            # Fallback: should not happen, but never guess a wrong page silently.
            start = full_text.find(content)
        start = max(start, 0)
        end = start + len(content) - 1

        chunks.append(
            TextChunk(
                chunk_index=len(chunks),
                page_start=page_at(start),
                page_end=page_at(end),
                content=content,
            )
        )

    return chunks
