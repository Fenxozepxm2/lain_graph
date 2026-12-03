import type { RawGraph } from './types';

/**
 * ───────────────────────── РАССЛЕДОВАНИЯ ─────────────────────────
 * Здесь два места, которые нужно подключить к бэку. Всё остальное (вкладка, список,
 * клики, загрузка графа в холст) уже работает и ничего менять не требует.
 *
 * Таблицы в БД: investigations (id, root_entity_id, status, created_at, updated_at),
 * root_entity_id указывает на entity с value = домен.
 */

export interface InvestigationItem {
  id: number;
  domain: string;
  status: string;
  createdAt: string;
  updatedAt?: string;
  entities?: number;
}

/* ------------------------------------------------------------------ */
/* 1. TODO: список расследований.                                      */
/*    Например: GET /api/investigations  ->  InvestigationItem[]       */
/*    Сейчас возвращаются тестовые данные, чтобы было видно, как        */
/*    выглядит вкладка. Замените тело функции на запрос к бэку.         */
/* ------------------------------------------------------------------ */
export async function fetchInvestigations(): Promise<InvestigationItem[]> {
  return [
    { id: 3, domain: 'github.com', status: 'done', createdAt: '2026-11-06T10:12:00', updatedAt: '2026-11-07T08:35:00', entities: 412 },
    { id: 2, domain: 'example.org', status: 'running', createdAt: '2026-11-05T17:40:00', entities: 58 },
    { id: 1, domain: 'vk.ru', status: 'partial', createdAt: '2026-11-02T09:05:00', updatedAt: '2026-11-02T09:07:00', entities: 134 },
  ];
}

/* ------------------------------------------------------------------ */
/* 2. TODO: загрузка графа расследования.                              */
/*    Например: GET /api/investigations/{id}/graph -> тот же формат,    */
/*    что у /api/dns-graph ({ nodes, links, meta }).                    */
/*    Пока это заглушка: возвращает null, и интерфейс показывает        */
/*    уведомление «не реализовано». Как только вернёте RawGraph,        */
/*    граф сам загрузится в холст.                                      */
/* ------------------------------------------------------------------ */
export async function fetchInvestigationGraph(_id: number): Promise<RawGraph | null> {
  return null;
}