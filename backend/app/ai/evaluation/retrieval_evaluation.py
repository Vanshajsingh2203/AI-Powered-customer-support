"""
Retrieval evaluation for the knowledge base.

Loads the labelled dataset (backend/evaluation/knowledge_eval_dataset.json),
chunks its documents with the real ingestion pipeline, stores the chunks
and vectors with pgvector, runs each question through the real search
service and scores the ranked results.

The embedding functions are passed in, so the same code runs with:
- the offline hashing embedder (tests; no network, no cost), or
- the approved Gemini embedding service (only via the script, and only
  with explicit confirmation; the corpus is synthetic, not real data).

The caller provides the database session and is responsible for rolling
it back: nothing here commits.
"""

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Awaitable, Callable

from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.evaluation.metrics import hit_at_k, mean, precision_at_k, recall_at_k, reciprocal_rank
from app.ai.ingestion.chunking import CHUNK_OVERLAP, CHUNK_SIZE, chunk_pages
from app.ai.ingestion.cleaning import clean_pages
from app.ai.ingestion.extraction import ExtractedPage
from app.models.knowledge import KnowledgeChunk, KnowledgeDocument
from app.services.knowledge_search_service import KnowledgeSearchResult, search_chunks

DATASET_PATH = Path(__file__).resolve().parents[3] / "evaluation" / "knowledge_eval_dataset.json"
HIT_RATE_AT_3_TARGET = 0.80

EmbedDocuments = Callable[[list[str]], Awaitable[list[list[float]]]]
EmbedQuery = Callable[[str], Awaitable[list[float]]]


@dataclass(frozen=True)
class ExpectedEvidence:
    document: str
    contains: str
    page: int | None = None


@dataclass(frozen=True)
class EvalCase:
    id: str
    category: str
    question: str
    answerable: bool
    expected: tuple[ExpectedEvidence, ...]


@dataclass(frozen=True)
class EvalDocument:
    title: str
    pages: tuple[str, ...]


@dataclass(frozen=True)
class EvalDataset:
    documents: tuple[EvalDocument, ...]
    cases: tuple[EvalCase, ...]


@dataclass
class CaseResult:
    case: EvalCase
    relevant: list[bool]
    evidence_ranks: list[int | None]
    top_similarity: float | None
    best_relevant_similarity: float | None


@dataclass
class RetrievalReport:
    embedding_model: str
    k_values: tuple[int, ...]
    chunk_count: int
    case_results: list[CaseResult] = field(default_factory=list)

    @property
    def answerable(self) -> list[CaseResult]:
        return [r for r in self.case_results if r.case.answerable]

    @property
    def unanswerable(self) -> list[CaseResult]:
        return [r for r in self.case_results if not r.case.answerable]

    def hit_rate(self, k: int, results: list[CaseResult] | None = None) -> float | None:
        results = self.answerable if results is None else results
        return mean([hit_at_k(r.relevant, k) for r in results])

    def mrr(self, results: list[CaseResult] | None = None) -> float | None:
        results = self.answerable if results is None else results
        return mean([reciprocal_rank(r.relevant) for r in results])

    def precision(self, k: int) -> float | None:
        return mean([precision_at_k(r.relevant, k) for r in self.answerable])

    def recall(self, k: int) -> float | None:
        return mean([recall_at_k(r.evidence_ranks, k) for r in self.answerable])

    def by_category(self) -> dict[str, list[CaseResult]]:
        groups: dict[str, list[CaseResult]] = {}
        for result in self.answerable:
            groups.setdefault(result.case.category, []).append(result)
        return groups

    def meets_target(self) -> bool:
        hit3 = self.hit_rate(3)
        return hit3 is not None and hit3 >= HIT_RATE_AT_3_TARGET

    def threshold_table(self) -> list[tuple[float, float, float]]:
        """
        For candidate minimum-similarity thresholds: (threshold, share of
        answerable questions whose best relevant chunk passes, share of
        unanswerable questions whose best chunk is rejected). Helps choose
        KNOWLEDGE_RAG_MIN_SIMILARITY from data instead of guessing.
        """
        candidates = sorted(
            {round(r.best_relevant_similarity, 2) for r in self.answerable if r.best_relevant_similarity is not None}
            | {round(r.top_similarity, 2) for r in self.unanswerable if r.top_similarity is not None}
        )
        table = []
        for threshold in candidates:
            kept = mean([
                1.0 if (r.best_relevant_similarity is not None and r.best_relevant_similarity >= threshold) else 0.0
                for r in self.answerable
            ])
            rejected = mean([
                1.0 if (r.top_similarity is None or r.top_similarity < threshold) else 0.0
                for r in self.unanswerable
            ])
            table.append((threshold, kept or 0.0, rejected if rejected is not None else 1.0))
        return table


def load_dataset(path: Path = DATASET_PATH) -> EvalDataset:
    raw = json.loads(path.read_text(encoding="utf-8"))
    documents = tuple(EvalDocument(d["title"], tuple(d["pages"])) for d in raw["documents"])
    cases = tuple(
        EvalCase(
            id=c["id"],
            category=c["category"],
            question=c["question"],
            answerable=c["answerable"],
            expected=tuple(ExpectedEvidence(**e) for e in c["expected"]),
        )
        for c in raw["cases"]
    )
    return EvalDataset(documents, cases)


def _normalise(text: str) -> str:
    return " ".join(text.lower().split())


def evidence_matches(result: KnowledgeSearchResult, evidence: ExpectedEvidence) -> bool:
    """A retrieved chunk supports an evidence item if it is from the right
    document, contains the key phrase and (if given) covers the page."""
    if result.document_title != evidence.document:
        return False
    if _normalise(evidence.contains) not in _normalise(result.content):
        return False
    if evidence.page is not None and not (result.page_start <= evidence.page <= result.page_end):
        return False
    return True


def score_case(case: EvalCase, results: list[KnowledgeSearchResult]) -> CaseResult:
    relevant = [any(evidence_matches(r, e) for e in case.expected) for r in results]
    evidence_ranks = [
        next((rank for rank, r in enumerate(results) if evidence_matches(r, e)), None)
        for e in case.expected
    ]
    relevant_similarities = [r.similarity for r, ok in zip(results, relevant) if ok]
    return CaseResult(
        case=case,
        relevant=relevant,
        evidence_ranks=evidence_ranks,
        top_similarity=results[0].similarity if results else None,
        best_relevant_similarity=max(relevant_similarities) if relevant_similarities else None,
    )


async def load_corpus(
    session: AsyncSession,
    dataset: EvalDataset,
    embed_documents: EmbedDocuments,
    embedding_model: str,
    chunk_size: int = CHUNK_SIZE,
    chunk_overlap: int = CHUNK_OVERLAP,
) -> int:
    """Chunk, embed and insert the corpus as READY, published documents.
    Returns the number of chunks. Flushes only; never commits."""
    chunk_count = 0
    for document in dataset.documents:
        pages = clean_pages([ExtractedPage(i, text) for i, text in enumerate(document.pages, start=1)])
        chunks = chunk_pages(pages, chunk_size=chunk_size, chunk_overlap=chunk_overlap)
        vectors = await embed_documents([chunk.content for chunk in chunks])
        if len(vectors) != len(chunks):
            raise ValueError("Embedding count does not match chunk count")

        data = "\n\f\n".join(document.pages).encode("utf-8")
        row = KnowledgeDocument(
            title=document.title,
            original_filename=f"{document.title}.txt",
            file_type="TXT",
            file_size=len(data),
            # Prefixed so evaluation rows can never collide with real uploads.
            content_sha256=hashlib.sha256(b"retrieval-eval:" + data).hexdigest(),
            file_data=data,
            status="READY",
            is_published=True,
            page_count=len(pages),
            chunk_count=len(chunks),
            char_count=sum(len(p.text) for p in pages),
        )
        session.add(row)
        await session.flush()
        session.add_all(
            KnowledgeChunk(
                document_id=row.id,
                chunk_index=chunk.chunk_index,
                page_start=chunk.page_start,
                page_end=chunk.page_end,
                content=chunk.content,
                char_count=chunk.char_count,
                embedding=vector,
                embedding_model=embedding_model,
            )
            for chunk, vector in zip(chunks, vectors)
        )
        await session.flush()
        chunk_count += len(chunks)
    return chunk_count


async def run_retrieval_evaluation(
    session: AsyncSession,
    *,
    embed_documents: EmbedDocuments,
    embed_query: EmbedQuery,
    embedding_model: str,
    dimensions: int,
    dataset: EvalDataset | None = None,
    k_values: tuple[int, ...] = (3, 5),
    chunk_size: int = CHUNK_SIZE,
    chunk_overlap: int = CHUNK_OVERLAP,
) -> RetrievalReport:
    """Load the corpus, search every question and score the results.

    Vectors are stored under a label starting with "eval:" and searched
    with that label only, so real knowledge-base content in the same
    database can never take part in (or leak into) the evaluation.
    Pass the chunk sizes production uses for this embedding provider
    (chunking.chunk_limits_for) so the evaluation matches real processing."""
    dataset = dataset or load_dataset()
    label = f"eval:{embedding_model}"
    top_k = max(k_values)

    chunk_count = await load_corpus(session, dataset, embed_documents, label, chunk_size, chunk_overlap)
    report = RetrievalReport(embedding_model=embedding_model, k_values=k_values, chunk_count=chunk_count)

    for case in dataset.cases:
        query_vector = await embed_query(case.question)
        results = await search_chunks(
            session, query_vector, top_k=top_k, embedding_model=label, dimensions=dimensions
        )
        report.case_results.append(score_case(case, results))
    return report


def format_report(report: RetrievalReport) -> str:
    """Plain-text summary for the command line."""

    def pct(value: float | None) -> str:
        return "n/a" if value is None else f"{value * 100:.1f}%"

    lines = [
        f"Embedding model: {report.embedding_model}",
        f"Chunks searched: {report.chunk_count}",
        f"Answerable questions: {len(report.answerable)}   Unanswerable: {len(report.unanswerable)}",
        "",
    ]
    for k in report.k_values:
        lines.append(
            f"Hit Rate@{k}: {pct(report.hit_rate(k))}   Precision@{k}: {pct(report.precision(k))}   "
            f"Recall@{k}: {pct(report.recall(k))}"
        )
    mrr = report.mrr()
    lines.append(f"MRR: {'n/a' if mrr is None else f'{mrr:.3f}'}")
    lines.append(
        f"Target Hit Rate@3 >= {HIT_RATE_AT_3_TARGET:.0%}: {'MET' if report.meets_target() else 'NOT MET'}"
    )
    lines += ["", "By category (answerable):"]
    for category, results in sorted(report.by_category().items()):
        lines.append(
            f"  {category:<16} n={len(results):<2} Hit@3 {pct(report.hit_rate(3, results))}  "
            f"MRR {report.mrr(results):.3f}"
        )
    lines += ["", "Misses at k=3:"]
    misses = [r.case.id for r in report.answerable if not hit_at_k(r.relevant, 3)]
    lines.append("  " + (", ".join(misses) if misses else "none"))
    lines += ["", "Threshold analysis (min similarity -> answerable kept / unanswerable rejected):"]
    for threshold, kept, rejected in report.threshold_table():
        lines.append(f"  {threshold:+.2f}  kept {pct(kept)}  rejected {pct(rejected)}")
    return "\n".join(lines)
