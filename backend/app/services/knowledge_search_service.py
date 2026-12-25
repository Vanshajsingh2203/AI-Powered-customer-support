"""
Semantic search over knowledge-base chunks with pgvector.

The caller passes a query vector (made elsewhere, e.g. by
embedding_service.embed_query). This module never creates embeddings or
calls Gemini; it only reads the database, so it is easy to test with
hand-made vectors. Vectors are only compared with vectors from the same
embedding model and dimension, so local and Gemini vectors never mix.

Ranking uses cosine distance (pgvector's `<=>` operator):
- distance 0 = same direction (most similar), 1 = unrelated, 2 = opposite
- similarity = 1 - distance (1 = most similar)

Search is exact (every matching chunk is compared). There is no vector
index yet; one will be added only if measurements show it is needed.
"""

import logging
import math
import uuid
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.knowledge import KnowledgeChunk, KnowledgeDocument

logger = logging.getLogger(__name__)

DEFAULT_TOP_K = 5
# Upper limit on results per search, so one call cannot pull a huge
# amount of text (each chunk is up to ~1,500 characters).
MAX_TOP_K = 20
# Statuses whose (published) chunks may be searched; see search_chunks.
SEARCHABLE_STATUSES = ("READY", "PENDING", "PROCESSING")


@dataclass(frozen=True)
class KnowledgeSearchResult:
    """One matching chunk, with where it came from and how close it is."""

    chunk_id: uuid.UUID
    document_id: uuid.UUID
    document_title: str
    content: str
    page_start: int
    page_end: int
    distance: float
    similarity: float


def _search_settings(embedding_model: str | None = None, dimensions: int | None = None) -> tuple[str, int]:
    """
    The embedding model and dimension that stored vectors must match.

    Only the model name and dimension are needed. The on/off switch for
    *generating* embeddings is not checked here, because search creates
    no embeddings. Explicit values (used by the retrieval evaluation)
    take precedence over the configuration.
    """
    if embedding_model and dimensions is not None:
        return embedding_model, dimensions
    active = settings.active_embedding_model()
    if active is None:
        raise RuntimeError(
            "Knowledge search is not configured "
            "(the selected embedding provider has no model/dimension)"
        )
    return active


def _validate_top_k(top_k: int) -> None:
    # bool is a subclass of int in Python, so reject it explicitly.
    if isinstance(top_k, bool) or not isinstance(top_k, int):
        raise ValueError("top_k must be a whole number")
    if not 1 <= top_k <= MAX_TOP_K:
        raise ValueError(f"top_k must be between 1 and {MAX_TOP_K}")


def _validate_query_embedding(query_embedding, dimensions: int) -> list[float]:
    """Check the query vector and return it as a plain list of floats."""
    try:
        values = [float(value) for value in query_embedding]
    except (TypeError, ValueError) as exc:
        raise ValueError("Query embedding must be a list of numbers") from exc

    if len(values) != dimensions:
        raise ValueError(
            f"Query embedding has {len(values)} dimensions, expected {dimensions}"
        )
    if not all(math.isfinite(value) for value in values):
        raise ValueError("Query embedding contains NaN or infinity")
    # Cosine distance is undefined for an all-zero vector.
    if not any(values):
        raise ValueError("Query embedding is all zeros")
    return values


async def search_chunks(
    db: AsyncSession,
    query_embedding: list[float],
    top_k: int = DEFAULT_TOP_K,
    *,
    embedding_model: str | None = None,
    dimensions: int | None = None,
) -> list[KnowledgeSearchResult]:
    """
    Return the `top_k` chunks closest to `query_embedding`, best first.

    Only chunks that are safe to use are searched:
    - the document is published and READY, or published and being
      reprocessed (PENDING/PROCESSING). While reprocessing, the chunks in
      the database are still the last successful version: new chunks
      replace them in one transaction only when processing succeeds.
      (A document processed for the first time cannot be published and
      has no chunks, and FAILED documents are unpublished with chunks
      removed.)
    - the chunk has an embedding
    - the embedding came from the configured model
    - the embedding has the configured dimension (pgvector raises an
      error when comparing vectors of different lengths, so mismatched
      rows must be filtered out before distances are calculated)

    `embedding_model` / `dimensions` override the configuration (both
    must be given); normal callers leave them out.

    Raises ValueError for an invalid query vector or top_k, and
    RuntimeError if the embedding model/dimension is not configured.
    An empty list means nothing matched.
    """
    model_name, dimensions = _search_settings(embedding_model, dimensions)
    _validate_top_k(top_k)
    query = _validate_query_embedding(query_embedding, dimensions)

    distance = KnowledgeChunk.embedding.cosine_distance(query).label("distance")

    statement = (
        select(
            KnowledgeChunk.id,
            KnowledgeChunk.document_id,
            KnowledgeDocument.title,
            KnowledgeChunk.content,
            KnowledgeChunk.page_start,
            KnowledgeChunk.page_end,
            distance,
        )
        .join(KnowledgeDocument, KnowledgeChunk.document_id == KnowledgeDocument.id)
        .where(
            KnowledgeDocument.status.in_(SEARCHABLE_STATUSES),
            KnowledgeDocument.is_published.is_(True),
            KnowledgeChunk.embedding.is_not(None),
            KnowledgeChunk.embedding_model == model_name,
            func.vector_dims(KnowledgeChunk.embedding) == dimensions,
        )
        # Ties are broken by document and chunk order so results are stable.
        .order_by(distance, KnowledgeChunk.document_id, KnowledgeChunk.chunk_index)
        .limit(top_k)
    )

    rows = (await db.execute(statement)).all()

    results = [
        KnowledgeSearchResult(
            chunk_id=row.id,
            document_id=row.document_id,
            document_title=row.title,
            content=row.content,
            page_start=row.page_start,
            page_end=row.page_end,
            distance=float(row.distance),
            similarity=1.0 - float(row.distance),
        )
        for row in rows
    ]

    # Counts only: never log the query or chunk text.
    logger.debug("Knowledge search returned %s of top_k=%s chunks", len(results), top_k)
    return results
