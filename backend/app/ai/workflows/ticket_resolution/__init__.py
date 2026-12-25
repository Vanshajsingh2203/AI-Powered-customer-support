"""
Ticket resolution assistant: a LangGraph workflow that helps an agent
answer a ticket from the knowledge base. See graph.py for the flowchart.
"""

from app.ai.workflows.ticket_resolution.graph import build_resolution_graph, run_ticket_resolution
from app.ai.workflows.ticket_resolution.state import TicketInput

__all__ = ["TicketInput", "build_resolution_graph", "run_ticket_resolution"]
