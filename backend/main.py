import sys
from pathlib import Path

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware

root_path = Path(__file__).resolve().parent.parent
if str(root_path) not in sys.path:
    sys.path.append(str(root_path))

from services.dns_discovery import dns_discover_graph

app = FastAPI(title="DNS Graph API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/dns-graph")
async def get_graph(domain: str = Query(..., description="Домен для сканирования")):
    try:
        data = await dns_discover_graph(domain)
        return data
    except Exception as e:
        return {"error": str(e), "nodes": [], "links": []}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
