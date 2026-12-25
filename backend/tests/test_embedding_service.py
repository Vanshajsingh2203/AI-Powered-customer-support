"""
Unit tests for the embedding service.

Gemini is never called: get_gemini_embeddings is replaced by a fake that
records each call and returns hand-made vectors.
"""

import asyncio
import logging

import pytest
from google.genai.errors import ClientError, ServerError
from langchain_google_genai import GoogleGenerativeAIEmbeddings
from langchain_google_genai._common import GoogleGenerativeAIError

from app.ai.providers import gemini
from app.ai.services import embedding_service
from app.ai.services.embedding_service import (
    EmbeddingError,
    EmbeddingNotConfiguredError,
    EmbeddingRateLimitError,
    EmbeddingTimeoutError,
    EmbeddingValidationError,
    embed_documents,
    embed_query,
)
from app.ai.services.llm_service import LLMTimeoutError
from app.config import Settings, settings

DIMS = 3
SECRET_TEXT = "customer-secret-document-text"


def gemini_error(code: int) -> GoogleGenerativeAIError:
    """Build the error the LangChain wrapper raises, with the real cause attached."""
    body = {"error": {"code": code, "status": "X", "message": "boom"}}
    cause = ClientError(code, body) if code < 500 else ServerError(code, body)
    error = GoogleGenerativeAIError(f"Error embedding content: {cause}")
    error.__cause__ = cause
    return error


class FakeEmbeddings:
    """Stands in for GoogleGenerativeAIEmbeddings."""

    def __init__(self):
        self.document_calls = []
        self.query_calls = []
        self.failures = []          # exceptions to raise before succeeding
        self.document_result = None  # override the returned vectors
        self.query_result = None
        self.delay = 0.0

    async def _maybe_fail(self):
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.failures:
            raise self.failures.pop(0)

    async def aembed_documents(self, texts, *, batch_size, task_type):
        self.document_calls.append({"texts": list(texts), "batch_size": batch_size, "task_type": task_type})
        await self._maybe_fail()
        if self.document_result is not None:
            return self.document_result
        # One distinct, valid vector per text.
        return [[1.0, float(len(self.document_calls)), float(i + 1)] for i in range(len(texts))]

    async def aembed_query(self, text, *, task_type):
        self.query_calls.append({"text": text, "task_type": task_type})
        await self._maybe_fail()
        return self.query_result if self.query_result is not None else [0.5, 0.25, 1.0]


@pytest.fixture
def enabled(monkeypatch):
    """Turn Gemini embeddings on with a fake model name and dimension (test only)."""
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", "fake-embedding-model")
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", DIMS)
    # No real waiting between rate-limit retries.
    monkeypatch.setattr(embedding_service, "RATE_LIMIT_RETRY_DELAYS_SECONDS", (0.0, 0.0))


@pytest.fixture
def fake(monkeypatch):
    model = FakeEmbeddings()
    monkeypatch.setattr(embedding_service, "get_gemini_embeddings", lambda: model)
    return model


# --- configuration ---------------------------------------------------------

def test_embedding_settings_are_off_and_unset_by_default():
    fields = Settings.model_fields
    assert fields["KNOWLEDGE_EMBEDDINGS_ENABLED"].default is False
    assert fields["GEMINI_EMBEDDING_MODEL"].default is None
    assert fields["EMBEDDING_DIMENSIONS"].default is None
    # The local model is the default provider; Gemini must be chosen explicitly.
    assert fields["KNOWLEDGE_EMBEDDING_PROVIDER"].default == "local"
    assert fields["LOCAL_EMBEDDING_MODEL"].default == "sentence-transformers/all-MiniLM-L6-v2"
    assert fields["LOCAL_EMBEDDING_DIMENSIONS"].default == 384


async def test_disabled_embeddings_never_call_gemini(monkeypatch, fake):
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", False)
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", "fake-embedding-model")
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", DIMS)

    with pytest.raises(EmbeddingNotConfiguredError):
        await embed_documents(["hello"])
    with pytest.raises(EmbeddingNotConfiguredError):
        await embed_query("hello")
    assert fake.document_calls == [] and fake.query_calls == []


@pytest.mark.parametrize("model_name, dims", [(None, DIMS), ("", DIMS), ("fake-embedding-model", None)])
async def test_enabled_but_unconfigured_is_refused(monkeypatch, fake, model_name, dims):
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDINGS_ENABLED", True)
    monkeypatch.setattr(settings, "KNOWLEDGE_EMBEDDING_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", model_name)
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", dims)

    with pytest.raises(EmbeddingNotConfiguredError):
        await embed_documents(["hello"])
    assert fake.document_calls == []


# --- provider factory ------------------------------------------------------

def test_get_gemini_embeddings_reuses_api_key_and_sets_dimension(monkeypatch):
    """Creating the client makes no network call."""
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", "fake-embedding-model")
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", 768)

    model = gemini.get_gemini_embeddings()

    assert isinstance(model, GoogleGenerativeAIEmbeddings)
    assert model.model == "fake-embedding-model"
    assert model.output_dimensionality == 768
    assert model.google_api_key.get_secret_value() == settings.GEMINI_API_KEY


def test_get_gemini_embeddings_requires_configuration(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_EMBEDDING_MODEL", None)
    monkeypatch.setattr(settings, "EMBEDDING_DIMENSIONS", None)

    with pytest.raises(RuntimeError, match="not configured"):
        gemini.get_gemini_embeddings()


# --- documents and queries -------------------------------------------------

async def test_embed_documents_uses_document_task_type_and_keeps_order(enabled, fake):
    vectors = await embed_documents(["first", "second"])

    assert fake.document_calls == [
        {"texts": ["first", "second"], "batch_size": 2, "task_type": "RETRIEVAL_DOCUMENT"}
    ]
    assert vectors == [[1.0, 1.0, 1.0], [1.0, 1.0, 2.0]]
    assert all(isinstance(value, float) for vector in vectors for value in vector)


async def test_embed_documents_sends_batches(enabled, fake, monkeypatch):
    monkeypatch.setattr(embedding_service, "EMBEDDING_BATCH_SIZE", 2)
    texts = [f"text {i}" for i in range(5)]

    vectors = await embed_documents(texts)

    assert [call["texts"] for call in fake.document_calls] == [texts[0:2], texts[2:4], texts[4:5]]
    assert len(vectors) == 5
    # Order is preserved across batches (2nd value = batch number).
    assert [vector[1] for vector in vectors] == [1.0, 1.0, 2.0, 2.0, 3.0]


async def test_default_batch_size_is_used(enabled, fake):
    texts = [f"text {i}" for i in range(embedding_service.EMBEDDING_BATCH_SIZE + 1)]

    await embed_documents(texts)

    assert [len(call["texts"]) for call in fake.document_calls] == [
        embedding_service.EMBEDDING_BATCH_SIZE,
        1,
    ]


async def test_embed_documents_with_no_texts_makes_no_call(enabled, fake):
    assert await embed_documents([]) == []
    assert fake.document_calls == []


@pytest.mark.parametrize("texts", [["ok", ""], ["   "], ["ok", None]])
async def test_empty_text_is_rejected_before_calling_gemini(enabled, fake, texts):
    with pytest.raises(ValueError, match="empty"):
        await embed_documents(texts)
    assert fake.document_calls == []


async def test_embed_query_uses_query_task_type(enabled, fake):
    vector = await embed_query("How do I reset my password?")

    assert fake.query_calls == [{"text": "How do I reset my password?", "task_type": "RETRIEVAL_QUERY"}]
    assert vector == [0.5, 0.25, 1.0]


async def test_empty_query_is_rejected(enabled, fake):
    with pytest.raises(ValueError):
        await embed_query("  ")
    assert fake.query_calls == []


# --- validation ------------------------------------------------------------

@pytest.mark.parametrize(
    "result, message",
    [
        ([[1.0, 2.0, 3.0]], "Expected 2 embeddings, got 1"),
        ([[1.0, 2.0, 3.0]] * 3, "Expected 2 embeddings, got 3"),
        ([[1.0, 2.0, 3.0], [1.0, 2.0]], "2 dimensions, expected 3"),
        ([[1.0, 2.0, 3.0], [1.0, float("nan"), 3.0]], "NaN or infinity"),
        ([[1.0, 2.0, 3.0], [1.0, float("inf"), 3.0]], "NaN or infinity"),
        ([[1.0, 2.0, 3.0], [0.0, 0.0, 0.0]], "all zeros"),
        ([[1.0, 2.0, 3.0], ["a", "b", "c"]], "not a list of numbers"),
        ("not a list", "Expected 2 embeddings"),
    ],
)
async def test_invalid_document_vectors_are_rejected(enabled, fake, result, message):
    fake.document_result = result

    with pytest.raises(EmbeddingValidationError, match=message):
        await embed_documents(["a", "b"])


@pytest.mark.parametrize("result", [[1.0, 2.0], [0.0, 0.0, 0.0], [1.0, float("nan"), 1.0]])
async def test_invalid_query_vector_is_rejected(enabled, fake, result):
    fake.query_result = result

    with pytest.raises(EmbeddingValidationError):
        await embed_query("question")


async def test_a_bad_later_batch_fails_the_whole_call(enabled, fake, monkeypatch):
    """Nothing partial is returned, so a document is never half-embedded."""
    monkeypatch.setattr(embedding_service, "EMBEDDING_BATCH_SIZE", 1)
    original = fake.aembed_documents

    async def second_batch_is_all_zeros(texts, *, batch_size, task_type):
        vectors = await original(texts, batch_size=batch_size, task_type=task_type)
        return [[0.0, 0.0, 0.0]] if len(fake.document_calls) == 2 else vectors

    fake.aembed_documents = second_batch_is_all_zeros

    with pytest.raises(EmbeddingValidationError, match="all zeros"):
        await embed_documents(["a", "b", "c"])
    # It stopped at the bad batch instead of continuing.
    assert len(fake.document_calls) == 2


# --- timeouts and errors ---------------------------------------------------

async def test_timeout_raises_embedding_timeout_error(enabled, fake, monkeypatch):
    monkeypatch.setattr(embedding_service, "EMBEDDING_TIMEOUT_SECONDS", 0.01)
    fake.delay = 1.0

    with pytest.raises(EmbeddingTimeoutError) as excinfo:
        await embed_documents(["slow"])

    # Existing AI timeout handling also recognises it.
    assert isinstance(excinfo.value, LLMTimeoutError)
    assert isinstance(excinfo.value, EmbeddingError)


async def test_rate_limit_is_retried_then_succeeds(enabled, fake):
    fake.failures = [gemini_error(429)]

    vectors = await embed_documents(["a"])

    assert len(fake.document_calls) == 2
    assert len(vectors) == 1


async def test_persistent_rate_limit_raises_after_retries(enabled, fake):
    fake.failures = [gemini_error(429) for _ in range(5)]

    with pytest.raises(EmbeddingRateLimitError):
        await embed_documents(["a"])

    # 1 first attempt + 2 retries.
    assert len(fake.document_calls) == 1 + len(embedding_service.RATE_LIMIT_RETRY_DELAYS_SECONDS)


async def test_query_rate_limit_is_handled(enabled, fake):
    fake.failures = [gemini_error(429) for _ in range(5)]

    with pytest.raises(EmbeddingRateLimitError):
        await embed_query("question")


@pytest.mark.parametrize("error", [gemini_error(400), gemini_error(403), gemini_error(500), RuntimeError("x")])
async def test_other_errors_are_not_retried(enabled, fake, error):
    fake.failures = [error]

    with pytest.raises(EmbeddingError) as excinfo:
        await embed_documents(["a"])

    assert not isinstance(excinfo.value, EmbeddingRateLimitError)
    assert len(fake.document_calls) == 1


async def test_logs_never_contain_text_or_api_key(enabled, fake, caplog):
    fake.failures = [gemini_error(429), gemini_error(429), gemini_error(429), gemini_error(400)]
    caplog.set_level(logging.DEBUG, logger=embedding_service.__name__)

    with pytest.raises(EmbeddingRateLimitError):
        await embed_documents([SECRET_TEXT])
    with pytest.raises(EmbeddingError):
        await embed_query(SECRET_TEXT)
    fake.failures = []
    await embed_documents([SECRET_TEXT])

    logged = "\n".join(record.getMessage() for record in caplog.records)
    assert logged  # something was logged
    assert SECRET_TEXT not in logged
    assert settings.GEMINI_API_KEY not in logged
    assert "boom" not in logged  # Gemini's own error message is not echoed


# --- interactive query behaviour --------------------------------------------

async def test_query_rate_limit_is_not_retried(enabled, fake):
    """A person is waiting, so a 429 is reported at once (no long pauses)."""
    fake.failures = [gemini_error(429)]

    with pytest.raises(EmbeddingRateLimitError):
        await embed_query("question")
    assert len(fake.query_calls) == 1


async def test_query_uses_its_own_timeout(enabled, fake):
    fake.delay = 1.0

    with pytest.raises(EmbeddingTimeoutError):
        await embed_query("question", timeout_seconds=0.01)


def test_rate_limit_detection_follows_wrapped_errors():
    from app.ai.services.embedding_service import is_rate_limit_error

    inner = gemini_error(429)
    try:
        try:
            raise inner
        except GoogleGenerativeAIError as exc:
            raise RuntimeError("AI model invocation failed") from exc
    except RuntimeError as wrapped:
        assert is_rate_limit_error(wrapped)

    assert not is_rate_limit_error(gemini_error(500))
    assert not is_rate_limit_error(ValueError("x"))
