"""
Download the local embedding model once (setup step).

Run from backend\\:
    & "..\\venv\\Scripts\\python.exe" -m scripts.download_embedding_model

What it does:
- Downloads the public weights of LOCAL_EMBEDDING_MODEL (default
  sentence-transformers/all-MiniLM-L6-v2, about 90 MB) from Hugging Face
  into the local cache (LOCAL_EMBEDDING_CACHE_DIR, or Hugging Face's
  default cache in your user folder, outside the repository).
- Loads the model the same way the app does (offline) and embeds one
  fixed, made-up sentence to confirm it works and has the expected size.

Only the model files are downloaded. No knowledge-base document, ticket
or question is sent anywhere. After this, the app never contacts
Hugging Face: it loads the model with local_files_only=True.
"""

import os
import sys

# Downloading needs the Hub, so offline mode must be off for this script.
os.environ["HF_HUB_OFFLINE"] = "0"
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

from app.config import settings  # noqa: E402


def main() -> None:
    from sentence_transformers import SentenceTransformer

    name = settings.LOCAL_EMBEDDING_MODEL
    print(f"Downloading {name} (public model files only) ...")
    SentenceTransformer(name, device="cpu", cache_folder=settings.LOCAL_EMBEDDING_CACHE_DIR)

    # Check it loads offline exactly as the app loads it.
    from app.ai.providers.local_embeddings import get_local_embedding_model

    model = get_local_embedding_model()
    vector = model.encode_query("How do I reset my password?", normalize_embeddings=True)
    if len(vector) != settings.LOCAL_EMBEDDING_DIMENSIONS:
        sys.exit(f"Unexpected size {len(vector)}; expected {settings.LOCAL_EMBEDDING_DIMENSIONS}")
    print(f"OK: model loads offline and produces {len(vector)}-dimensional embeddings.")
    print(f"Max input length: {model.max_seq_length} tokens (longer text is truncated).")


if __name__ == "__main__":
    main()
