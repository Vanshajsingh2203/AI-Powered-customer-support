"""
The ticket resolution flowchart, built with LangGraph.

    START -> analyse --(route)--> search_knowledge_base --(found?)--> draft_answer --(checked?)--> compose_knowledge_reply -> END
                 |                        |                              |   ^
                 |                        |                              +---+ retry once with feedback
                 +--> ask_for_details     +--> ask_for_details / no_matching_article
                 +--> escalate                                           +--> ask_for_details / no_matching_article

- add_node registers a box (a function).
- add_edge is a fixed arrow.
- add_conditional_edges is a decision: a router function returns the name
  of the next box, chosen from the listed options only.
- compile() checks the graph and turns it into something you can run with
  `await graph.ainvoke(initial_state)`.

The result is only ever a suggestion for the agent: nothing here sends a
message. The agent reviews, edits and sends the reply in the ticket screen
(the "human in the loop").
"""

import logging
import time

from langgraph.graph import END, START, StateGraph

from app.ai.services.rag_service import RagCitation
from app.ai.workflows.ticket_resolution import nodes as n
from app.ai.workflows.ticket_resolution.dependencies import ResolutionDependencies
from app.ai.workflows.ticket_resolution.state import ResolutionState, TicketInput
from app.schemas.ai.knowledge_answer import KnowledgeCitation
from app.schemas.ai.resolution import TicketResolutionResponse

logger = logging.getLogger(__name__)


def build_resolution_graph(deps: ResolutionDependencies):
    """Wire the boxes and arrows together and compile the graph."""
    nodes = n.ResolutionNodes(deps)
    graph = StateGraph(ResolutionState)

    # Boxes.
    graph.add_node(n.ANALYSE, nodes.analyse)
    graph.add_node(n.SEARCH, nodes.search_knowledge_base)
    graph.add_node(n.DRAFT, nodes.draft_answer)
    graph.add_node(n.COMPOSE, nodes.compose_knowledge_reply)
    graph.add_node(n.ASK, nodes.ask_for_details)
    graph.add_node(n.ESCALATE, nodes.escalate)
    graph.add_node(n.NO_ARTICLE, nodes.no_matching_article)

    # Arrows.
    graph.add_edge(START, n.ANALYSE)
    graph.add_conditional_edges(n.ANALYSE, n.route_after_analysis, [n.SEARCH, n.ASK, n.ESCALATE, n.NO_ARTICLE])
    graph.add_conditional_edges(n.SEARCH, n.route_after_search, [n.DRAFT, n.ASK, n.NO_ARTICLE])
    graph.add_conditional_edges(n.DRAFT, n.route_after_draft, [n.COMPOSE, n.DRAFT, n.ASK, n.NO_ARTICLE])
    for last in (n.COMPOSE, n.ASK, n.ESCALATE, n.NO_ARTICLE):
        graph.add_edge(last, END)

    return graph.compile()


def _citations(state: ResolutionState) -> list[KnowledgeCitation]:
    if state.get("outcome") != "ANSWERED_FROM_KNOWLEDGE_BASE":
        return []
    citations: list[RagCitation] = state["answer"].citations
    return [KnowledgeCitation(**citation.__dict__) for citation in citations]


async def run_ticket_resolution(ticket: TicketInput, deps: ResolutionDependencies) -> TicketResolutionResponse:
    """
    Run the whole workflow for one ticket and return the agent's view of it.

    Raises the rag_service errors (busy / timeout / provider / not
    available) when an outside call fails; the endpoint maps them to HTTP.
    """
    started = time.monotonic()
    graph = build_resolution_graph(deps)
    state: ResolutionState = await graph.ainvoke({"ticket": ticket, "steps": [], "draft_attempts": 0})

    analysis = state["analysis"]
    # Outcome, path and timing only: never ticket or reply text.
    logger.info(
        "Ticket resolution: %s (route=%s, path=%s, draft_attempts=%s, %.0f ms)",
        state["outcome"], analysis.route, [s.name for s in state["steps"]],
        state.get("draft_attempts", 0), (time.monotonic() - started) * 1000,
    )
    return TicketResolutionResponse(
        outcome=state["outcome"],
        issue_summary=analysis.issue_summary,
        customer_goal=analysis.customer_goal,
        draft_reply=state.get("draft_reply"),
        agent_note=state["agent_note"],
        citations=_citations(state),
        steps=state["steps"],
        draft_attempts=state.get("draft_attempts", 0),
    )


def resolution_graph_mermaid() -> str:
    """The flowchart as a Mermaid diagram (for docs; no AI calls)."""

    async def unused(*_args, **_kwargs):  # pragma: no cover - never run
        raise RuntimeError("diagram only")

    return build_resolution_graph(ResolutionDependencies(unused, unused, unused)).get_graph().draw_mermaid()
