"""Преобразование нормализованных результатов в прежний формат nodes/links."""

from __future__ import annotations

from typing import Any


class GraphBuilder:
    def __init__(self) -> None:
        self.nodes: list[dict[str, Any]] = []
        self.links: list[dict[str, str]] = []
        self._node_index: dict[str, dict[str, Any]] = {}
        self._link_keys: set[tuple[str, str, str]] = set()

    
    
    
    def add_node(
        self,
        node_id: str,
        label: str,
        group: str,
        title: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        if node_id in self._node_index:
            node = self._node_index[node_id]
            if title:
                node.setdefault("title", title)
                node.setdefault("description", title)
            if details:
                node.setdefault("details", {}).update(details)
            return

        node = {"id": node_id, "label": label, "group": group}
        if title:
            node["title"] = title
            node["description"] = title
        if details:
            node["details"] = details.copy()

        self.nodes.append(node)
        self._node_index[node_id] = node

    def update_node(self, node_id: str, details: dict[str, Any]) -> None:
        node = self._node_index.get(node_id)
        if node is not None:
            node.setdefault("details", {}).update(details)

    def add_link(self, source: str, target: str, label: str) -> None:
        key = (source, target, label)
        if key in self._link_keys:
            return
        self._link_keys.add(key)
        self.links.append({"source": source, "target": target, "label": label})

    def build(self) -> dict[str, Any]:
        return {"nodes": self.nodes, "links": self.links}


def build_dns_graph(domain: str, dns_data: dict, mail_data: dict, subdomain_data: dict) -> GraphBuilder:
    graph = GraphBuilder()
    graph.add_node(domain, domain, "root")

    records = dns_data.get("records", {})

    # A / AAAA корневого домена.
    for record_type in ("A", "AAAA"):
        for ip in records.get(record_type, []):
            graph.add_node(ip, ip, "ip")
            graph.add_link(domain, ip, record_type)

    # CNAME.
    for target in records.get("CNAME", []):
        graph.add_node(target, target, "domain")
        graph.add_link(domain, target, "CNAME")

    # NS и их IP.
    for ns in dns_data.get("nameservers", []):
        host = ns["host"]
        graph.add_node(host, f"NS: {host}", "ns")
        graph.add_link(domain, host, "NS")
        for ip in ns.get("ips", []):
            graph.add_node(ip, ip, "ip")
            graph.add_link(host, ip, "A/AAAA")

    # MX и их IP.
    for mx in mail_data.get("mx", []):
        host = mx["host"]
        graph.add_node(
            host,
            f"MX: {host} (prio:{mx.get('preference')})",
            "mx",
            details={"preference": mx.get("preference")},
        )
        graph.add_link(domain, host, "MX")
        for ip in mx.get("ips", []):
            graph.add_node(ip, ip, "ip")
            graph.add_link(host, ip, "A/AAAA")

    # SPF: отдельные сущности CIDR и include-домены.
    for index, spf in enumerate(mail_data.get("spf", [])):
        spf_id = f"SPF_{domain}_{index}"
        graph.add_node(spf_id, "Политика SPF", "security", title=spf["raw"])
        graph.add_link(domain, spf_id, "SPF")

        for mechanism in spf.get("mechanisms", []):
            kind = mechanism["type"]
            value = mechanism.get("value")
            if not value:
                continue

            if kind in ("ip4", "ip6"):
                node_id = f"spf_net:{value}"
                graph.add_node(
                    node_id, value, "ip",
                    title=f"SPF разрешает отправку с сети {value}",
                    details={"entity_type": "network", "qualifier": mechanism.get("qualifier")},
                )
                graph.add_link(spf_id, node_id, kind)
            elif kind in ("include", "redirect", "exists"):
                node_id = f"spf_domain:{value}"
                graph.add_node(
                    node_id, value, "domain",
                    title=f"SPF {kind}: {value}",
                    details={"spf_mechanism": kind},
                )
                graph.add_link(spf_id, node_id, kind)

    # Поддомены из crt.sh: сертификат и DNS-статус не смешиваем.
    resolved = subdomain_data.get("resolved", [])
    unresolved = subdomain_data.get("unresolved", [])
    all_subs = resolved + unresolved

    if all_subs:
        root_id = f"ct_root:{domain}"
        graph.add_node(root_id, "Доменная структура (crt.sh)", "subdomain", title="Поддомены из сертификатов")
        graph.add_link(domain, root_id, "OSINT")

    if resolved:
        folder_id = f"folder_resolved:{domain}"
        graph.add_node(folder_id, f"Активные поддомены ({len(resolved)})", "subdomain")
        graph.add_link(f"ct_root:{domain}", folder_id, "sub")

        for record in resolved:
            name = record["domain"]
            if name == domain:
                continue
            ips_str = ", ".join(record.get("ips", []))
            # 1. Группа строго 'subdomain' (не 'domain'!)
            # 2. IP пишем в title, а не отдельными нодами со связями
            graph.add_node(
                name,
                name,
                "subdomain",
                title=f"Активный поддомен. IP: {ips_str}" if ips_str else "Активный поддомен",
                details={
                    "dns_status": "resolved",
                    "ips": record.get("ips", []),
                    "certificate_status": record.get("certificate_status"),
                },
            )
            graph.add_link(folder_id, name, "Sub")

    if unresolved:
        folder_stale = f"folder_unresolved:{domain}"
        # Для заброшенных в Demo.ts используется группа 'stale'
        graph.add_node(folder_stale, f"Заброшенные активы ({len(unresolved)})", "stale")
        graph.add_link(f"ct_root:{domain}", folder_stale, "Stale")

        for record in unresolved:
            name = record["domain"]
            if name == domain:
                continue
            graph.add_node(
                name,
                name,
                "stale",
                title="Потенциально заброшенный поддомен. Рекомендуется аудит DNS-зон.",
                details={
                    "dns_status": "unresolved",
                    "certificate_status": record.get("certificate_status"),
                },
            )
            graph.add_link(folder_stale, name, "Stale")


    for record in resolved:
        name = record["domain"]
        if name == domain:
            continue
        graph.add_node(
            name, name, "domain",
            title=f"DNS: resolved; certificate: {record['certificate_status']}",
            details={"dns_status": "resolved", "certificate_status": record["certificate_status"]},
        )
        graph.add_link(f"folder_resolved:{domain}", name, "Subdomain")
        for ip in record.get("ips", []):
            graph.add_node(ip, ip, "ip")
            graph.add_link(name, ip, "A/AAAA")

    for record in unresolved:
        name = record["domain"]
        if name == domain:
            continue
        graph.add_node(
            name, name, "stale",
            title=f"DNS: unresolved; certificate: {record['certificate_status']}",
            details={"dns_status": "unresolved", "certificate_status": record["certificate_status"]},
        )
        graph.add_link(f"folder_unresolved:{domain}", name, "Subdomain")

    return graph


