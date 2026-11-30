import sys
from pathlib import Path
from typing import Annotated

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware

from services.crtsh import discover_subdomains
from services.graph import GraphBuilder, _add_subdomains_to_graph
from services.repository.uow import UnitOfWork
from services.service import _enrich_with_http_probe

root_path = Path(__file__).resolve().parent.parent
if str(root_path) not in sys.path:
    sys.path.append(str(root_path))

from services.service import dns_discover_graph

app = FastAPI(title="DNS Graph API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/dns-graph")
async def get_graph(domain: Annotated[str, Query(..., example="github.com")]):
    try:
        data = await dns_discover_graph(domain)
        return data
    except Exception as e:
        return {"error": str(e), "nodes": [], "links": []}

@app.get("/api/retry/crtsh", 
        description="retry для crtsh источника"
        )
async def retrty_crtsh(domain: str, investigation_id: int):
    try:

        
        graph = GraphBuilder()
        graph.add_node(domain, domain, "domain")
        
        # получаем сабдомены от crtsh
        subdomains = await discover_subdomains(domain)
       
        # добавляем сабдомены к новому графу 
        _add_subdomains_to_graph(graph, domain, subdomains)
       
        # потом прогоняем их через http_probe
        data = await _enrich_with_http_probe(graph, domain, subdomains)
        
        
        if len(graph.nodes > 1):    
            async with UnitOfWork() as uow:
                # добавляем в БД обновлённые данные
                mapping = await uow.entity.insert_nodes(graph.nodes)
                root_entity_id = mapping[domain]
                
                # добавляем к расследованию сущности
                await uow.investigation.attach_entities(investigation_id, 
                                                        list(mapping.values()),
                                                        root_entity_id)
                
                # создаём run
                run_id = await uow.discovery.create_run(investigation_id=investigation_id)
                # добавляем связи
                rel_ids = await uow.relationships.insert_links(graph.links, mapping)
                # записываем откуда пришла инфа
                await uow.discovery.insert_observations(run_id=run_id, relationship_ids=rel_ids, source="retrty_crtsh")

                await uow.commit()
        
        # возвращаем полученные данные     
        return {
            "nodes": graph.nodes,
            "links": graph.links,
            "data": data,
        }
        
    except Exception as e:
        return {"error": str(e), "nodes": [], "links": []}
    




if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
