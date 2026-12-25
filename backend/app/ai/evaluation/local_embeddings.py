"""
A deterministic, offline "embedding" for testing the evaluation pipeline.

Not to be confused with the real local embedding model
(app/ai/providers/local_embeddings.py, all-MiniLM-L6-v2). This is a
word-hashing stand-in, used as evaluation provider "hashing".

It hashes words into a fixed-size vector (bag of words). It makes no
network call and costs nothing, but it only understands shared words,
not meaning: it cannot match paraphrases the way a real embedding model
does. Scores produced with it check that the pipeline works; they say
nothing about the quality of real semantic search.
"""

import hashlib
import math
import re

LOCAL_EMBEDDING_MODEL = "local-hashing-bow-v1"
LOCAL_EMBEDDING_DIMENSIONS = 256

_STOP_WORDS = frozenset(
    "a an and are as at be by can do does for from how i if in is it my of on or "
    "our the this to was we what when where which who will with you your".split()
)


def _tokens(text: str) -> list[str]:
    words = re.findall(r"[a-z0-9]+", text.lower())
    tokens = []
    for word in words:
        if word in _STOP_WORDS:
            continue
        # Very rough stemming so "refunds"/"refunded" match "refund".
        for suffix in ("ing", "ed", "s"):
            if len(word) > len(suffix) + 2 and word.endswith(suffix):
                word = word[: -len(suffix)]
                break
        tokens.append(word)
    return tokens


def embed_text(text: str, dimensions: int = LOCAL_EMBEDDING_DIMENSIONS) -> list[float]:
    vector = [0.0] * dimensions
    for token in _tokens(text):
        digest = hashlib.md5(token.encode("utf-8")).digest()
        index = int.from_bytes(digest[:4], "big") % dimensions
        sign = 1.0 if digest[4] % 2 == 0 else -1.0
        vector[index] += sign
    norm = math.sqrt(sum(value * value for value in vector))
    if norm == 0:
        # Text with no usable words: a fixed non-zero vector, never all zeros.
        vector[0] = 1.0
        return vector
    return [value / norm for value in vector]


async def embed_documents(texts: list[str]) -> list[list[float]]:
    return [embed_text(text) for text in texts]


async def embed_query(text: str) -> list[float]:
    return embed_text(text)
