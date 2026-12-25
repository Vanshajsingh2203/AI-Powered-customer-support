# Ticket resolution assistant (LangGraph)

A Copilot card on the agent/admin ticket screen, **"Resolve with knowledge base"**.
It reads the ticket, decides how it should be handled, searches the published
help articles, and drafts a reply whose facts were checked against those
articles. The agent reviews it, clicks **Insert into composer**, edits, and
sends it. **The AI never sends anything.**

## Turning it on

Off by default. In `backend/.env` (see `.env.example`):

```
TICKET_RESOLUTION_ENABLED=true
# TICKET_RESOLUTION_MAX_RUNS_PER_MINUTE=5   (per user)
```

The knowledge-base step needs the RAG settings to be on too
(`KNOWLEDGE_EMBEDDINGS_ENABLED`, `KNOWLEDGE_RAG_ENABLED`; see
`knowledge_base_rag.md`). If either is off, the card says it is not available
and no AI call is made.

## Why LangGraph here

The existing AI features are single calls (LangChain chain: prompt → Gemini →
structured output). This one is a **flowchart with decisions and a loop**:
the next step depends on what the previous one found, and a rejected draft is
retried once with feedback. LangGraph lets us write each box as a small
function and draw the arrows explicitly, so the possible paths are fixed and
testable.

## The flowchart

```mermaid
graph TD;
    START([start]) --> analyse
    analyse -.->|route = KNOWLEDGE_BASE| search_knowledge_base
    analyse -.->|route = NEED_DETAILS| ask_for_details
    analyse -.->|route = ESCALATE| escalate
    analyse -.->|no usable question| no_matching_article
    search_knowledge_base -.->|passages found| draft_answer
    search_knowledge_base -.->|nothing found| no_matching_article
    search_knowledge_base -.->|nothing found, questions known| ask_for_details
    draft_answer -.->|passed source check| compose_knowledge_reply
    draft_answer -.->|failed, first try| draft_answer
    draft_answer -.->|failed twice / not answerable| no_matching_article
    draft_answer -.->|failed, questions known| ask_for_details
    compose_knowledge_reply --> END([end])
    ask_for_details --> END
    escalate --> END
    no_matching_article --> END
```

Dotted arrows are decisions (router functions). The exact graph can be
regenerated with:

```
& "..\venv\Scripts\python.exe" -c "from app.ai.workflows.ticket_resolution.graph import resolution_graph_mermaid; print(resolution_graph_mermaid())"
```

| Step | What it does | Calls |
|---|---|---|
| `analyse` | Summarises the issue, states the customer's goal as a question, picks a route, lists missing details | Gemini (1 call) |
| `search_knowledge_base` | Embeds the goal locally and searches published chunks (same search as the KB assistant) | local model + PostgreSQL |
| `draft_answer` | Gemini writes claims with quotes; the deterministic grounding checker validates every claim. On rejection it is retried **once**, with plain-language fixes for the rejection reasons | Gemini (1–2 calls) |
| `compose_knowledge_reply` | Wraps the checked claims in a fixed greeting and sign-off. `[S1]` markers are removed from the customer text; citations are shown to the agent | none |
| `ask_for_details` | Fixed greeting + the model's questions (max 4) | none |
| `escalate` | No customer reply; a note to the agent with the reason | none |
| `no_matching_article` | No customer reply; tells the agent why | none |

At most **3 Gemini calls** per run.

## Outcomes returned to the agent

| `outcome` | Draft reply? | Citations? |
|---|---|---|
| `ANSWERED_FROM_KNOWLEDGE_BASE` | yes, facts checked | yes (agent only) |
| `NEEDS_CUSTOMER_DETAILS` | yes, asks questions | no |
| `ESCALATE` | no | no |
| `NO_MATCHING_ARTICLE` | no | no |

Every response also has `issue_summary`, `customer_goal`, `agent_note`, the
`steps` taken (the path through the flowchart) and `draft_attempts`.

## API

- `GET /api/v1/ai/ticket-resolution/status`: `{enabled, message}` (agents and admins)
- `POST /api/v1/ai/ticket-resolution/tickets/{ticket_id}`: runs the workflow
  - admins: any ticket; agents: only tickets assigned to them (403 otherwise); customers: 403
  - 503 when off or not configured, or Gemini is rate-limited (`Retry-After: 60`); 504 timeout; 502 provider failure; 500 unexpected (details only in the server log)
  - 429 after `TICKET_RESOLUTION_MAX_RUNS_PER_MINUTE` runs per user per minute (in-memory, per process)

## Safety rules

- **Public messages only.** Internal notes are never put into the prompt (the result may become a customer reply).
- **Ticket text is data, not instructions**: the analyse prompt says so, and the model's output can only choose a route from a fixed list.
- **Facts in the reply come from the grounding checker**, the same one used by the KB assistant. If no draft passes, no reply is shown.
- **Greeting, sign-off and question layout are server text**, not model text. Model fields are shortened in code instead of failing on length.
- **Nothing is saved and nothing is sent.** Running it does not change the ticket. The database transaction is closed before the AI calls start.
- Logs record the outcome, the path and timing only, never ticket or reply text.

## Code

- `app/ai/workflows/ticket_resolution/`
  - `state.py`: the shared state (`steps` uses an `operator.add` reducer, so each step appends to the trace)
  - `nodes.py`: the boxes and the router functions
  - `graph.py`: wiring (`StateGraph`, `add_node`, `add_conditional_edges`, `compile`) and `run_ticket_resolution`
  - `dependencies.py`: the outside calls (Gemini analyse, KB search, grounded draft), injected so tests use fakes
- `app/schemas/ai/resolution.py`: the analysis schema and API response
- `app/api/v1/endpoints/ai_resolution.py`: the endpoint
- `app/ai/services/rag_service.py`: `retrieve_evidence` and `draft_grounded_answer`, shared with the KB assistant
- Frontend: `src/api/aiResolution.js`, `ResolveCard` in `src/features/ai/CopilotPanel.jsx`, state in `useAIAssist.js`
- Tests: `tests/test_ticket_resolution_workflow.py` (every route, retry loop, errors) and `tests/test_ai_resolution_api.py` (access, flag, rate limit, error mapping). Neither calls Gemini.

## Limits

- No memory between runs: each click starts fresh (no LangGraph checkpointer).
- The rate limiter is per process; with several server processes each has its own count.
- Answers are only as good as the published articles. If the articles don't cover something, the result is "No matching article", by design.
