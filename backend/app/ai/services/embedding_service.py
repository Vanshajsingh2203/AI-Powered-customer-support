"""
Turn text into embedding vectors for the knowledge base.

The provider is chosen with KNOWLEDGE_EMBEDDING_PROVIDER. There is never
an automatic fallback from one provider to another.

- "local" (default): a Sentence Transformers model (all-MiniLM-L6-v2)
  running on this server. Text never leaves the machine. Inference is
  CPU work, so it runs in one dedicated worker thread: the event loop is
  never blocked, and only one encode runs at a time.
- "gemini": Google's embedding API. Two kinds of embedding are used and
  must not be mixed up: documents use task type RETRIEVAL_DOCUMENT and
  search questions use RETRIEVAL_QUERY. (These task types are a Gemini
  feature and are never passed to the local model.)

Safety rules:
- Nothing is embedded unless KNOWLEDGE_EMBEDDINGS_ENABLED is true and the
  selected provider is configured.
- Every vector is checked (count, length, finite numbers, not all zero)
  before it is returned, so bad vectors never reach the database.
- Logs contain only counts, batch numbers and error types, never the
  text being embedded or the API key.
- This module never touches the database, so callers can (and must)
  call it without holding a database session open.
"""

import asyncio
import logging
import math
from concurrent.futures import ThreadPoolExecutor

from google.genai.errors import APIError

from app.ai.providers import local_embeddings
from app.ai.providers.gemini import get_gemini_embeddings
from app.ai.services.llm_service import LLMTimeoutError
from app.config import settings

logger = logging.getLogger(__name__)

DOCUMENT_TASK_TYPE = "RETRIEVAL_DOCUMENT"
QUERY_TASK_TYPE = "RETRIEVAL_QUERY"

# Texts sent per request. 50 knowledge chunks (~1,500 characters each)
# stays under the library's ~20,000-token request limit, so one batch is
# normally one API request.
EMBEDDING_BATCH_SIZE = 50

# Maximum seconds to wait for one batch (or one query).
EMBEDDING_TIMEOUT_SECONDS = 60.0

# HTTP 429 (rate limit) is retried a few times with a growing pause,
# because free-tier limits are per minute. Other errors are not retried.
RATE_LIMIT_RETRY_DELAYS_SECONDS = (20.0, 60.0)

HTTP_TOO_MANY_REQUESTS = 429

# One worker thread for the local model: loading happens once, and two
# encodes never compete for the CPU (torch already uses several cores
# inside one encode).
_local_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="local-embedding")


class EmbeddingError(RuntimeError):
    """Base class for every embedding failure."""


class EmbeddingNotConfiguredError(EmbeddingError):
    """Embeddings are disabled, or the selected provider is not configured."""


class EmbeddingModelUnavailableError(EmbeddingError):
    """The local embedding model could not be loaded (e.g. not downloaded)."""


class EmbeddingRateLimitError(EmbeddingError):
    """Gemini kept answering HTTP 429 (quota or rate limit reached)."""


class EmbeddingValidationError(EmbeddingError):
    """The provider returned vectors that are unsafe to store or compare."""


class EmbeddingTimeoutError(EmbeddingError, LLMTimeoutError):
    """
    The provider did not answer in time.

    Also an LLMTimeoutError, so code that already handles AI timeouts
    treats it the same way.
    """


def active_model() -> tuple[str, int]:
    """
    (model identifier, dimensions) of the selected provider.

    The identifier is stored next to every vector. Raises
    EmbeddingNotConfiguredError if the provider is not configured.
    """
    active = settings.active_embedding_model()
    if active is None:
        raise EmbeddingNotConfiguredError(
            "GEMINI_EMBEDDING_MODEL and EMBEDDING_DIMENSIONS must both be set "
            "for the gemini embedding provider"
        )
    return active


def _expected_dimensions() -> int:
    """Return the configured dimension, or refuse if embeddings are off."""
    if not settings.KNOWLEDGE_EMBEDDINGS_ENABLED:
        raise EmbeddingNotConfiguredError("Knowledge-base embeddings are disabled")
    return active_model()[1]


def is_rate_limit_error(exc: BaseException) -> bool:
    """
    True if a Gemini failure was an HTTP 429 (rate limit or quota).

    LangChain (and our own services) wrap the original google-genai error,
    so follow the chain of attached causes. Also used by the RAG service
    for chat-model errors.
    """
    current: BaseException | None = exc
    seen: set[int] = set()
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        if isinstance(current, APIError) and current.code == HTTP_TOO_MANY_REQUESTS:
            return True
        current = current.__cause__ or current.__context__
    return False


def _validate_vector(vector, dimensions: int, position: int) -> list[float]:
    """Check one vector and return it as a plain list of floats."""
    try:
        values = [float(value) for value in vector]
    except (TypeError, ValueError) as exc:
        raise EmbeddingValidationError(f"Embedding {position} is not a list of numbers") from exc

    if len(values) != dimensions:
        raise EmbeddingValidationError(
            f"Embedding {position} has {len(values)} dimensions, expected {dimensions}"
        )
    if not all(math.isfinite(value) for value in values):
        raise EmbeddingValidationError(f"Embedding {position} contains NaN or infinity")
    # Cosine distance is undefined for an all-zero vector.
    if not any(values):
        raise EmbeddingValidationError(f"Embedding {position} is all zeros")
    return values


def _validate_vectors(vectors, expected_count: int, dimensions: int) -> list[list[float]]:
    """Check that there is exactly one valid vector per input text."""
    if not isinstance(vectors, list) or len(vectors) != expected_count:
        got = len(vectors) if isinstance(vectors, list) else type(vectors).__name__
        raise EmbeddingValidationError(f"Expected {expected_count} embeddings, got {got}")
    return [_validate_vector(vector, dimensions, i) for i, vector in enumerate(vectors)]


def _check_texts(texts: list[str]) -> None:
    """Empty text has no meaning to embed, so catch it with a clear message."""
    for i, text in enumerate(texts):
        if not isinstance(text, str) or not text.strip():
            raise ValueError(f"Text {i} is empty; cannot embed empty text")


# --------------------------------------------------------------------------
# Local provider (Sentence Transformers)
# --------------------------------------------------------------------------

def _encode_locally(texts: list[str], kind: str) -> list[list[float]]:
    """
    Blocking: load the model if needed and encode. Runs in the worker thread.

    encode_document / encode_query apply the model's own document/query
    prompts if it defines any (all-MiniLM-L6-v2 defines none, so both
    produce the same kind of vector). Vectors are normalised to length 1;
    this does not change cosine similarity but keeps values comparable.
    """
    model = local_embeddings.get_local_embedding_model()

    if kind == "document":
        limit = model.max_seq_length
        too_long = sum(1 for ids in model.tokenizer(texts)["input_ids"] if len(ids) > limit)
        if too_long:
            # Count only, never the text.
            logger.warning(
                "%s of %s texts exceed the local model's %s-token limit; their ends are not embedded",
                too_long, len(texts), limit,
            )
        encode = model.encode_document
    else:
        encode = model.encode_query

    vectors = encode(
        texts,
        batch_size=settings.LOCAL_EMBEDDING_BATCH_SIZE,
        normalize_embeddings=True,
        convert_to_numpy=True,
        show_progress_bar=False,
    )
    return vectors.tolist()


async def _run_local(texts: list[str], kind: str, timeout_seconds: float | None) -> list[list[float]]:
    """Run local encoding in the worker thread and map failures to EmbeddingErrors."""
    loop = asyncio.get_running_loop()
    future = loop.run_in_executor(_local_executor, _encode_locally, texts, kind)
    try:
        if timeout_seconds is None:
            return await future
        return await asyncio.wait_for(future, timeout=timeout_seconds)
    except asyncio.TimeoutError as exc:
        # The worker thread finishes its current encode in the background;
        # the caller simply stops waiting for it.
        logger.error("Local embedding (%s) timed out after %ss", kind, timeout_seconds)
        raise EmbeddingTimeoutError("Embedding timed out") from exc
    except local_embeddings.LocalEmbeddingModelError as exc:
        raise EmbeddingModelUnavailableError("The local embedding model is not available") from exc
    except Exception as exc:
        logger.error("Local embedding (%s) failed: %s", kind, type(exc).__name__)
        raise EmbeddingError("Local embedding failed") from exc


async def local_embed_documents(texts: list[str]) -> list[list[float]]:
    """
    Embed knowledge chunks with the local model, ignoring the on/off flag.

    Normal code calls embed_documents(), which checks the flag first. This
    is used directly only by the offline retrieval evaluation (synthetic
    data, nothing leaves the machine).
    """
    if not texts:
        return []
    _check_texts(texts)
    dimensions = settings.LOCAL_EMBEDDING_DIMENSIONS
    vectors = await _run_local(texts, "document", None)
    result = _validate_vectors(vectors, len(texts), dimensions)
    logger.info("Embedded %s texts locally", len(texts))
    return result


async def local_embed_query(text: str, *, timeout_seconds: float | None = None) -> list[float]:
    """Embed one question with the local model (see local_embed_documents)."""
    _check_texts([text])
    dimensions = settings.LOCAL_EMBEDDING_DIMENSIONS
    vectors = await _run_local([text], "query", timeout_seconds)
    return _validate_vectors(vectors, 1, dimensions)[0]


async def warm_up_local_model() -> bool:
    """
    Load the local model in the background so the first question is fast.

    Does nothing (returns False) unless embeddings are enabled with the
    local provider. Never raises: a failure is logged and the model is
    loaded (or reported unavailable) on first use instead.
    """
    if not (settings.KNOWLEDGE_EMBEDDINGS_ENABLED and settings.KNOWLEDGE_EMBEDDING_PROVIDER == "local"):
        return False
    loop = asyncio.get_running_loop()
    try:
        await loop.run_in_executor(_local_executor, local_embeddings.get_local_embedding_model)
        return True
    except Exception as exc:
        logger.error("Local embedding model warm-up failed: %s", type(exc).__name__)
        return False


# --------------------------------------------------------------------------
# Gemini provider
# --------------------------------------------------------------------------

async def _call_gemini(make_call, *, what: str, timeout_seconds=None, retry_delays=None):
    """
    Run one Gemini embedding call with a timeout and rate-limit retries.

    `make_call` creates a fresh coroutine for each attempt (a coroutine
    can only be awaited once). `what` is a short label for logs.
    `timeout_seconds` / `retry_delays` default to the module settings
    (read at call time, so tests can change them).
    """
    timeout = EMBEDDING_TIMEOUT_SECONDS if timeout_seconds is None else timeout_seconds
    delays = RATE_LIMIT_RETRY_DELAYS_SECONDS if retry_delays is None else retry_delays
    attempt = 0
    while True:
        try:
            return await asyncio.wait_for(make_call(), timeout=timeout)

        except asyncio.TimeoutError as exc:
            logger.error("Embedding %s timed out after %ss", what, timeout)
            raise EmbeddingTimeoutError("Embedding request timed out") from exc

        except Exception as exc:
            if not is_rate_limit_error(exc):
                # Only the error type: messages may echo request details.
                logger.error("Embedding %s failed: %s", what, type(exc).__name__)
                raise EmbeddingError("Embedding request failed") from exc

            if attempt >= len(delays):
                logger.error("Embedding %s still rate limited after %s retries", what, attempt)
                raise EmbeddingRateLimitError("Embedding rate limit or quota reached") from exc

            delay = delays[attempt]
            attempt += 1
            logger.warning(
                "Embedding %s rate limited (HTTP 429); retry %s in %ss", what, attempt, delay
            )
            await asyncio.sleep(delay)


async def _gemini_embed_documents(texts: list[str], dimensions: int) -> list[list[float]]:
    model = get_gemini_embeddings()
    total_batches = math.ceil(len(texts) / EMBEDDING_BATCH_SIZE)
    vectors: list[list[float]] = []

    for batch_number, start in enumerate(range(0, len(texts), EMBEDDING_BATCH_SIZE), start=1):
        batch = texts[start:start + EMBEDDING_BATCH_SIZE]
        result = await _call_gemini(
            lambda batch=batch: model.aembed_documents(
                batch,
                batch_size=len(batch),
                task_type=DOCUMENT_TASK_TYPE,
            ),
            what=f"batch {batch_number}/{total_batches}",
        )
        vectors.extend(_validate_vectors(result, len(batch), dimensions))

    logger.info("Embedded %s texts in %s batches", len(texts), total_batches)
    return vectors


async def _gemini_embed_query(text: str, dimensions: int, timeout_seconds: float | None) -> list[float]:
    model = get_gemini_embeddings()
    result = await _call_gemini(
        lambda: model.aembed_query(text, task_type=QUERY_TASK_TYPE),
        what="query",
        timeout_seconds=timeout_seconds,
        retry_delays=(),
    )
    return _validate_vector(result, dimensions, 0)


# --------------------------------------------------------------------------
# Public interface (used by knowledge processing and RAG)
# --------------------------------------------------------------------------

async def embed_documents(texts: list[str]) -> list[list[float]]:
    """
    Embed knowledge chunks with the selected provider.

    Returns one vector per text, in the same order. If anything fails,
    the whole call fails (nothing partial is returned), so a document is
    never half-embedded.
    """
    dimensions = _expected_dimensions()
    if not texts:
        return []
    _check_texts(texts)

    if settings.KNOWLEDGE_EMBEDDING_PROVIDER == "local":
        return await local_embed_documents(texts)
    return await _gemini_embed_documents(texts, dimensions)


async def embed_query(text: str, *, timeout_seconds: float | None = None) -> list[float]:
    """
    Embed one search question with the selected provider.

    A person is waiting for the answer, so a Gemini rate limit (HTTP 429)
    is reported at once instead of being retried after long pauses.
    """
    dimensions = _expected_dimensions()
    _check_texts([text])

    if settings.KNOWLEDGE_EMBEDDING_PROVIDER == "local":
        return await local_embed_query(text, timeout_seconds=timeout_seconds)
    return await _gemini_embed_query(text, dimensions, timeout_seconds)
