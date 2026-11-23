from typing import Any

from rich.console import Console
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import func

from services.repository.models import Entity, Entity_details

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
    
    
    
    async def insert_nodes(self, items: list[dict[str, Any]]) -> dict[str, Any]:
        """
        Сохраняет узлы в Entity и их описания в Entity_details
        Возвращает словарь {value: entity_id}
        """
        
        if not items:
            console.print("[red] Ошибка [red]\n" + "items пустые (insert_nodes)")
            return {}

        # подготавливаем строки на первую вставку в Entity 
        # "value":"item"
        uniq_nodes: dict[str, dict[str, Any]] = {}
        
        # получем уникальные ноды по "value": "item" 
        for item in items:
            value = item.get('label','')
            if value:
                uniq_nodes[value] = item
        
        if not uniq_nodes:
            console.print("[red] Ошибка [red]\n" + "uniq_nodes пустые (insert_nodes)")
            return {}
        
        ent_rows = [
            {
                "type": node.get('group', ''),
                "value": value
            }
            for value, node in uniq_nodes.items()
        ]
        
        entity_stmt = (
            pg_insert(Entity)
            .values(ent_rows)
            .on_conflict_do_update(
                index_elements=["value"],
                set_={"updated_at": func.now()} # при конфликте т.е. когда найдётся уже существующую сущность, обновит updated_at
            )
            .returning(Entity.id, Entity.value)
        )
        
        result = await self.session.execute(entity_stmt)
        
        
        # "value": "id"
        mapping:dict[str, int] = {row.value: int(row.id) for row in result.all()}

        
        details_rows = []
        
        for value, node in uniq_nodes.items():
            entity_id = mapping.get(value)
            if not entity_id:
                continue
            
            details_rows.append({
                "entity_id": entity_id,
                "details": node
            })
        
        
        if details_rows:
            
            details_stmt = pg_insert(Entity_details).values(details_rows)
            details_upsert = details_stmt.on_conflict_do_update(
                    index_elements=["entity_id"],
                    set_={"details": details_stmt.excluded.details}
            )
            await self.session.execute(details_upsert)
            
        
        return mapping    
        