from datetime import datetime
from typing import Any

from sqlalchemy import TIMESTAMP, ForeignKey, Integer, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import (
    AsyncAttrs,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from ...config import load_config

config = load_config()

class Base(AsyncAttrs, DeclarativeBase):
    pass





class Entity(Base):
    """
    Единый реестр сущностей: домены, IP, ASN, префиксы и другие объекты.
    """
    __tablename__ = "entities"
    
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    
    type: Mapped[str] = mapped_column(
        doc="Тип ноды. ip, domain, asn, prefix"
    )
    
    value: Mapped[str] = mapped_column(unique=True, index=True, nullable=False, server_default="")
    
    created_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
        
    updated_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())

    




class Relationship(Base):
    """
    Связи между сущностями: RESOLVES_TO, HAS_MX, IN_PREFIX и т. д.
    """
    __tablename__ = "relationships"
    
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)

    source_id: Mapped[int] = mapped_column(
        doc="От кого"
    )
        
    target_id: Mapped[int] = mapped_column(
        doc="К чему"
    )
    
    type: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    created_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
        
    updated_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
    metadata: Mapped[dict[str, Any]] = mapped_column(JSONB)


class Observation(Base):
    """
    Источники, время получения и конкретные свидетельства
    """
    __tablename__ = "observations"
    

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    
    relationship_id: Mapped[int] = mapped_column(Integer, ForeignKey())
    
    discovery_run_id: Mapped[int] = mapped_column(Integer, ForeignKey())
    
    source: Mapped[str]
    
    observed_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now(), doc="Когда получено")
    
    first_seen: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
    last_seen: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
    raw_data: Mapped[dict[str, Any]] = mapped_column(JSONB)



class Investigation(Base):
    """
    Расследования. Какой домен исследовали, когда, в каком статусе
    """

    __tablename__ = "investigations"
    
    
    root_entity_id: Mapped[int] = mapped_column(
        doc="FK"
    )

    status: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    created_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
        
    updated_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    


class InvestigationEntity(Base):
    """
    Какие сущности относятся к какому расследованию
    """
    __tablename__ = "investigation_entities"

    investigation_id: Mapped[int] = mapped_column(Integer, ForeignKey())
    
    entity_id: Mapped[int] = mapped_column(Integer, ForeignKey())
    
    discovered_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
    is_root: Mapped[bool]
    
    



class DiscoveryRuns(Base):
    """
    Отдельные запуски сбора данных
    """
    __tablename__ = "discovery_runs"

    id: Mapped[int] =   mapped_column(Integer, primary_key=True, autoincrement=True)

    investigation_id: Mapped[int] = mapped_column(Integer, ForeignKey())
    
    started_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
        
    finished_at: Mapped[datetime] = mapped_column(TIMESTAMP, nullable=False, server_default=func.now())
    
    status: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    



class SourceResults(Base):
    """
    Статус каждого источника в конкретном запуске
    """
    __tablename__ = "source_results"

    id: Mapped[int] =   mapped_column(Integer, primary_key=True, autoincrement=True)
    
    discovery_run_id: Mapped[int] = mapped_column(Integer, ForeignKey())
    
    source: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    status: Mapped[str] = mapped_column(nullable=False, server_default="")
    
    duration_ms: Mapped[int]
    
    error_msg: Mapped[str] = mapped_column(Text)
    
    

class entity_details(Base):
    """
    Дополнительные данные специализированных типов сущностей
    """
    __tablename__ = "entity_details"
    
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    
    entity_id: Mapped[int] = mapped_column(Integer, ForeignKey())
    
    details: Mapped[dict[str, Any]] = mapped_column(JSONB)
    