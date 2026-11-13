import type { RawGraph } from './Types';

export const API_URL = 'http://127.0.0.1:8000/api/dns-graph';

export async function fetchGraph(domain: string, signal: AbortSignal): Promise<RawGraph> {
  const response = await fetch(`${API_URL}?domain=${encodeURIComponent(domain)}`, { signal });

  if (!response.ok) {
    let detail = '';
    try {
      const j = (await response.json()) as { detail?: unknown };
      if (typeof j.detail === 'string') detail = j.detail;
    } catch {
      /* тело ответа не JSON */
    }
    throw new Error(`Бэкенд ответил HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }

  const data = (await response.json()) as Partial<RawGraph>;
  if (!Array.isArray(data.nodes) || !Array.isArray(data.links)) {
    throw new Error('В ответе нет nodes или links');
  }
  return { nodes: data.nodes, links: data.links, meta: data.meta };
}