from typing import Any

from rich.console import Console
from sqlalchemy.dialects.postgresql import insert as pg_insert

from sqlalchemy.sql import func

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from services.repository.models import Entity

console = Console() 

class EntityRepository:
    def __init__(self, session: AsyncSession):
        self.session = session
    
    
    async def get_ent(self, entity_type: str, entity_value: str) -> Entity:
        
        # пишем sql запрос к базе 
        stmt = select(Entity).where(
            Entity.type == entity_type,
            Entity.value == entity_value,   
        )
        
        # получаем результат выполнения sql запросса
        result = await self.session.execute(stmt)

        # возвращается сущность или none
        entity = result.scalar_one_or_none()
        
        
        # проверка, существует ли такая сущность
        if entity is not None:
            return entity
        else:
            
            
            new_entity = Entity(
                type=entity_type,
                value=entity_value
            )
            
            self.session.add(new_entity)
            
            # выполняем запрос, но не завершаем транзакцию
            await self.session.flush()
            
            return new_entity
    
    
    
    async def insert_entities(self, items: dict[str, Any]) -> dict[str, Any]:
        # подготовливается запрос к бдшке
        stmt = pg_insert(Entity).values(items)
        
        query = stmt.on_conflict_do_update(
            index_elements=["value"],
            set_={"updated_at": func.now()} # при конфликте т.е. когда найдётся уже существующую сущность, обновит updated_at
        ).returning(Entity.id, Entity.value)
        
        result = await self.session.execute(query)
        
        
        # возвращает список кортежей id, value
        rows = result.all()
        
        mapping = {row.value: row.id for row in rows}
        
        return mapping    
        