
from rich.console import Console
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import func

console = Console() 

from services.repository.models import Investigation, InvestigationEntity


class InvestigationRepository:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def create(self, root_entity_id: int, status: str = "completed") -> int:
        
        """
        Создаёт расследование с передаваемой корневой сущностью
        Возвращает Investigation.id и Investigation.root_entity_id
        """
        
        # если расследование с таким root_entity_id уже существует, перезаписывает статус и updated_at
        stmt = (
            pg_insert(Investigation)
            .values(root_entity_id=root_entity_id, status=status)
            .on_conflict_do_update(
                index_elements=["root_entity_id"],
                set_={"status": status, "updated_at": func.now()},
            )
            .returning(Investigation.id, Investigation.root_entity_id)
        )
        result = await self.session.execute(stmt)
        return result.scalar_one()

    async def attach_entities(
        self,
        investigation_id: int,
        entity_ids: list[int],
        root_entity_id: int,
    ) -> None:
        """
        Заполняет таблицу InvestigationEntity
        """
    
        if not entity_ids:
            return

        rows = [
            {
                "investigation_id": investigation_id,
                "entity_id": ent_id,
                "is_root": (ent_id == root_entity_id),
            }
            for ent_id in entity_ids
        ]

        stmt = (
            pg_insert(InvestigationEntity)
            .values(rows)
            .on_conflict_do_nothing()  # если сущность уже привязана к этому расследованию пропускаем
        )
        await self.session.execute(stmt)
        
        

        