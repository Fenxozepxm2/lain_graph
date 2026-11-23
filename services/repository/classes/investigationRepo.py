from typing import Any

from rich.console import Console
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import func

from services.repository.models import Relationship

console = Console() 

class InvestigationRepo:
    def __init__(self, session: AsyncSession):
        self.session = session