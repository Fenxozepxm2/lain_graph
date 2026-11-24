
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from services.repository.classes.discoveryRepo import DiscoveryRunRepository
from services.repository.classes.entityRepo import EntityRepository
from services.repository.classes.investigationRepo import InvestigationRepository
from services.repository.classes.relaRepo import RelationshipsRepo
from services.repository.database import async_session_maker


class UnitOfWork:
    def __init__(self, session_factory: async_sessionmaker[AsyncSession] = async_session_maker):
        self._session_factory = session_factory
        
    async def __aenter__(self):
        self.session = self._session_factory()
        
        # тут подключаем все наши репозитории
        # self.scan = Repository(self.session)
        self.entity = EntityRepository(self.session)
        self.relationships = RelationshipsRepo(self.session)
        self.discovery = DiscoveryRunRepository(self.session)
        self.investigation = InvestigationRepository(self.session)
        
        return self
        
    async def __aexit__(self, exc_type, exc_val, tb) -> None:
        if exc_type is None:
            await self.rollback()
        await self.session.close()
        
    async def commit(self) -> None:
        await self.session.commit()
        
    async def rollback(self) -> None:
        await self.session.rollback()
        
        
        