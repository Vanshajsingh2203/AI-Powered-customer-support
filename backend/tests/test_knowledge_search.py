"""
Tests for the pgvector semantic search service.

Uses hand-made 3-dimensional vectors in the PostgreSQL test database.
No embedding model or Gemini call is involved.
"""

import ast
import hashlib
import math
import uuid

import pytest

from app.config import settings
from app.models.knowledge import KnowledgeChunk, KnowledgeDocument
from app.services import knowledge_search_service
from app.services.knowledge_search_service import (
    MAX_TOP_K,
    KnowledgeSearchResult,
    search_chunks,
)

MODEL = "test-embedding-model"
QUERY = [1.0, 0.0, 0.0]


@pytest.fixture(autouse=True)
def search_config(monkeypatch):
    """Configure a fake local model name and dimension for these tests only."""
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "local")
    monkeypatch.setattr(settings, "LOCAL_EMBEDDING_MODEL", MODEL)
    monkeypatch.setattr(settings, "LOCAL_EMBEDDING_DIMENSIONS", 3)


async def make_document(db_session, title="Searchable guide", status="READY", is_published=True):
    data = uuid.uuid4().bytes
    document = KnowledgeDocument(
        title=title,
        original_filename="guide.txt",
        file_type="TXT",
        file_size=len(data),
        content_sha256=hashlib.sha256(data).hexdigest(),
        file_data=data,
        status=status,
        is_published=is_published,
    )
    db_session.add(document)
    await db_session.flush()
    return document


async def add_chunk(db_session, document, index, embedding, content=None, model=MODEL, pages=(1, 1)):
    chunk = KnowledgeChunk(
        document_id=document.id,
        chunk_index=index,
        page_start=pages[0],
        page_end=pages[1],
        content=content or f"chunk {index}",
        char_count=len(content or f"chunk {index}"),
        embedding=embedding,
        embedding_model=model if embedding is not None else None,
    )
    db_session.add(chunk)
    await db_session.flush()
    return chunk


async def contents(db_session, **kwargs):
    return [result.content for result in await search_chunks(db_session, QUERY, **kwargs)]


# --- ranking and returned fields --------------------------------------------

async def test_results_are_ranked_by_cosine_distance_with_all_fields(db_session):
    guide = await make_document(db_session, title="Password guide")
    faq = await make_document(db_session, title="Billing FAQ")
    await add_chunk(db_session, guide, 0, [-1.0, 0.0, 0.0], "opposite")
    await add_chunk(db_session, guide, 1, [0.0, 1.0, 0.0], "unrelated")
    exact = await add_chunk(db_session, faq, 0, [3.0, 0.0, 0.0], "exact", pages=(2, 3))
    await add_chunk(db_session, guide, 2, [1.0, 1.0, 0.0], "close")

    results = await search_chunks(db_session, QUERY)

    assert [r.content for r in results] == ["exact", "close", "unrelated", "opposite"]
    assert [r.distance for r in results] == pytest.approx([0.0, 1 - 1 / math.sqrt(2), 1.0, 2.0], abs=1e-6)
    for result in results:
        assert result.similarity == pytest.approx(1 - result.distance)

    best = results[0]
    assert isinstance(best, KnowledgeSearchResult)
    assert best.chunk_id == exact.id
    assert best.document_id == faq.id
    assert best.document_title == "Billing FAQ"
    assert (best.page_start, best.page_end) == (2, 3)
    assert best.similarity == pytest.approx(1.0, abs=1e-6)
    assert results[1].document_title == "Password guide"


async def test_top_k_limits_results_to_the_best_matches(db_session):
    document = await make_document(db_session)
    for i in range(6):
        # Smaller angle to QUERY as i decreases: chunk 0 is the best.
        await add_chunk(db_session, document, i, [1.0, float(i), 0.0])

    assert await contents(db_session, top_k=2) == ["chunk 0", "chunk 1"]
    assert len(await search_chunks(db_session, QUERY)) == 5  # default top_k
    assert len(await search_chunks(db_session, QUERY, top_k=MAX_TOP_K)) == 6


async def test_equal_distances_are_returned_in_chunk_order(db_session):
    document = await make_document(db_session)
    for i in (2, 0, 1):
        await add_chunk(db_session, document, i, [1.0, 1.0, 0.0])

    assert await contents(db_session) == ["chunk 0", "chunk 1", "chunk 2"]


async def test_empty_knowledge_base_returns_empty_list(db_session):
    assert await search_chunks(db_session, QUERY) == []


# --- filters ---------------------------------------------------------------

async def test_failed_documents_are_excluded(db_session):
    hidden = await make_document(db_session, status="FAILED", is_published=True)
    visible = await make_document(db_session)
    await add_chunk(db_session, hidden, 0, [1.0, 0.0, 0.0], "hidden")
    await add_chunk(db_session, visible, 0, [1.0, 1.0, 0.0], "visible")

    assert await contents(db_session) == ["visible"]


@pytest.mark.parametrize("status", ["PENDING", "PROCESSING"])
async def test_published_document_being_reprocessed_keeps_its_previous_version_searchable(db_session, status):
    """
    Reprocessing keeps the old chunks until new ones replace them in one
    transaction, so a published document does not vanish from search
    while it is being reprocessed.
    """
    reprocessing = await make_document(db_session, status=status, is_published=True)
    await add_chunk(db_session, reprocessing, 0, [1.0, 0.0, 0.0], "previous version")

    assert await contents(db_session) == ["previous version"]


@pytest.mark.parametrize("status", ["PENDING", "PROCESSING"])
async def test_unpublished_document_being_processed_is_excluded(db_session, status):
    hidden = await make_document(db_session, status=status, is_published=False)
    await add_chunk(db_session, hidden, 0, [1.0, 0.0, 0.0], "hidden")

    assert await contents(db_session) == []


async def test_unpublished_documents_are_excluded(db_session):
    draft = await make_document(db_session, is_published=False)
    published = await make_document(db_session)
    await add_chunk(db_session, draft, 0, [1.0, 0.0, 0.0], "draft")
    await add_chunk(db_session, published, 0, [1.0, 1.0, 0.0], "published")

    assert await contents(db_session) == ["published"]


async def test_chunks_without_embeddings_are_excluded(db_session):
    document = await make_document(db_session)
    await add_chunk(db_session, document, 0, None, "not embedded")
    await add_chunk(db_session, document, 1, [0.0, 1.0, 0.0], "embedded")

    assert await contents(db_session) == ["embedded"]


async def test_chunks_from_another_embedding_model_are_excluded(db_session):
    document = await make_document(db_session)
    await add_chunk(db_session, document, 0, [1.0, 0.0, 0.0], "old model", model="old-model")
    await add_chunk(db_session, document, 1, [1.0, 1.0, 0.0], "current model")

    assert await contents(db_session) == ["current model"]


async def test_chunks_with_another_dimension_are_excluded_without_error(db_session):
    """Without this filter pgvector would fail the whole query."""
    document = await make_document(db_session)
    await add_chunk(db_session, document, 0, [1.0, 0.0], "two dims")
    await add_chunk(db_session, document, 1, [1.0, 0.0, 0.0, 0.0], "four dims")
    await add_chunk(db_session, document, 2, [1.0, 1.0, 0.0], "three dims")

    assert await contents(db_session) == ["three dims"]


# --- validation ------------------------------------------------------------

@pytest.mark.parametrize(
    "query, message",
    [
        ([1.0, 0.0], "2 dimensions, expected 3"),
        ([1.0, 0.0, 0.0, 0.0], "4 dimensions, expected 3"),
        ([], "0 dimensions, expected 3"),
        ([1.0, float("nan"), 0.0], "NaN or infinity"),
        ([1.0, float("inf"), 0.0], "NaN or infinity"),
        ([1.0, float("-inf"), 0.0], "NaN or infinity"),
        ([0.0, 0.0, 0.0], "all zeros"),
        (["a", "b", "c"], "list of numbers"),
        (None, "list of numbers"),
    ],
)
async def test_invalid_query_embeddings_are_rejected(db_session, query, message):
    with pytest.raises(ValueError, match=message):
        await search_chunks(db_session, query)


@pytest.mark.parametrize("top_k", [0, -1, MAX_TOP_K + 1, 2.5, "5", True, None])
async def test_invalid_top_k_is_rejected(db_session, top_k):
    with pytest.raises(ValueError, match="top_k"):
        await search_chunks(db_session, QUERY, top_k=top_k)


@pytest.mark.parametrize("model_name, dims", [(None, 3), ("", 3), (MODEL, None)])
async def test_search_requires_model_and_dimension_configuration(db_session, monkeypatch, model_name, dims):
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", model_name)
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", dims)

    with pytest.raises(RuntimeError, match="not configured"):
        await search_chunks(db_session, QUERY)


def test_search_service_does_not_depend_on_gemini():
    """The service must take a vector, never generate one."""
    with open(knowledge_search_service.__file__, encoding="utf-8") as source:
        tree = ast.parse(source.read())

    imported = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            imported.add(node.module)

    assert not any(name.startswith(("app.ai", "langchain", "google")) for name in imported)
