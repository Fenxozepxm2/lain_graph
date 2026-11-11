import asyncio
import requests
from bs4 import BeautifulSoup
import httpx
from httpx import AsyncClient
from asyncio import Semaphore

from rich.console import Console

console = Console()

sem = Semaphore(50)


async def get_domains_from_ip(ip_address, session: AsyncClient) -> list:
    url = f"https://rapiddns.io/s/{ip_address}#result"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    }
    
    try:
        response = await session.get(url, headers=headers, timeout=10)
        if response.status_code != 200:
            return {"err": response.status_code}
        
        soup = BeautifulSoup(response.text, 'html.parser')
        
        domains = set()
        table = soup.find('table', id='table')
        
        if not table:
            return {"err": "Домены не найдены или IP пуст"}
            
        for row in table.find_all('tr')[1:]: 
            cols = row.find_all('td')
            if len(cols) > 0:
                domain = cols[0].text.strip()
                domains.add(domain)
                
        return sorted(list(domains))
        
    except Exception as e:
        return {"err": e}


async def check_domain(domain: str, session: AsyncClient) -> dict:
    url = f"https://{domain}"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    }

    async with sem:
        try:
            response = await session.get(url=url, headers=headers, timeout=5)
            
            # Если это редирект
            if response.status_code in [301, 302, 303, 307, 308]:
                final_target = response.headers.get('Location', '')
                return {
                    "domain": domain,
                    "status": "redirect",
                    "code": response.status_code,
                    "redirect_to": final_target
                }           
            
            # Если домен успешно работает сам по себе
            elif response.status_code == 200:
                return {
                    "domain": domain,
                    "status": "active",
                    "code": 200
                }
                
            else:
                return {"domain": domain, "status": "inactive", "code": response.status_code}
                
        except httpx.ConnectTimeout:
            return {"domain": domain, "status": "timeout", "code": "Timeout"}
        except httpx.ConnectError:
            return {"domain": domain, "status": "dead/no-dns", "code": "ConnectError"}
        except httpx.HTTPError as e:
            return {"domain": domain, "status": "http_error", "code": str(type(e).__name__)}
        except Exception as e:
            return {"domain": domain, "status": "unknown_error", "code": str(type(e).__name__)}
        




async def arkestor(ip_address: str) -> list:

    async with httpx.AsyncClient(follow_redirects=False) as session:


        domains = await asyncio.wait_for(get_domains_from_ip(ip_address, session), timeout=30.0)
        if not domains:
            console.print("[red]Список доменов пуст или произошла ошибка при парсинге.[/red]")
            return


        results = await asyncio.gather(*(check_domain(dom, session) for dom in domains), return_exceptions=True)

        
        return results


# print(f"Найдено доменов: {len(result)}")
# for d in result:
#     print(d)
