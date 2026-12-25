"""
Tests for the local embedding provider (Sentence Transformers, MiniLM).

Most tests use FakeSentenceTransformer, which stands in for the model, so
they are fast and need no download. Tests marked `real_local_model` load
the real all-MiniLM-L6-v2 from the local cache (offline; skipped if it
has not been downloaded). Nothing here calls Gemini or any network
service.
"""

import asyncio
import logging
import math
import socket
import threading
import time

import numpy as np
import pytest

from app.ai.ingestion.chunking import CHUNK_SIZE, LOCAL_MODEL_CHUNK_SIZE, chunk_limits_for
from app.ai.providers import local_embeddings
from app.ai.providers.local_embeddings import (
    LocalEmbeddingModelError,
    get_local_embedding_model as real_get_local_embedding_model,  # bound before conftest patches it
    reset_local_embedding_model,
)
from app.ai.services import embedding_service, llm_service, rag_service
from app.ai.services.embedding_service import (
    EmbeddingError,
    EmbeddingModelUnavailableError,
    EmbeddingNotConfiguredError,
    EmbeddingTimeoutError,
    EmbeddingValidationError,
)
from app.ai.services.llm_service import LLMTimeoutError
from app.config import settings
from app.services import knowledge_search_service, knowledge_service
from tests.rag_fakes import MODEL as RAG_MODEL, FakeLLM, add_document, draft, enable_rag
from tests.test_ai_knowledge_api import ai_client, customer_headers  # noqa: F401  (fixtures)
from tests.test_knowledge import (  # noqa: F401  (fixtures used by name)
    chunk_rows,
    insert_document,
    kb_session_factory,
    long_text,
    reload,
)
from tests.test_knowledge_embeddings import stored_chunks
from tests.test_rag_service import session_factory  # noqa: F401  (fixture)

MODEL = "fake-local-model"
DIMS = 3
SECRET_TEXT = "customer-secret-document-text"
MINILM = "sentence-transformers/all-MiniLM-L6-v2"


class FakeSentenceTransformer:
    """Stands in for a loaded SentenceTransformer model."""

    max_seq_length = 256

    def __init__(self):
        self.calls = []
        self.threads = []
        self.result = None   # override the returned vectors
        self.error = None    # raise this from encode
        self.delay = 0.0     # seconds to block inside encode

    def tokenizer(self, texts):
        # One token per word is enough to test the length check.
        return {"input_ids": [[0] * len(text.split()) for text in texts]}

    def _encode(self, kind, texts, **kwargs):
        self.calls.append({"kind": kind, "texts": list(texts), **kwargs})
        self.threads.append(threading.current_thread().name)
        if self.delay:
            time.sleep(self.delay)
        if self.error:
            raise self.error
        if self.result is not None:
            return np.array(self.result, dtype=float)
        return np.array([[1.0, float(i + 1), float(len(text))] for i, text in enumerate(texts)])

    def encode_document(self, texts, **kwargs):
        return self._encode("document", texts, **kwargs)

    def encode_query(self, texts, **kwargs):
        return self._encode("query", texts, **kwargs)


@pytest.fixture
def fake_model(monkeypatch):
    """Local provider enabled under a fake name/size, with a fake model."""
    model = FakeSentenceTransformer()
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "local")
    monkeypatch.setattr(settings, "LOCAL_EMBEDDING_MODEL", MODEL)
    monkeypatch.setattr(settings, "LOCAL_EMBEDDING_DIMENSIONS", DIMS)
    monkeypatch.setattr(local_embeddings, "get_local_embedding_model", lambda: model)
    return model


@pytest.fixture
def clean_model_cache():
    reset_local_embedding_model()
    yield
    reset_local_embedding_model()


# --- configuration -----------------------------------------------------------

def test_active_model_follows_the_selected_provider(monkeypatch):
    assert embedding_service.active_model() == (MINILM, 384)

    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    with pytest.raises(EmbeddingNotConfiguredError):
        embedding_service.active_model()  # Gemini selected but unset: no fallback

    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", 768)
    assert embedding_service.active_model() == ("gemini-embedding-001", 768)


async def test_disabled_embeddings_never_load_the_local_model(monkeypatch, fake_model):
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", False)

    with pytest.raises(EmbeddingNotConfiguredError):
        await embedding_service.embed_documents(["hello"])
    with pytest.raises(EmbeddingNotConfiguredError):
        await embedding_service.embed_query("hello")
    assert fake_model.calls == []


def test_chunk_limits_fit_the_local_model():
    assert chunk_limits_for("local") == (LOCAL_MODEL_CHUNK_SIZE, 150)
    assert chunk_limits_for("gemini") == (CHUNK_SIZE, 200)


def test_processing_uses_local_chunk_size(monkeypatch):
    content = knowledge_service.build_processed_content("TXT", long_text(paragraphs=20))
    assert all(chunk.char_count <= LOCAL_MODEL_CHUNK_SIZE for chunk in content.chunks)

    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    gemini_content = knowledge_service.build_processed_content("TXT", long_text(paragraphs=20))
    assert len(gemini_content.chunks) < len(content.chunks)


# --- embedding with the (fake) local model -------------------------------------

async def test_embed_documents_uses_encode_document_and_keeps_order(fake_model):
    vectors = await embedding_service.embed_documents(["first", "second text"])

    assert vectors == [[1.0, 1.0, 5.0], [1.0, 2.0, 11.0]]
    assert all(isinstance(value, float) for vector in vectors for value in vector)
    [call] = fake_model.calls
    assert call["kind"] == "document"
    assert call["texts"] == ["first", "second text"]
    assert call["normalize_embeddings"] is True
    assert call["batch_size"] == settings.LOCAL_EMBEDDING_BATCH_SIZE
    # Gemini task types are never passed to the local model.
    assert "task_type" not in call and "RETRIEVAL_DOCUMENT" not in repr(call)


async def test_embed_query_uses_encode_query(fake_model):
    vector = await embedding_service.embed_query("How do I reset my password?")

    assert vector == [1.0, 1.0, float(len("How do I reset my password?"))]
    [call] = fake_model.calls
    assert call["kind"] == "query" and call["normalize_embeddings"] is True
    assert "task_type" not in call


async def test_local_encoding_runs_off_the_event_loop(fake_model):
    await embedding_service.embed_documents(["a"])
    await embedding_service.embed_query("b")

    assert all(name.startswith("local-embedding") for name in fake_model.threads)
    assert threading.current_thread().name not in fake_model.threads


async def test_batch_size_setting_is_passed_to_the_model(fake_model, monkeypatch):
    monkeypatch.setattr(settings, "LOCAL_EMBEDDING_BATCH_SIZE", 2)
    texts = [f"text {i}" for i in range(5)]

    vectors = await embedding_service.embed_documents(texts)

    assert len(vectors) == 5
    assert fake_model.calls[0]["batch_size"] == 2


async def test_empty_input_is_handled_without_loading_the_model(fake_model):
    assert await embedding_service.embed_documents([]) == []
    for bad in (["ok", "  "], [""]):
        with pytest.raises(ValueError):
            await embedding_service.embed_documents(bad)
    with pytest.raises(ValueError):
        await embedding_service.embed_query("   ")
    assert fake_model.calls == []


@pytest.mark.parametrize(
    "result",
    [
        [[1.0, 2.0]],                    # wrong dimension
        [[1.0, float("nan"), 0.0]],      # NaN
        [[1.0, float("inf"), 0.0]],      # infinity
        [[0.0, 0.0, 0.0]],               # zero vector
        [[1.0, 0.0, 0.0], [1.0, 0.0, 0.0]],  # wrong count
    ],
)
async def test_invalid_local_vectors_are_rejected(fake_model, result):
    fake_model.result = result
    with pytest.raises(EmbeddingValidationError):
        await embedding_service.embed_documents(["only one text"])


async def test_model_loading_failure_is_a_controlled_error(fake_model, monkeypatch):
    def cannot_load():
        raise LocalEmbeddingModelError("not downloaded")

    monkeypatch.setattr(local_embeddings, "get_local_embedding_model", cannot_load)

    with pytest.raises(EmbeddingModelUnavailableError):
        await embedding_service.embed_documents(["text"])
    with pytest.raises(EmbeddingModelUnavailableError):
        await embedding_service.embed_query("text")


async def test_encode_failure_is_wrapped_and_logs_no_text(fake_model, caplog):
    caplog.set_level(logging.DEBUG)
    fake_model.error = RuntimeError(SECRET_TEXT)

    with pytest.raises(EmbeddingError) as info:
        await embedding_service.embed_documents([SECRET_TEXT])

    assert SECRET_TEXT not in str(info.value)
    assert SECRET_TEXT not in caplog.text


async def test_successful_embedding_logs_no_text(fake_model, caplog):
    caplog.set_level(logging.DEBUG)
    await embedding_service.embed_documents([SECRET_TEXT])
    await embedding_service.embed_query(SECRET_TEXT)
    assert SECRET_TEXT not in caplog.text


async def test_too_long_texts_are_counted_in_a_warning(fake_model, caplog):
    caplog.set_level(logging.WARNING, logger=embedding_service.__name__)
    long_secret = " ".join([SECRET_TEXT] * 300)  # 300 "tokens" > 256

    await embedding_service.embed_documents([long_secret, "short"])

    assert "1 of 2 texts exceed" in caplog.text
    assert SECRET_TEXT not in caplog.text


async def test_query_timeout_is_a_controlled_error(fake_model):
    fake_model.delay = 0.3

    with pytest.raises(EmbeddingTimeoutError) as info:
        await embedding_service.embed_query("question", timeout_seconds=0.05)
    assert isinstance(info.value, LLMTimeoutError)
    await asyncio.sleep(0.3)  # let the worker thread finish before the next test


async def test_local_provider_never_creates_a_gemini_client(fake_model):
    # conftest makes get_gemini_embeddings raise; these must not reach it.
    await embedding_service.embed_documents(["text"])
    await embedding_service.embed_query("text")


async def test_warm_up_only_runs_when_local_embeddings_are_enabled(fake_model, monkeypatch):
    loads = []
    monkeypatch.setattr(local_embeddings, "get_local_embedding_model", lambda: loads.append(1))

    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", False)
    assert await embedding_service.warm_up_local_model() is False
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    assert await embedding_service.warm_up_local_model() is False
    assert loads == []

    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "local")
    assert await embedding_service.warm_up_local_model() is True
    assert loads == [1]


async def test_warm_up_failure_does_not_raise(fake_model, monkeypatch):
    def cannot_load():
        raise LocalEmbeddingModelError("not downloaded")

    monkeypatch.setattr(local_embeddings, "get_local_embedding_model", cannot_load)
    assert await embedding_service.warm_up_local_model() is False


# --- model loading (provider) ----------------------------------------------------

class FakeLoadedModel:
    def __init__(self, dimension=384):
        self.dimension = dimension

    def get_embedding_dimension(self):
        return self.dimension


def test_model_is_loaded_offline_once_and_reused(monkeypatch, clean_model_cache):
    import sentence_transformers

    created = []

    def fake_constructor(name, **kwargs):
        created.append((name, kwargs))
        return FakeLoadedModel()

    monkeypatch.setattr(sentence_transformers, "SentenceTransformer", fake_constructor)

    first = real_get_local_embedding_model()
    second = real_get_local_embedding_model()

    assert first is second
    [(name, kwargs)] = created
    assert name == MINILM
    assert kwargs["local_files_only"] is True  # never downloads at runtime
    assert kwargs["device"] == "cpu"


def test_concurrent_first_use_loads_the_model_once(monkeypatch, clean_model_cache):
    import sentence_transformers

    created = []

    def slow_constructor(name, **kwargs):
        created.append(name)
        time.sleep(0.1)
        return FakeLoadedModel()

    monkeypatch.setattr(sentence_transformers, "SentenceTransformer", slow_constructor)
    threads = [threading.Thread(target=real_get_local_embedding_model) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert created == [MINILM]


def test_changing_the_model_name_loads_the_new_model(monkeypatch, clean_model_cache):
    import sentence_transformers

    monkeypatch.setattr(sentence_transformers, "SentenceTransformer", lambda name, **kw: FakeLoadedModel())
    first = real_get_local_embedding_model()
    monkeypatch.setattr(settings, "LOCAL_EMBEDDING_MODEL", "another/model")
    assert real_get_local_embedding_model() is not first


def test_missing_model_raises_a_clear_error(monkeypatch, clean_model_cache):
    import sentence_transformers

    def not_downloaded(name, **kwargs):
        raise OSError("C:/private/path/not found")

    monkeypatch.setattr(sentence_transformers, "SentenceTransformer", not_downloaded)

    with pytest.raises(LocalEmbeddingModelError, match="download_embedding_model"):
        real_get_local_embedding_model()


def test_model_with_the_wrong_dimension_is_refused(monkeypatch, clean_model_cache):
    import sentence_transformers

    monkeypatch.setattr(sentence_transformers, "SentenceTransformer", lambda name, **kw: FakeLoadedModel(768))

    with pytest.raises(LocalEmbeddingModelError, match="768"):
        real_get_local_embedding_model()


# --- load logging (visible in the Uvicorn terminal) --------------------------------

LOADER_LOGGER = local_embeddings.__name__


def test_successful_load_logs_model_name_and_dimension_from_the_model(monkeypatch, clean_model_cache, caplog):
    import sentence_transformers

    asked = []

    class CountingModel(FakeLoadedModel):
        def get_embedding_dimension(self):
            asked.append(1)
            return super().get_embedding_dimension()

    monkeypatch.setattr(sentence_transformers, "SentenceTransformer", lambda name, **kw: CountingModel())
    caplog.set_level(logging.INFO, logger=LOADER_LOGGER)

    real_get_local_embedding_model()

    messages = [r.getMessage() for r in caplog.records if r.name == LOADER_LOGGER]
    assert f"Loading local embedding model {MINILM} (offline, CPU) ..." in messages
    assert f"Local embedding model loaded successfully: {MINILM} | dimensions=384" in messages
    assert len(asked) == 2  # size check + success message both ask the loaded model


def test_failed_load_logs_error_type_and_model_but_not_the_message(monkeypatch, clean_model_cache, caplog):
    import sentence_transformers

    def not_downloaded(name, **kwargs):
        raise OSError("C:/private/path/not found")

    monkeypatch.setattr(sentence_transformers, "SentenceTransformer", not_downloaded)
    caplog.set_level(logging.INFO, logger=LOADER_LOGGER)

    with pytest.raises(LocalEmbeddingModelError):
        real_get_local_embedding_model()

    [error] = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert MINILM in error.getMessage() and "OSError" in error.getMessage()
    assert "download_embedding_model" in error.getMessage()
    assert "private/path" not in caplog.text
    assert "loaded successfully" not in caplog.text


def test_wrong_dimension_is_logged_as_an_error(monkeypatch, clean_model_cache, caplog):
    import sentence_transformers

    monkeypatch.setattr(sentence_transformers, "SentenceTransformer", lambda name, **kw: FakeLoadedModel(768))
    caplog.set_level(logging.INFO, logger=LOADER_LOGGER)

    with pytest.raises(LocalEmbeddingModelError):
        real_get_local_embedding_model()

    [error] = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert "768" in error.getMessage() and "384" in error.getMessage()
    assert "loaded successfully" not in caplog.text


def test_app_makes_the_loader_info_logs_visible():
    import app.main  # noqa: F401  (configures the logger on import)

    model_logger = logging.getLogger(LOADER_LOGGER)
    assert model_logger.isEnabledFor(logging.INFO)
    assert any(isinstance(h, logging.StreamHandler) for h in model_logger.handlers)
    assert logging.getLogger("app.ai.services.embedding_service").handlers == []  # nothing else changed


# --- knowledge processing with the local provider ---------------------------------

async def test_processing_saves_local_vectors_with_the_local_model_name(db_session, kb_session_factory, fake_model):
    document = await insert_document(db_session, content=long_text())

    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)

    refreshed = await reload(db_session, document.id)
    rows = await stored_chunks(db_session, document.id)
    assert refreshed.status == "READY"
    assert len(rows) == refreshed.chunk_count >= 2
    assert {row.embedding_model for row in rows} == {MODEL}
    assert all(len(row.embedding) == DIMS for row in rows)
    assert [call["kind"] for call in fake_model.calls] == ["document"]
    assert fake_model.calls[0]["texts"] == [row.content for row in rows]


async def test_missing_local_model_fails_processing_with_a_clear_message(
    db_session, kb_session_factory, fake_model, monkeypatch
):
    def cannot_load():
        raise LocalEmbeddingModelError("not downloaded")

    monkeypatch.setattr(local_embeddings, "get_local_embedding_model", cannot_load)
    document = await insert_document(db_session, content=long_text())

    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "FAILED"
    assert refreshed.error_message == knowledge_service.EMBEDDING_MODEL_UNAVAILABLE_MESSAGE
    assert await chunk_rows(db_session, document.id) == 0


async def test_failed_local_reprocess_keeps_the_previous_version(db_session, kb_session_factory, fake_model):
    document = await insert_document(db_session, content=long_text())
    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)
    refreshed = await reload(db_session, document.id)
    refreshed.is_published = True
    await db_session.commit()
    before = await stored_chunks(db_session, document.id)

    fake_model.error = RuntimeError("boom")
    await knowledge_service.mark_for_reprocessing(db_session, await reload(db_session, document.id))
    await db_session.commit()
    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)

    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "READY" and refreshed.is_published is True
    assert refreshed.error_message.startswith(knowledge_service.PREVIOUS_VERSION_KEPT_PREFIX)
    after = await stored_chunks(db_session, document.id)
    assert [(r.id, r.embedding_model, list(r.embedding)) for r in after] == [
        (r.id, r.embedding_model, list(r.embedding)) for r in before
    ]


async def test_reprocessing_moves_gemini_vectors_to_the_local_model(
    db_session, kb_session_factory, fake_model, monkeypatch
):
    """Switching provider + reprocessing replaces old vectors; none are mixed."""
    document = await insert_document(db_session, content=long_text())
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", DIMS)

    async def gemini_like(texts):
        return [[0.0, 1.0, float(i + 1)] for i in range(len(texts))]

    original_embed = embedding_service.embed_documents
    monkeypatch.setattr(embedding_service, "embed_documents", gemini_like)
    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)
    assert {r.embedding_model for r in await stored_chunks(db_session, document.id)} == {"gemini-embedding-001"}

    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "local")
    monkeypatch.setattr(embedding_service, "embed_documents", original_embed)
    await knowledge_service.mark_for_reprocessing(db_session, await reload(db_session, document.id))
    await db_session.commit()
    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)

    assert {r.embedding_model for r in await stored_chunks(db_session, document.id)} == {MODEL}


# --- search never mixes models ---------------------------------------------------

async def test_search_only_compares_vectors_from_the_active_model(db_session, fake_model):
    await add_document(db_session, "Gemini-embedded guide", [("gemini text", [1.0, 0.0, 0.0], 1, 1)],
                       model="gemini-embedding-001")
    await add_document(db_session, "Local guide", [("local text", [1.0, 0.2, 0.0], 1, 1)], model=MODEL)

    results = await knowledge_search_service.search_chunks(db_session, [1.0, 0.0, 0.0])

    assert [r.content for r in results] == ["local text"]


# --- RAG with the local provider ---------------------------------------------------

@pytest.fixture
def local_rag(monkeypatch, fake_model):
    """RAG on; the question is embedded by the fake local model; fake Gemini answers."""
    enable_rag(monkeypatch)  # local provider, model RAG_MODEL, 3 dims
    fake_model.result = [[1.0, 0.0, 0.0]]
    llm = FakeLLM(draft())
    monkeypatch.setattr(llm_service, "generate_structured", llm)
    return fake_model, llm


async def test_rag_embeds_the_question_locally_and_sends_evidence_to_gemini(db_session, session_factory, local_rag):
    model, llm = local_rag
    await add_document(db_session, "Refund Policy", [("Annual plans can be refunded within 30 days.", [1.0, 0.0, 0.0], 1, 1)],
                       model=RAG_MODEL)

    answer = await rag_service.answer_question("How long do refunds take?", session_factory=session_factory)

    assert [call["kind"] for call in model.calls] == ["query"]
    assert model.calls[0]["texts"] == ["How long do refunds take?"]
    assert answer.status == "answered" and answer.citations[0].document_title == "Refund Policy"
    [call] = llm.calls
    assert "Annual plans can be refunded within 30 days." in call["prompt"]
    assert call["model_name"] == settings.KNOWLEDGE_RAG_MODEL  # existing Gemini config, unchanged


async def test_rag_skips_gemini_without_sufficient_local_evidence(db_session, session_factory, local_rag):
    model, llm = local_rag
    model.result = [[0.0, 0.0, 1.0]]  # unrelated to every stored chunk
    await add_document(db_session, "Refund Policy", [("Refunds within 30 days.", [1.0, 0.0, 0.0], 1, 1)],
                       model=RAG_MODEL)

    answer = await rag_service.answer_question("Student discount?", session_factory=session_factory)

    assert answer.status == "insufficient_evidence"
    assert llm.calls == []


@pytest.mark.parametrize(
    "setup, expected",
    [
        ("unavailable", rag_service.RagNotAvailableError),
        ("timeout", rag_service.RagTimeoutError),
        ("broken", rag_service.RagProviderError),
    ],
)
async def test_rag_handles_local_embedding_failures(session_factory, local_rag, monkeypatch, setup, expected):
    model, llm = local_rag
    if setup == "unavailable":
        def cannot_load():
            raise LocalEmbeddingModelError("not downloaded")
        monkeypatch.setattr(local_embeddings, "get_local_embedding_model", cannot_load)
    elif setup == "timeout":
        model.delay = 0.3
        monkeypatch.setattr(settings, "KNOWLEDGE_RAG_TIMEOUT_SECONDS", 0.05)
    else:
        model.error = RuntimeError("broken")

    with pytest.raises(expected):
        await rag_service.answer_question("How long do refunds take?", session_factory=session_factory)
    assert llm.calls == []
    if setup == "timeout":
        await asyncio.sleep(0.3)


async def test_api_reports_missing_local_model_as_unavailable(ai_client, customer_headers, local_rag, monkeypatch):
    def cannot_load():
        raise LocalEmbeddingModelError("C:/private/path")

    monkeypatch.setattr(local_embeddings, "get_local_embedding_model", cannot_load)

    response = await ai_client.post(
        "/api/v1/ai/knowledge/ask", json={"question": "How long do refunds take?"}, headers=customer_headers
    )

    assert response.status_code == 503
    assert "private" not in response.text and "download" not in response.text


# --- the real model (offline) -------------------------------------------------------

@pytest.fixture
def real_model():
    try:
        return local_embeddings.get_local_embedding_model()
    except LocalEmbeddingModelError:
        pytest.skip("Local model not downloaded (run: python -m scripts.download_embedding_model)")


def _cosine(a, b):
    return sum(x * y for x, y in zip(a, b)) / (math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b)))


@pytest.mark.real_local_model
def test_real_model_loads_without_any_network_access(monkeypatch, clean_model_cache):
    def no_network(*args, **kwargs):
        raise AssertionError("network access attempted")

    monkeypatch.setattr(socket.socket, "connect", no_network)
    monkeypatch.setattr(socket.socket, "connect_ex", no_network)
    try:
        model = local_embeddings.get_local_embedding_model()
    except LocalEmbeddingModelError:
        pytest.skip("Local model not downloaded")
    vector = model.encode_query("Where is my order?", normalize_embeddings=True)
    assert len(vector) == 384


@pytest.mark.real_local_model
async def test_real_model_produces_normalised_384_dimension_vectors(monkeypatch, real_model):
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)

    documents = await embedding_service.embed_documents(["Refunds take 5 to 10 business days.", "Reset your password from the login page."])
    query = await embedding_service.embed_query("How do I reset my password?")

    assert real_model.get_embedding_dimension() == 384
    assert all(len(vector) == 384 for vector in documents + [query])
    assert all(math.isclose(math.sqrt(sum(v * v for v in vector)), 1.0, abs_tol=1e-4) for vector in documents + [query])
    assert embedding_service.active_model() == (MINILM, 384)
    # Same text, same vector (deterministic).
    assert await embedding_service.embed_query("How do I reset my password?") == pytest.approx(query)


@pytest.mark.real_local_model
async def test_real_model_ranks_by_meaning(monkeypatch, real_model):
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)
    password, refund, shipping = await embedding_service.embed_documents([
        "To change your password, open the sign-in page and choose 'Forgot password'.",
        "Annual subscriptions can be refunded within 30 days of purchase.",
        "Express delivery arrives within two working days.",
    ])
    query = await embedding_service.embed_query("I can't log in, how do I get a new password?")

    scores = [_cosine(query, password), _cosine(query, refund), _cosine(query, shipping)]
    assert scores[0] == max(scores)
    assert scores[0] - max(scores[1:]) > 0.1


@pytest.mark.real_local_model
async def test_real_model_end_to_end_processing_and_search(db_session, kb_session_factory, monkeypatch, real_model):
    """Synthetic document -> chunks -> MiniLM vectors in pgvector -> search."""
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)
    text = (
        "Shipping guide\n\nStandard delivery takes three to five working days. Express delivery arrives "
        "within two working days and costs extra.\n\n" + "Filler paragraph about our company history. " * 40 +
        "\n\nReturns\n\nUnused items can be returned within 30 days for a full refund."
    )
    document = await insert_document(db_session, content=text.encode())
    await knowledge_service.process_document(document.id, session_factory=kb_session_factory)
    refreshed = await reload(db_session, document.id)
    assert refreshed.status == "READY" and refreshed.chunk_count >= 2
    refreshed.is_published = True
    await db_session.commit()

    rows = await stored_chunks(db_session, document.id)
    assert {row.embedding_model for row in rows} == {MINILM}
    assert all(len(row.embedding) == 384 for row in rows)

    query = await embedding_service.embed_query("Can I send back something I bought?")
    results = await knowledge_search_service.search_chunks(db_session, query, top_k=3)
    assert "returned within 30 days" in results[0].content
