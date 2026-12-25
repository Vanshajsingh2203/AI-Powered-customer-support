"""
Standard retrieval metrics, written as small pure functions.

`relevant` is a list of booleans for one question's ranked results
(position 0 = best match): True if that result is relevant evidence.

- Hit Rate@k: did any relevant result appear in the top k? (0 or 1)
- Reciprocal rank: 1 / position of the first relevant result (0 if none);
  averaged over questions it is the Mean Reciprocal Rank (MRR).
- Precision@k: share of the top k results that are relevant.
- Recall@k: share of the expected evidence items found in the top k.
"""


def hit_at_k(relevant: list[bool], k: int) -> float:
    return 1.0 if any(relevant[:k]) else 0.0


def reciprocal_rank(relevant: list[bool]) -> float:
    for position, is_relevant in enumerate(relevant, start=1):
        if is_relevant:
            return 1.0 / position
    return 0.0


def precision_at_k(relevant: list[bool], k: int) -> float:
    """Divides by k (not by the number returned), the usual definition."""
    if k <= 0:
        raise ValueError("k must be positive")
    return sum(1 for is_relevant in relevant[:k] if is_relevant) / k


def recall_at_k(evidence_found_at: list[int | None], k: int) -> float:
    """
    `evidence_found_at` has one entry per expected evidence item: the
    0-based rank where it was first found, or None if it was not found.
    """
    if not evidence_found_at:
        raise ValueError("recall needs at least one expected evidence item")
    found = sum(1 for rank in evidence_found_at if rank is not None and rank < k)
    return found / len(evidence_found_at)


def mean(values: list[float]) -> float | None:
    return sum(values) / len(values) if values else None
