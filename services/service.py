"""Сценарий DNS discovery: запускает сборщики и возвращает прежний graph response."""

from __future__ import annotations

import asyncio
import ipaddress
from typing import Any

from rich.console import Console

from .crtsh import discover_subdomains
from .dns_records import discover_dns
from .graph import build_dns_graph
from .mail import discover_mail


from repository.uow import UnitOfWork

console = Console()

def _collect_ips(*payloads: dict[str, Any]) -> list[str]:
    """Собирает только одиночные IP-адреса."""
    ips: set[str] = set()

    def add(value: str) -> None:
        try:
            ips.add(str(ipaddress.ip_address(value)))
        except ValueError:
            return

    for payload in payloads:
        for record_type in ("A", "AAAA"):
            for value in payload.get("records", {}).get(record_type, []):
                add(value)

        for key in ("nameservers", "mx"):
            for item in payload.get(key, []):
                for value in item.get("ips", []):
                    add(value)

        for item in payload.get("resolved", []):
            for value in item.get("ips", []):
                add(value)

    return sorted(ips)


async def _enrich_with_ripe(graph, ips: list[str]) -> dict[str, Any]:
    """Адаптер к существующему ip_info.py; графовая логика остаётся здесь."""
    if not ips:
        return {"ok": True, "message": "Нет IP для обогащения", "ms": 0}

    try:

        from .ip_info import build_ip_graph, enrich_ips

        data = await asyncio.wait_for(enrich_ips(ips), timeout=30)
        build_ip_graph(data, graph.add_node, graph.add_link, graph.update_node)

        errors = data.get("errors") or []
        return {
            "ok": not bool(errors),
            "message": f"{len(errors)} из {data.get('calls', 0)} запросов не удались" if errors else None,
            "ms": data.get("ms", 0),
        }
    except TimeoutError:
        return {"ok": False, "message": "таймаут 30 с", "ms": 0}
    except Exception as exc:
        return {"ok": False, "message": f"{type(exc).__name__}: {exc}", "ms": 0}


async def investigate_domain(domain: str) -> dict[str, Any]:
    domain = domain.strip().lower().rstrip(".")
    if not domain:
        raise ValueError("domain не должен быть пустым")

    # Независимые сборщики выполняются параллельно
    # тут мы получаем полную информацию по расследованию
    results = await asyncio.gather(
        discover_dns(domain),
        discover_mail(domain),
        discover_subdomains(domain),
        return_exceptions=True,
    )

    
    # здесь распарсиваем результаты
    dns_data, mail_data, subdomain_data = results
    errors: dict[str, str] = {}

    
    # проверяем на ошибки
    if isinstance(dns_data, Exception):
        errors["dns"] = f"{type(dns_data).__name__}: {dns_data}"
        dns_data = {"domain": domain, "records": {}, "nameservers": [], "errors": errors}

    if isinstance(mail_data, Exception):
        errors["mail"] = f"{type(mail_data).__name__}: {mail_data}"
        mail_data = {"mx": [], "spf": [], "txt": []}

    if isinstance(subdomain_data, Exception):
        errors["crt.sh"] = f"{type(subdomain_data).__name__}: {subdomain_data}"
        subdomain_data = {
            "resolved": [], "unresolved": [],
            "source": {"ok": False, "message": errors["crt.sh"], "ms": 0},
        }

    
    # строим базовый граф 
    graph = build_dns_graph(domain, dns_data, mail_data, subdomain_data)
    
    # 'w' — режим перезаписи (если файла нет, он создастся; если есть — очистится)
    # with open('example.txt', 'w', encoding='utf-8') as file:
    #     file.write(f"{graph.nodes}\n")
    #     file.write(f"{graph.links}")

    
    # дополняем граф инфой из ripestat
    ips = _collect_ips(dns_data, mail_data, subdomain_data)
    ripe_status = await _enrich_with_ripe(graph, ips)

    
    # async with UnitOfWork() as uow:
    #     nodes = await uow.entity.insert_nodes(graph.nodes)
    #     console.print(nodes)
    #     links = await uow.relationships.insert_links(graph.links)
    #     console.print(links)


    return {
        "nodes": graph.nodes,
        "links": graph.links,
        "meta": {
            "sources": {
                "dns": {
                    "ok": not bool(dns_data.get("errors")),
                    "message": "; ".join(dns_data.get("errors", {}).values()) or None,
                },
                "mail": {"ok": "mail" not in errors, "message": errors.get("mail")},
                "crt.sh": subdomain_data.get("source", {
                    "ok": "crt.sh" not in errors,
                    "message": errors.get("crt.sh"),
                    "ms": 0,
                }),
                "ripestat": ripe_status,
            },
            "counts": {
                "entities": len(graph.nodes),
                "relationships": len(graph.links),
                "ips": len(ips),
            },
        },
    }


# Совместимость со старым названием функции.
async def dns_discover_graph(domain: str) -> dict[str, Any]:
    result = await investigate_domain(domain)
    console.print(result)
    return result


# Отдельный публичный сборщик DNS, если понадобится без графа.
__all__ = ["discover_dns", "dns_discover_graph", "investigate_domain"]
