"""add pgvector embedding columns to knowledge_chunks

Revision ID: c7048ca56662
Revises: b8cd62de2698
Create Date: 2026-12-01 18:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from pgvector.sqlalchemy import VECTOR


# revision identifiers, used by Alembic.
revision: str = 'c7048ca56662'
down_revision: Union[str, Sequence[str], None] = 'b8cd62de2698'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """
    Enable pgvector and add nullable embedding columns.

    Both columns are nullable, so existing chunks are kept unchanged
    (they simply have no embedding yet). No index is created: search
    starts as exact cosine distance.
    """
    # Does nothing if the extension is already enabled.
    op.execute('CREATE EXTENSION IF NOT EXISTS vector')

    # No fixed dimension yet; it becomes VECTOR(N) once the model is verified.
    op.add_column('knowledge_chunks', sa.Column('embedding', VECTOR(), nullable=True))
    op.add_column(
        'knowledge_chunks',
        sa.Column('embedding_model', sa.String(length=100), nullable=True),
    )
    op.create_check_constraint(
        'check_knowledge_chunk_embedding_pair',
        'knowledge_chunks',
        '(embedding IS NULL) = (embedding_model IS NULL)',
    )


def downgrade() -> None:
    """
    Remove the constraint and both columns (any stored embeddings are lost).

    The vector extension is intentionally left installed: it belongs to the
    whole database, and dropping it could break other objects using it.
    """
    op.drop_constraint(
        'check_knowledge_chunk_embedding_pair',
        'knowledge_chunks',
        type_='check',
    )
    op.drop_column('knowledge_chunks', 'embedding_model')
    op.drop_column('knowledge_chunks', 'embedding')
