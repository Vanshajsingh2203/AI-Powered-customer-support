"""
Tests for embedding generation inside knowledge-document processing.

Gemini is never called:
- conftest's autouse `isolate_embedding_settings` starts every test with
  embeddings disabled and makes the Gemini embeddings factory fail
  loudly if anything reaches it, and
- each test replaces either embedding_service.embed_documents or the
  factory with a fake.
"""

import uuid

import pytest
from google.genai.errors import ClientError
from langchain_google_genai._common import GoogleGenerativeAIError
from sqlalchemy import select

from app.ai.services import embedding_service
from app.ai.services.embedding_service import (
    EmbeddingError,
    EmbeddingRateLimitError,
    EmbeddingTimeoutError,
    EmbeddingValidationError,
)
from app.config import settings
from app.models.knowledge import KnowledgeChunk
from app.services import knowledge_service
from tests.test_knowledge import (  # noqa: F401  (fixtures used by name)
    chunk_rows,
    insert_document,
    kb_session_factory,
    long_text,
    reload,
)

MODEL = "fake-embedding-model"
DIMS = 3


@pytest.fixture
def enabled(monkeypatch):
    """Turn Gemini embeddings on with a fake model and dimension (this test only).
    The local provider has its own processing tests in test_local_embeddings.py."""
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", MODEL)
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", DIMS)
    monkeypatch.setattr(embedding_service, "RATE_LIMIT_RETRY_DELAYS_SECONDS", (0.0, 0.0))


def vector_for(position: int, text: str) -> list[float]:
    """A distinct, valid vector per chunk, so order mix-ups are detectable."""
    return [1.0, float(position + 1), float(len(text))]


@pytest.fixture
def fake_embed(monkeypatch):
    """Replace embed_documents; records every call."""
    calls = []

    async def embed_documents(texts):
        calls.append(list(texts))
        return [vector_for(i, text) for i, text in enumerate(texts)]

    monkeypatch.setattr(embedding_service, "embed_documents", embed_documents)
    return calls


class FakeGeminiEmbeddings:
    """Stands in for the Gemini client, below the real embedding service."""

    def __init__(self, fail_on_call=None):
        self.calls = []
        self.fail_on_call = fail_on_call

    async def aembed_documents(self, texts, *, batch_size, task_type):
        self.calls.append(list(texts))
        if len(self.calls) == self.fail_on_call:
            error = GoogleGenerativeAIError("Error embedding content")
            error.__cause__ = ClientError(400, {"error": {"code": 400, "message": "bad"}})
            raise error
        return [[1.0, float(len(self.calls)), float(i + 1)] for i in range(len(texts))]


async def stored_chunks(db_session, document_id):
    """Chunk rows straight from the database, in chunk order."""
    rows = await db_session.execute(
        select(
            KnowledgeChunk.id,
            KnowledgeChunk.content,
            KnowledgeChunk.embedding,
            KnowledgeChunk.embedding_model,
        )
        .where(KnowledgeChunk.document_id == document_id)
        .order_by(KnowledgeChunk.chunk_index)
    )
    return rows.all()


async def process(document, kb_session_factory):
    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)


# --- disabled (the default) ------------------------------------------------

def test_tests_start_with_embeddings_disabled_and_no_real_client():
    """Guards every test (including test_knowledge.py) from real Gemini calls."""
    assert settings.KNOWLEDGE_EMBEDDINGS_ENABLED is False
    assert settings.KNOWLEDGE_EMBEDDING_PROVIDER == "local"
    assert settings.GEMINI_EMBEDDING_MODEL is None
    with pytest.raises(AssertionError, match="never create a real"):
        embedding_service.get_gemini_embeddings()
    with pytest.raises(AssertionError, match="must not load the real local"):
        embedding_service.local_embeddings.get_local_embedding_model()


async def test_disabled_embeddings_keep_existing_behaviour(db_session, kb_session_factory, monkeypatch, fake_embed):
    # Even with a model configured, the switch alone decides.
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", False)
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", MODEL)
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", DIMS)
    document = await insert_document(db_session, content=long_text())

    await process(document, kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "READY"
    assert refreshed.error_message is None
    rows = await stored_chunks(db_session, document.id)
    assert len(rows) == refreshed.chunk_count >= 2
    assert all(row.embedding is None and row.embedding_model is None for row in rows)
    assert fake_embed == []  # the embedding service was never called


# --- enabled ---------------------------------------------------------------

async def test_enabled_embeddings_are_saved_with_model_name(db_session, kb_session_factory, enabled, fake_embed):
    document = await insert_document(db_session, content=long_text())

    await process(document, kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "READY"
    rows = await stored_chunks(db_session, document.id)
    assert len(rows) == refreshed.chunk_count >= 2

    # One call with every chunk, in chunk order.
    assert fake_embed == [[row.content for row in rows]]
    for position, row in enumerate(rows):
        assert row.embedding == pytest.approx(vector_for(position, row.content))
        assert row.embedding_model == MODEL


async def test_embedding_uses_several_batches(db_session, kb_session_factory, enabled, monkeypatch):
    """Runs the real embedding service; only the Gemini client is fake."""
    fake_client = FakeGeminiEmbeddings()
    monkeypatch.setattr(embedding_service, "get_gemini_embeddings", lambda: fake_client)
    monkeypatch.setattr(embedding_service, "EMBEDDING_BATCH_SIZE", 2)
    document = await insert_document(db_session, content=long_text(paragraphs=20))

    await process(document, kb_session_factory)

    refreshed = await reload(db_session, document.id)
    rows = await stored_chunks(db_session, document.id)
    assert refreshed.status == "READY"
    assert len(rows) >= 3
    assert len(fake_client.calls) == -(-len(rows) // 2)  # ceil(chunks / 2)
    assert [text for batch in fake_client.calls for text in batch] == [row.content for row in rows]
    # Second value = batch number, so vectors kept their chunk order.
    assert [row.embedding[1] for row in rows] == [float(i // 2 + 1) for i in range(len(rows))]
    assert {row.embedding_model for row in rows} == {MODEL}


# --- failures --------------------------------------------------------------

@pytest.mark.parametrize(
    "error, message",
    [
        (EmbeddingRateLimitError("x"), knowledge_service.EMBEDDING_RATE_LIMIT_MESSAGE),
        (EmbeddingTimeoutError("x"), knowledge_service.EMBEDDING_TIMEOUT_MESSAGE),
        (EmbeddingValidationError("x"), knowledge_service.EMBEDDING_FAILED_MESSAGE),
        (EmbeddingError("x"), knowledge_service.EMBEDDING_FAILED_MESSAGE),
        (RuntimeError("secret detail"), knowledge_service.UNEXPECTED_ERROR_MESSAGE),
    ],
)
async def test_embedding_failure_marks_document_failed_without_chunks(
    db_session, kb_session_factory, enabled, monkeypatch, error, message
):
    async def failing(texts):
        raise error

    monkeypatch.setattr(embedding_service, "embed_documents", failing)
    document = await insert_document(db_session, content=long_text())

    await process(document, kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "FAILED"  # never READY without embeddings
    assert refreshed.error_message == message
    assert refreshed.chunk_count == 0
    assert refreshed.is_published is False
    assert await chunk_rows(db_session, document.id) == 0


async def test_failed_later_batch_saves_nothing(db_session, kb_session_factory, enabled, monkeypatch):
    """Batch 1 succeeds, batch 2 fails: no chunk and no vector is kept."""
    fake_client = FakeGeminiEmbeddings(fail_on_call=2)
    monkeypatch.setattr(embedding_service, "get_gemini_embeddings", lambda: fake_client)
    monkeypatch.setattr(embedding_service, "EMBEDDING_BATCH_SIZE", 1)
    document = await insert_document(db_session, content=long_text())

    await process(document, kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert len(fake_client.calls) == 2
    assert refreshed.status == "FAILED"
    assert refreshed.error_message == knowledge_service.EMBEDDING_FAILED_MESSAGE
    assert await chunk_rows(db_session, document.id) == 0


async def test_enabled_but_unconfigured_fails_clearly(db_session, kb_session_factory, monkeypatch):
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", None)
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", None)
    document = await insert_document(db_session, content=long_text())

    # conftest's autouse fixture proves no Gemini client is even created.
    await process(document, kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "FAILED"
    assert refreshed.error_message == knowledge_service.EMBEDDING_NOT_CONFIGURED_MESSAGE
    assert await chunk_rows(db_session, document.id) == 0


async def test_failed_save_rolls_back_the_whole_transaction(db_session, kb_session_factory, enabled, fake_embed, monkeypatch):
    """
    If saving fails after the old chunks were deleted and new ones added,
    the transaction is rolled back: the old chunks are still there.
    """
    document = await insert_document(db_session, content=long_text())
    await process(document, kb_session_factory)
    old_ids = {row.id for row in await stored_chunks(db_session, document.id)}
    assert old_ids

    # Reprocess with a model name too long for the column (String(100)),
    # so the INSERT fails inside the save transaction.
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", "m" * 101)
    failures = []

    async def record_failure(session_factory, document_id, message):
        failures.append(message)  # skip the cleanup, to inspect the rollback

    monkeypatch.setattr(knowledge_service, "_mark_failed", record_failure)
    refreshed = await reload(db_session, document.id)
    refreshed.status = "PENDING"
    await db_session.commit()

    await process(document, kb_session_factory)

    assert failures == [knowledge_service.UNEXPECTED_ERROR_MESSAGE]
    rows = await stored_chunks(db_session, document.id)
    assert {row.id for row in rows} == old_ids  # delete was rolled back
    assert {row.embedding_model for row in rows} == {MODEL}  # new rows were not saved


# --- reprocessing ----------------------------------------------------------

async def test_reprocess_replaces_chunks_and_embeddings(db_session, kb_session_factory, enabled, monkeypatch):
    document = await insert_document(db_session, content=long_text())

    async def embed_with(value):
        async def embed_documents(texts):
            return [[value, float(i + 1), 1.0] for i in range(len(texts))]
        monkeypatch.setattr(embedding_service, "embed_documents", embed_documents)

    await embed_with(1.0)
    await process(document, kb_session_factory)
    first = await stored_chunks(db_session, document.id)

    # Reprocess with a new model name and different vectors.
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", "second-model")
    await embed_with(9.0)
    await knowledge_service.mark_for_reprocessing(db_session, await reload(db_session, document.id))
    await db_session.commit()
    await process(document, kb_session_factory)

    second = await stored_chunks(db_session, document.id)
    assert (await reload(db_session, document.id)).status == "READY"
    assert len(second) == len(first)
    assert {row.id for row in second}.isdisjoint({row.id for row in first})
    assert {row.embedding_model for row in second} == {"second-model"}
    assert all(row.embedding[0] == pytest.approx(9.0) for row in second)


async def test_failed_reprocess_keeps_previous_version_and_embeddings(
    db_session, kb_session_factory, enabled, fake_embed, monkeypatch
):
    """
    A failed reprocess must not destroy a working document: the previous
    chunks, embeddings and publication stay; the reason is recorded.
    """
    document = await insert_document(db_session, content=long_text())
    await process(document, kb_session_factory)
    refreshed = await reload(db_session, document.id)
    refreshed.is_published = True
    await db_session.commit()
    before = await stored_chunks(db_session, document.id)

    async def failing(texts):
        raise EmbeddingRateLimitError("x")

    monkeypatch.setattr(embedding_service, "embed_documents", failing)
    await knowledge_service.mark_for_reprocessing(db_session, await reload(db_session, document.id))
    await db_session.commit()
    await process(document, kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "READY"
    assert refreshed.is_published is True
    assert refreshed.chunk_count == len(before)
    assert refreshed.error_message.startswith(knowledge_service.PREVIOUS_VERSION_KEPT_PREFIX)
    assert knowledge_service.EMBEDDING_RATE_LIMIT_MESSAGE in refreshed.error_message
    after = await stored_chunks(db_session, document.id)
    assert [(r.id, r.embedding_model) for r in after] == [(r.id, r.embedding_model) for r in before]
    assert [r.embedding for r in after] == [r.embedding for r in before]


async def test_disabled_reprocess_clears_previous_embeddings(db_session, kb_session_factory, enabled, fake_embed, monkeypatch):
    """Turning embeddings off and reprocessing gives fresh, unembedded chunks."""
    document = await insert_document(db_session, content=long_text())
    await process(document, kb_session_factory)

    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", False)
    await knowledge_service.mark_for_reprocessing(db_session, await reload(db_session, document.id))
    await db_session.commit()
    await process(document, kb_session_factory)

    rows = await stored_chunks(db_session, document.id)
    assert (await reload(db_session, document.id)).status == "READY"
    assert rows and all(row.embedding is None and row.embedding_model is None for row in rows)
    assert len(fake_embed) == 1  # only the first run embedded
