import asyncio
from typing import Annotated

import typer
import httpx
from rich.console import Console

app = typer.Typer(
    name="lain",
    help="L.A.I.N.",
    no_args_is_help=True,
)

console = Console()


@app.callback()
def main():
    """Основной интерфейс утилиты LAIN"""
    pass



@app.command()
def test(ip: Annotated[str, typer.Argument(...)] = ""):
    from services.ip_info import fetch_ip_base_info

    asyncio.run(fetch_ip_base_info(ip))



@app.command()
def dns(domain: Annotated[str, typer.Argument(..., help="target")]):
    from services.dns_discovery import dns_discover_graph

    debug = False

    # if debug:
    #     graph = asyncio.run(test(domain))
    # else:
    try:
        graph = asyncio.run(dns_discover_graph(domain))

        console.print(graph)
    except Exception as e:
        console.print(e)


if __name__ == "__main__":

    app()
