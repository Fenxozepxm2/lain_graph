import { useCallback, useRef, useState } from 'react';
import { fetchGraph } from './Api';
import { buildDemo } from './Demo';
import type { RawGraph } from './Types';

export type LoadStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; ms: number; nodes: number; at: string }
  | { kind: 'error'; message: string };

const REQUEST_TIMEOUT_MS = 120_000;

export function useGraphData() {
  const [raw, setRaw] = useState<RawGraph | null>(null);
  const [status, setStatus] = useState<LoadStatus>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async (domain: string) => {
    const d = domain.trim();
    if (!d) return;

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, REQUEST_TIMEOUT_MS);
    const t0 = performance.now();
    setStatus({ kind: 'loading' });

    try {
      const data = await fetchGraph(d, ctrl.signal);
      setRaw(data);
      setStatus({
        kind: 'ok',
        ms: performance.now() - t0,
        nodes: data.nodes.length,
        at: new Date().toLocaleTimeString('ru-RU'),
      });
    } catch (e) {
      let message: string;
      if (e instanceof DOMException && e.name === 'AbortError') {
        message = timedOut
          ? `Бэкенд не ответил за ${REQUEST_TIMEOUT_MS / 1000} с. Обычно виноват медленный crt.sh или RIPEstat.`
          : 'Запрос отменён.';
      } else if (e instanceof TypeError) {
        message = 'Нет связи с бэкендом (127.0.0.1:8000): сервер не запущен или блокирует CORS.';
      } else if (e instanceof Error) {
        message = e.message;
      } else {
        message = 'Неизвестная ошибка';
      }
      setStatus({ kind: 'error', message });
    } finally {
      window.clearTimeout(timer);
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  }, []);

  const loadDemo = useCallback(() => {
    abortRef.current?.abort();
    const data = buildDemo();
    setRaw(data);
    setStatus({ kind: 'ok', ms: 0, nodes: data.nodes.length, at: new Date().toLocaleTimeString('ru-RU') });
  }, []);

  const cancel = useCallback(() => abortRef.current?.abort(), []);

  return { raw, status, load, loadDemo, cancel };
}