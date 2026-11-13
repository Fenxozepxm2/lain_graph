/* ───────────── То, что приходит с бэка ───────────── */

export interface RawNode {
  id: string;
  label: string;
  group: string;
  title?: string;
  description?: string;
  /** Любые пары «название → значение», показываются в панели справа */
  details?: Record<string, string>;
}

export interface RawLink {
  source: string;
  target: string;
  label: string;
}

export interface SourceStatus {
  ok: boolean;
  message?: string;
  ms?: number;
}

export interface RawGraph {
  nodes: RawNode[];
  links: RawLink[];
  meta?: { sources?: Record<string, SourceStatus> };
}

/* ───────────── Модель графа ───────────── */

export type LayoutMode = 'tree' | 'onion';

/** Узел модели: либо настоящий узел с бэка, либо виртуальная «группа» */
export interface MNode {
  id: string;
  label: string;
  group: string;
  kind: 'node' | 'group';
  raw?: RawNode;
  parent: string | null;
  children: string[];
  depth: number;
  /** id корня, к чьему «стволу» или «луку» относится узел */
  cluster: string;
  /** Для группы: сколько в ней узлов */
  count: number;
}

export interface Edge {
  from: string;
  to: string;
  label: string;
}

export interface Model {
  nodes: Map<string, MNode>;
  /** Первый корень основной, остальные это связанные домены со своей структурой */
  roots: string[];
  primary: string;
  /** Рёбра иерархии (в том числе через узлы-группы) */
  structure: Edge[];
  /** Настоящие связи, не вошедшие в иерархию */
  cross: Edge[];
  /** Связи, ведущие к корню связанного домена */
  bridges: Edge[];
  /** Все настоящие связи без дублей */
  links: Edge[];
  /** Настоящие связи, касающиеся узла */
  adj: Map<string, Edge[]>;
  /** Настоящие узлы по группам */
  byGroup: Map<string, string[]>;
}

export interface Point {
  x: number;
  y: number;
}

export interface Ring {
  cx: number;
  cy: number;
  r: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}