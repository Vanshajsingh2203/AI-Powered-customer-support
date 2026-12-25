# Knowledge base and RAG assistant

How the knowledge-base assistant works, how to switch it on safely, and
what data goes where. All commands run from `backend\` in PowerShell.

## Architecture (hybrid)

| Step | What does it | Where it runs |
|---|---|---|
| Document → text → chunks | `app/ai/ingestion/` (pypdf, LangChain text splitter) | this server |
| Chunk → vector (embedding) | **all-MiniLM-L6-v2** via Sentence Transformers (`app/ai/providers/local_embeddings.py`) | this server (CPU) |
| Store and search vectors | PostgreSQL + pgvector, cosine distance (`app/services/knowledge_search_service.py`) | your database |
| Question → vector | the same MiniLM model | this server |
| Answer from the retrieved excerpts | **Gemini** (`GEMINI_MODEL`, or `KNOWLEDGE_RAG_MODEL`) through the existing `llm_service.generate_structured` | Google |
| Claim-to-source check | `app/ai/services/grounding.py` (deterministic rules, no AI model) called by `rag_service.ground_answer`; answer text and citations are built here, never taken from model text | this server |

Request flow for `POST /api/v1/ai/knowledge/ask`:

1. The question is embedded locally (no network).
2. pgvector returns the closest published chunks that were embedded with
   the same model and dimension.
3. Chunks below `KNOWLEDGE_RAG_MIN_SIMILARITY` are dropped. If none are
   left, the API answers "not enough information" and **Gemini is not
   called**.
4. Otherwise the question and those chunks (marked as untrusted text) go
   to Gemini, which returns a list of **claims**: one fact each, the
   source numbers that state it, and exact quotes copied from those sources.
5. Every claim is checked (see "Grounding checks"). If any claim fails, the
   whole answer is replaced by the "not enough information" result.
6. Otherwise the server writes the answer, one sentence per claim followed
   by its markers (`... [S1][S4].`), and builds the citations from the
   database rows.

## Grounding checks

Each claim must pass all of these (`app/ai/services/grounding.py`):

| Check | Rejects |
|---|---|
| Structure | empty claim, no source numbers, no quotes, more than 10 claims, 3 quotes or 5 sources per claim, claims over 400 characters |
| Source numbers | any number that was not given to the model (e.g. `S7`, `S0`) |
| Quote anchoring | a quote shorter than 3 words (or with fewer than 2 meaningful words, e.g. "the laptop"), or not found word for word (ignoring case, spacing and punctuation) in a source the claim cites. A quote found only in another source is a wrong citation |
| Numbers and currency | a number (digits or words like "twice") or currency in the claim that its quotes do not contain |
| Negation | a claim that drops or adds "not", "never", "except" and similar words compared with its quotes |
| Relatedness | a claim that shares no content word with its quotes |
| Borrowed or invented detail | a two-word phrase that only an *uncited* retrieved source contains (e.g. "compressed air" attached to the wrong source), a phrase of words found in no source, or more than 3 words found in no source |

Rejections are logged as reason codes and counts only (for example
`borrowed_detail=1`), never with question, claim or source text. A model
reply that does not match the schema is also treated as "not enough
information", not as a provider error.

Limits: the rules check words, numbers and phrases, not meaning. A claim
that swaps one word for a word found elsewhere in the sources (for
example "month" for "week") can pass; numbers are compared as sets, so a
number that appears anywhere in the quotes counts as supported; and
quoting a sentence that a tampered document planted is still possible.
On the paraphrase test set (`tests/test_grounding.py`) 0 of 37 correct
claims are rejected.

Live test (fictional laptop policy, Gemini free tier, 2026-12-23/24):
correct answers with correct citations for battery swelling, local
repair shops, shutdowns, gaming heat and vent cleaning; correct refusals
for a price not in the document and for off-topic questions (no Gemini
call). The replacement question is refused: the document's list heading
("a replacement is offered when") and its list items were split into
different chunks, and Gemini cites only the chunk with the items, so its
claims borrow a phrase from an uncited source. Each Gemini answer took
about 1-6 seconds; one took 22 seconds, close to the 25-second timeout.

Run the server with `--reload` (the documented command). On Windows,
`uvicorn` without `--reload` uses an event loop that the PostgreSQL
driver cannot use, and every database call fails.

## Data flow and privacy

- **Embedding is fully local.** Documents and questions are turned into
  vectors on this machine. The model is loaded with `local_files_only=True`
  and the Hugging Face offline and no-telemetry switches set, so using it
  never contacts Hugging Face. There is **no automatic fallback** to a
  cloud embedding service: if the local model is missing, processing
  fails with a clear message and the assistant reports "unavailable".
- **Answer generation uses Gemini.** For each answered question Google
  receives the question text and the retrieved excerpts (up to
  `KNOWLEDGE_RAG_TOP_K`, ~900 characters each), plus the fixed
  instructions. Nothing is sent when no excerpt passes the threshold.
- **The unpaid Gemini tier is not approved for confidential data.**
  Google's terms for unpaid services allow it to use submitted content to
  improve its products, human reviewers may read it, and they say not to
  submit sensitive, confidential or personal information. On the free
  tier, enable the assistant only with public or synthetic knowledge-base
  content and test questions, never real customer tickets or private
  documents. Customers' own questions can contain personal details, so
  real customer use needs a paid tier (or a local answer model), decided
  separately. In the EEA, UK and Switzerland, Google requires paid
  services.
- Logs contain counts, IDs, timings and error types only: no questions,
  document text, prompts, model responses or API keys.
- The API key stays in `backend/.env` and is never sent to the frontend.

## Setup

1. Install dependencies (includes `sentence-transformers` and CPU `torch`):

   ```powershell
   & "..\venv\Scripts\python.exe" -m pip install -r requirements.txt
   ```

   On Linux servers, install the CPU build of torch first to avoid a
   multi-GB CUDA download:
   `pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu`.

2. Download the model once (~90 MB of public model files; no project data
   is sent):

   ```powershell
   & "..\venv\Scripts\python.exe" -m scripts.download_embedding_model
   ```

   It prints `OK: model loads offline and produces 384-dimensional embeddings.`
   The weights go to the Hugging Face cache in your user folder (or
   `LOCAL_EMBEDDING_CACHE_DIR`), outside the repository. Never commit them.

## Configuration (`backend/.env`)

```env
KNOWLEDGE_EMBEDDINGS_ENABLED=true
KNOWLEDGE_EMBEDDING_PROVIDER=local
LOCAL_EMBEDDING_MODEL=sentence-transformers/all-MiniLM-L6-v2
LOCAL_EMBEDDING_DIMENSIONS=384
# Only after the approval described in "Data flow and privacy":
KNOWLEDGE_RAG_ENABLED=true
KNOWLEDGE_RAG_MIN_SIMILARITY=0.35
```

Gemini keeps using the existing `GEMINI_API_KEY` and `GEMINI_MODEL`; no
second key or integration exists. `KNOWLEDGE_RAG_MODEL`, `KNOWLEDGE_RAG_TOP_K`,
`KNOWLEDGE_RAG_TIMEOUT_SECONDS` and `KNOWLEDGE_RAG_MAX_QUESTIONS_PER_MINUTE`
are optional. Restart the server after changing `.env`.

## Reprocess existing documents

Vectors are labelled with the model that made them, and search only
compares vectors from the active model and dimension. So documents
processed before (without embeddings, or with Gemini vectors) are not
searchable until reprocessed. As an admin, call
`POST /api/v1/admin/knowledge/documents/{id}/reprocess` for each document
(from `http://127.0.0.1:8000/docs`). A published document stays searchable
with its previous version while it is reprocessed, and keeps that version
if reprocessing fails.

## Evaluate retrieval and choose the threshold

```powershell
& "..\venv\Scripts\python.exe" -m scripts.evaluate_knowledge_retrieval            # local MiniLM (default)
& "..\venv\Scripts\python.exe" -m scripts.evaluate_knowledge_retrieval --provider hashing
```

This uses the synthetic dataset in `evaluation/knowledge_eval_dataset.json`
on `TEST_DATABASE_URL`, inside a transaction that is rolled back. It never
calls a language model. The threshold table shows, for each minimum
similarity, how many answerable questions keep their evidence and how many
unanswerable ones are rejected. Results differ per model, so re-run it
when the model changes, and ideally add questions that reflect your real
(public) help articles.

## Turn it off

Set `KNOWLEDGE_RAG_ENABLED=false` (the assistant page then shows
"not available", and no Gemini call is made). Set
`KNOWLEDGE_EMBEDDINGS_ENABLED=false` to stop creating embeddings as well.
Restart the server.

## Check that no cloud embedding calls happen

- `KNOWLEDGE_EMBEDDING_PROVIDER=local`: the only other value is `gemini`,
  and nothing switches to it automatically.
- Run the offline test, which blocks all network sockets while loading the
  model and embedding:

  ```powershell
  & "..\venv\Scripts\python.exe" -m pytest tests\test_local_embeddings.py -v -k "network"
  ```

- At startup the Uvicorn terminal shows
  `Local embedding model loaded successfully: <model> | dimensions=384`
  (the dimension is read from the loaded model), or an ERROR line with
  the failure type. Embedding with Gemini would instead log
  `Embedded N texts in M batches`.
