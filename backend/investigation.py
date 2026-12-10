
from fastapi import APIRouter, status
from fastapi.responses import JSONResponse
from rich.console import Console

from services.repository.uow import UnitOfWork

router = APIRouter(tags=["INVESTIGATION"])
console = Console()


@router.get("/investigation/{investigation_id}")
async def get_investigation(investigation_id: int):
    if not investigation_id:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content="No Investigation id"
        )
    
    
    try:
        
        async with UnitOfWork() as ouw:
            
            result_graph = await ouw.investigation.get_investigation_graph(investigation_id)
        
        return {
            "nodes": result_graph["nodes"],
            "links": result_graph["links"],
            
            "source": "DataBase"
        }
        
    except Exception as e:
        console.print(str(e))
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR
        )
