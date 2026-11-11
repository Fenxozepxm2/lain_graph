import asyncio
import time
from datetime import datetime
from datetime import datetime, timezone

import dns.asyncresolver
import httpx
from rich.console import Console

from .ip_info import build_ip_graph, enrich_ips

console = Console()


domain = "github.com"


record_types = ["A", "AAAA", "CNAME", "MX", "NS", "TXT"]


def clean_txt(text: str) -> str:
    """Очищает записи от лишних кавычек."""
    return text.strip('"')


async def parse_crt_sh_subdomains(crt_data: list, target_domain: str) -> list:
    """
    Парсит сырой JSON от crt.sh и извлекает чистый список уникальных поддоменов.
    """
    target_domain = target_domain.lower().strip()
    resolver = dns.asyncresolver.Resolver(configure=False)
    resolver.nameservers = ["8.8.8.8", "8.8.4.4", "1.1.1.1", "1.0.0.1"]
    resolver.timeout = 3.0  # Таймаут на ответ от сервера
    resolver.lifetime = 5.0  # Общее время ожидания запроса
    current_date = datetime.now(timezone.utc)

    raw_active_candidates = set()
    raw_stale_candidates = set()

    
    
    try:
        # Собираем всх кандидаты из сертификатов
        for item in crt_data:
            name_value = item.get("name_value", "").lower()
            not_after_str = item.get("not_after", "")
            clean_date_str = not_after_str.replace("Z", "+00:00")


            if not name_value:
                continue

            try:
                not_after = datetime.fromisoformat(clean_date_str)
                
                if not_after.tzinfo is None:
                    not_after = not_after.replace(tzinfo=timezone.utc)
                    
                is_crt_valid = current_date < not_after
                
            except ValueError as e:
                console.print(e)
                is_crt_valid = False

            names = name_value.split("\n")
            for name in names:
                clean_name = name.replace("*.", "").strip()
                # Проверяем, что поддомен относится к domain, а не к стороннему сайту
                if clean_name == target_domain or clean_name.endswith(
                    "." + target_domain
                ):
                    if is_crt_valid:
                        raw_active_candidates.add(clean_name)
                    else:
                        raw_stale_candidates.add(clean_name)

        stale_subs = raw_stale_candidates - raw_active_candidates

        active_subs = {sub: None for sub in raw_active_candidates}

        sem = asyncio.Semaphore(50)  # одновременных DNS-запросов

        async def check(sub: str):
            async with sem:
                try:
                    answers = await resolver.resolve(sub, "A")
                    return sub, answers[0].to_text()
                except dns.resolver.NoAnswer:
                    return sub, "Живой (нет A-записи)"
                except Exception:
                    return sub, None

        results = await asyncio.gather(*(check(s) for s in raw_active_candidates))

        active_subs = {}
        for sub, ip in results:
            if ip:
                active_subs[sub] = ip
            else:
                stale_subs.add(sub)

        return {"active": active_subs, "stale": sorted(list(stale_subs))}

    except Exception as e:
        print(f"[!] Ошибка анализа активности поддоменов: {e}")
        return {"active": {}, "stale": []}


async def get_subdomains(domain: str):
    url = f"https://crt.sh/?q={domain}&output=json"

    max_retries = 10
    last_error = ""
    status_code = 503
    start_time = time.perf_counter()

    headers = {
        "User-Agent": "LAIN/1.0",
        "Accept": "application/json",
    }

    timeout = httpx.Timeout(10.0, connect=4.0)

    async with httpx.AsyncClient(
        timeout=timeout,
        follow_redirects=True,
        limits=httpx.Limits(max_connections=10, max_keepalive_connections=5),
    ) as client:
        for attempt in range(max_retries):
            try:
                response = await client.get(url=url, headers=headers)

                status_code = response.status_code

                if status_code == 200:
                    data = response.json()
                    
                    
                    http_ms = int((time.perf_counter() - start_time) * 1000)

                    subdomains = await parse_crt_sh_subdomains(data, domain)
                    total_ms = int((time.perf_counter() - start_time) * 1000)
                    console.print(
                        f"crt.sh: HTTP+JSON {http_ms} мс, резолв поддоменов {total_ms - http_ms} мс, "
                        f"записей в ответе {len(data)}"
                    )
                    return subdomains, status_code, http_ms, ""

                last_error = f"HTTP {status_code}"

                if status_code not in (429, 500, 502, 503, 504):
                    break

            except (httpx.TimeoutException, httpx.TransportError) as e:
                last_error = type(e).__name__

            except Exception as e:
                last_error = console.print(f"{type(e).__name__}: {e}")
                break

            if attempt < max_retries - 1:
                console.print(f"Поптыка №{attempt}")
                await asyncio.sleep(0.5 * (2**attempt))

    ms = int((time.perf_counter() - start_time) * 1000)

    return {"active": {}, "stale": []}, status_code, ms, last_error


async def dns_discover_graph(domain: str) -> dict:
    """
    Выполняет DNS Discovery и формирует структуру графа (Nodes и Links).
    """
    resolver = dns.asyncresolver.Resolver(configure=False)
    resolver.nameservers = ["8.8.8.8", "8.8.4.4", "1.1.1.1", "1.0.0.1"]
    resolver.timeout = 3.0  # Таймаут на ответ от сервера
    resolver.lifetime = 5.0  # Общее время ожидания запроса
    nodes = []
    links = []

    crt_sh_ok = True
    crt_sh_msg = "200"
    crt_sh_ms = 0

    ripe_ok = True
    ripe_msg = "OK"
    ripe_ms = 0

    seen_nodes = set()
    node_index: dict[str, dict] = {}

    def add_node(
        node_id: str,
        label: str,
        group: str,
        title: str = None,
        details: dict = None,
    ):
        if node_id in seen_nodes:
            return
        node_data = {"id": node_id, "label": label, "group": group}
        if title:
            node_data["title"] = title
            node_data["description"] = title
        if details:
            node_data["details"] = details
        nodes.append(node_data)
        node_index[node_id] = node_data
        seen_nodes.add(node_id)

    def update_node(node_id: str, details: dict):
        """Добавляет поля в details уже созданного узла."""
        node = node_index.get(node_id)
        if node is not None:
            node.setdefault("details", {}).update(details)

    def add_link(source: str, target: str, type_label: str):
        """Добавляет связь между узлами."""
        links.append(
            {
                "source": source,
                "target": target,
                "label": type_label,  # Описание связи (например, "A", "MX", "NS")
            }
        )

    add_node(domain, domain, group="root")

    async def fetch_A():
        """
        Сбор IP-адресов домена (A / AAAA)
        """
        for record_type in ["A", "AAAA"]:
            try:
                answers = await resolver.resolve(domain, record_type)
                for rdata in answers:
                    ip_str = rdata.to_text()

                    # Тут вызываем функцию о дополнительной инфе про ip при клике на ноду

                    add_node(ip_str, ip_str, group="ip")
                    add_link(domain, ip_str, type_label=record_type)
            except (dns.asyncresolver.NoAnswer, dns.asyncresolver.NXDOMAIN) as e:
                last_error = console.print(f"{type(e).__name__}: {e}")

    async def fetch_CNAME():
        """
        CNAME
        """
        try:
            answers = await resolver.resolve(domain, "CNAME")
            for rdata in answers:
                cname_target = rdata.to_text().strip(".")
                add_node(cname_target, cname_target, group="domain")
                add_link(domain, cname_target, type_label="CNAME")
        except (dns.asyncresolver.NoAnswer, dns.asyncresolver.NXDOMAIN) as e:
            last_error = console.print(f"{type(e).__name__}: {e}")

    async def fetch_MX():
        """
        MX
        """
        try:
            answers = await resolver.resolve(domain, "MX")
            for rdata in answers:
                mail_host = rdata.exchange.to_text().strip(".")
                add_node(
                    mail_host, f"MX: {mail_host} (prio:{rdata.preference})", group="mx"
                )
                add_link(domain, mail_host, type_label="MX")

                try:
                    mx_ips = await resolver.resolve(mail_host, "A")
                    for ip in mx_ips:
                        ip_str = ip.to_text()
                        add_node(ip_str, ip_str, group="ip")
                        add_link(mail_host, ip_str, type_label="A")
                except (dns.asyncresolver.NoAnswer, dns.asyncresolver.NXDOMAIN) as e:
                    console.print(f"Запрос не удался (нет записи или домена): {e}")
        except Exception:
            console.print_exception()

    async def fetch_NS():
        """
        NS
        """
        try:
            answers = await resolver.resolve(domain, "NS")
            for rdata in answers:
                ns_host = rdata.to_text().strip(".")
                add_node(ns_host, f"NS: {ns_host}", group="ns")
                add_link(domain, ns_host, type_label="NS")

                try:
                    ns_ips = await resolver.resolve(rdata.to_text(), "A")
                    for ip in ns_ips:
                        ip_str = ip.to_text()
                        add_node(ip_str, ip_str, group="ip")
                        add_link(ns_host, ip_str, type_label="A")
                except (dns.asyncresolver.NoAnswer, dns.asyncresolver.NXDOMAIN) as e:
                    console.print(f"Запрос не удался (нет записи или домена): {e}")
        except Exception:
            console.print_exception()

    async def fetch_TXT():
        """
        TXT (Текстовые записи / настройки безопасности)
        """
        try:
            answer = await resolver.resolve(domain, "TXT")
            for rdata in answer:
                full_txt_line = "".join([b.decode("utf-8") for b in rdata.strings])

                if "v=spf1" in full_txt_line:
                    spf_node_id = f"SPF_{domain}"

                    add_node(
                        node_id=spf_node_id,
                        label="Политика SPF",
                        group="security",
                        title=full_txt_line,
                    )
                    add_link(domain, spf_node_id, type_label="TXT")

                    tokens = full_txt_line.split()

                    for token in tokens:
                        if token.startswith("v=spf1") or token.endswith("all"):
                            continue

                        # 1. Если это доверенная подсеть (ip4 / ip6)
                        if token.startswith("ip4:") or token.startswith("ip6:"):
                            ip_subnet = token.split(":", 1)[1]
                            add_node(
                                node_id=f"spf_sub:{ip_subnet}",
                                label=ip_subnet,
                                group="ip",
                                title=f"Разрешенная подсеть отправки для {domain}",
                            )
                            add_link(
                                spf_node_id,
                                f"spf_sub:{ip_subnet}",
                                type_label="allow_net",
                            )

                        elif token.startswith("include:"):
                            included_domain = token.split(":", 1)[1]
                            add_node(
                                node_id=f"spf_inc:{included_domain}",
                                label=included_domain,
                                group="domain",
                                title=f"Доверенный почтовый провайдер: {included_domain}",
                            )
                            add_link(
                                spf_node_id,
                                f"spf_inc:{included_domain}",
                                type_label="include",
                            )

                elif "=" in full_txt_line:
                    service_key = full_txt_line.split("=", 1)[0]
                    add_node(
                        node_id=f"{service_key}_{domain}",
                        label=service_key,
                        group="service",
                        title=full_txt_line,
                    )
                    add_link(
                        domain, f"{service_key}_{domain}", type_label="Verification"
                    )
        except (dns.asyncresolver.NoAnswer, dns.asyncresolver.NXDOMAIN) as e:
            last_error = console.print(f"{type(e).__name__}: {e}")

    async def make_subdomains_graph():
        nonlocal crt_sh_ok, crt_sh_msg, crt_sh_ms

        try:
            subdomains_data, crt_status, request_ms, crt_err = await get_subdomains(
                domain
            )

            crt_sh_ok = crt_status == 200
            crt_sh_msg = "OK" if crt_sh_ok else (crt_err or f"HTTP {crt_status}")
            crt_sh_ms = request_ms

            active_subs = subdomains_data.get("active", {})
            stale_subs = subdomains_data.get("stale", [])

            osint_root_id = f"osint_subdomains_root:{domain}"
            add_node(osint_root_id, "Доменная структура (crt.sh)", group="mx")
            add_link(domain, osint_root_id, type_label="OSINT")

            if active_subs:
                active_folder_id = f"folder_active_subs:{domain}"
                add_node(
                    active_folder_id,
                    f"Активные поддомены ({len(active_subs)})",
                    group="subdomain",
                )
                add_link(osint_root_id, active_folder_id, type_label="sub")

                for sub, ips in active_subs.items():
                    if sub == domain:
                        continue
                    add_node(
                        sub,
                        sub,
                        group="domain",
                        title=f"Активный поддомен. Разрешенные IP: {ips}",
                    )
                    add_link(active_folder_id, sub, type_label="Sub")

            if stale_subs:
                stale_folder_id = f"folder_stale_subs:{domain}"
                add_node(
                    stale_folder_id,
                    f"Заброшенные активы ({len(stale_subs)})",
                    group="security",
                    title="Внимание! Обнаружены поддомены с истекшими SSL-сертификатами или отсутствием ответов от DNS-серверов.",
                )
                add_link(osint_root_id, stale_folder_id, type_label="TXT")

                for sub in stale_subs:
                    if sub == domain:
                        continue
                    add_node(
                        sub,
                        sub,
                        group="stale",
                        title="Потенциально заброшенный поддомен периметра. Рекомендуется аудит DNS-зон.",
                    )
                    add_link(stale_folder_id, sub, type_label="Stale")

        except Exception as e:
            crt_sh_ok = False
            crt_sh_msg = f"{type(e).__name__}: {e}"
            console.print_exception()

        return {
            "nodes": nodes,
            "links": links,
            "meta": {
                "sources": {
                    "dns": {"ok": True},
                    "crt.sh": {"ok": crt_sh_ok, "message": crt_sh_msg, "ms": crt_sh_ms},
                }
            },
        }

    async def enrich_with_ripe():
        """Обогащение всех IP данными RIPEstat: префикс, ASN, апстримы, геолокация, контакты."""
        nonlocal ripe_ok, ripe_msg, ripe_ms

        ips = [
            n["id"]
            for n in nodes
            if n["group"] == "ip" and not n["id"].startswith("spf_sub:")
        ]
        if not ips:
            return

        try:
            data = await asyncio.wait_for(enrich_ips(ips), timeout=30)
            build_ip_graph(data, add_node, add_link, update_node)
            ripe_ms = data["ms"]
            if data["errors"]:
                ripe_ok = False
                ripe_msg = (
                    f"{len(data['errors'])} из {data['calls']} запросов не удались"
                )
                console.print(f"[yellow]RIPEstat: {data['errors'][:5]}[/yellow]")
        except TimeoutError:
            ripe_ok = False
            ripe_msg = "таймаут 30 с"
        except Exception as e:
            ripe_ok = False
            ripe_msg = f"{type(e).__name__}: {e}"
            console.print_exception()

    async def dns_then_ripe():
        # IP-адреса нужны для RIPEstat, поэтому сначала DNS, потом обогащение
        parts = await asyncio.gather(
            fetch_A(),
            fetch_CNAME(),
            fetch_MX(),
            fetch_NS(),
            fetch_TXT(),
            return_exceptions=True,
        )
        for part in parts:
            if isinstance(part, Exception):
                console.print(f"[red]Ошибка DNS Discovery: {part}[/red]")
        await enrich_with_ripe()

    # crt.sh и цепочка «DNS -> RIPEstat» идут параллельно
    results = await asyncio.gather(
        dns_then_ripe(), make_subdomains_graph(), return_exceptions=True
    )

    for result in results:
        if isinstance(result, Exception):
            console.print(f"[red]Ошибка DNS Discovery: {result}[/red]")

    return {
        "nodes": nodes,
        "links": links,
        "meta": {
            "sources": {
                "dns": {"ok": True},
                "crt.sh": {"ok": crt_sh_ok, "message": crt_sh_msg, "ms": crt_sh_ms},
                "ripestat": {"ok": ripe_ok, "message": ripe_msg, "ms": ripe_ms},
            }
        },
    }
