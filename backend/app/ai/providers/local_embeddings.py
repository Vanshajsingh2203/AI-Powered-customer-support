"""
Local Sentence Transformers embedding model (default: all-MiniLM-L6-v2).

Everything runs on this machine: text is turned into vectors by the CPU
here and is never sent to Hugging Face, Google or anyone else.

- The weights are read from the local Hugging Face cache only
  (local_files_only=True), so loading makes no network call. Download them
  once with: python -m scripts.download_embedding_model
- The model is loaded lazily, once per process, and then reused.
- Loading and encoding are slow, blocking CPU work: call these functions
  from a worker thread (embedding_service does), never directly from
  async code.
"""

import logging
import os
import threading

# Hugging Face libraries read these when first imported. Offline mode and
# no telemetry make sure that using the model never contacts the Hub.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

from app.config import settings  # noqa: E402  (after the environment setup)

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_model = None
_model_key: tuple[str, str | None] | None = None


class LocalEmbeddingModelError(RuntimeError):
    """The local model could not be loaded (not downloaded, broken, or wrong size)."""


def _load(model_name: str, cache_dir: str | None, dimensions: int):
    # Imported here: torch is large, and the app should not pay for it
    # while knowledge-base embeddings are switched off.
    from sentence_transformers import SentenceTransformer

    logger.info("Loading local embedding model %s (offline, CPU) ...", model_name)
    try:
        model = SentenceTransformer(
            model_name,
            device="cpu",
            cache_folder=cache_dir,
            local_files_only=True,
        )
    except Exception as exc:
        # Error type only: messages can contain local file paths.
        logger.error(
            "Could not load local embedding model %s: %s "
            "(offline load from the local cache; if it is not downloaded, run "
            "python -m scripts.download_embedding_model)",
            model_name, type(exc).__name__,
        )
        raise LocalEmbeddingModelError(
            "The local embedding model is not available. "
            "Download it once with: python -m scripts.download_embedding_model"
        ) from exc

    actual = model.get_embedding_dimension()
    if actual != dimensions:
        logger.error(
            "Local embedding model %s produces %s dimensions, but "
            "LOCAL_EMBEDDING_DIMENSIONS is %s; model not used",
            model_name, actual, dimensions,
        )
        raise LocalEmbeddingModelError(
            f"The local embedding model produces {actual} dimensions, "
            f"but LOCAL_EMBEDDING_DIMENSIONS is {dimensions}"
        )
    return model


def get_local_embedding_model():
    """
    Return the shared local model, loading it on first use.

    Thread-safe: if two threads ask at once, the model is loaded once.
    It is reloaded only if the configured model name or cache changes.
    Raises LocalEmbeddingModelError if it cannot be loaded.
    """
    global _model, _model_key
    key = (settings.LOCAL_EMBEDDING_MODEL, settings.LOCAL_EMBEDDING_CACHE_DIR)
    with _lock:
        if _model is not None and _model_key == key:
            return _model
        model = _load(key[0], key[1], settings.LOCAL_EMBEDDING_DIMENSIONS)
        _model, _model_key = model, key
        # The dimension is read from the loaded model itself, not from settings.
        logger.info(
            "Local embedding model loaded successfully: %s | dimensions=%s",
            key[0], model.get_embedding_dimension(),
        )
        return model


def reset_local_embedding_model() -> None:
    """Forget the loaded model (used by tests)."""
    global _model, _model_key
    with _lock:
        _model, _model_key = None, None
