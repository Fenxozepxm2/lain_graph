import type { Bounds, LayoutMode, Model, Point, Ring } from './Types';
import { layoutOnion } from './Layoutonion';
import { layoutTree } from './Layouttree';
import type { Metrics } from './Metrics';
import { nodeMetrics } from './Metrics';
import { visibleKids } from './Models';

export interface LayoutResult {
  visible: Set<string>;
  kids: Map<string, string[]>;
  pos: Map<string, Point>;
  rings: Ring[];
  metrics: Map<string, Metrics>;
  bounds: Bounds;
  /** Порядок, в котором узлам выдаются подписи: сначала самые важные */
  labelOrder: string[];
}

/**
 * Считает раскладку для видимой части графа.
 * `metricsCache` хранит размеры узлов между вызовами, чтобы анимация ухода узлов не теряла их.
 */
export function computeLayout(
  model: Model,
  expanded: Set<string>,
  mode: LayoutMode,
  metricsCache: Map<string, Metrics>
): LayoutResult {
  const { visible, kids } = visibleKids(model, expanded);
  const rootSet = new Set(model.roots);

  const metrics = new Map<string, Metrics>();
  visible.forEach((id) => {
    const n = model.nodes.get(id);
    if (!n) return;
    const m = nodeMetrics(n, rootSet.has(id));
    metrics.set(id, m);
    metricsCache.set(id, m);
  });

  let pos: Map<string, Point>;
  let rings: Ring[] = [];
  if (mode === 'onion') {
    const res = layoutOnion(model, kids, metrics);
    pos = res.pos;
    rings = res.rings;
  } else {
    pos = layoutTree(model, kids, metrics);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  pos.forEach((p, id) => {
    const m = metrics.get(id);
    const hw = (m ? m.w : 20) / 2;
    const hh = (m ? m.h : 20) / 2;
    minX = Math.min(minX, p.x - hw);
    maxX = Math.max(maxX, p.x + hw);
    minY = Math.min(minY, p.y - hh);
    maxY = Math.max(maxY, p.y + hh);
  });
  for (const r of rings) {
    minX = Math.min(minX, r.cx - r.r);
    maxX = Math.max(maxX, r.cx + r.r);
    minY = Math.min(minY, r.cy - r.r);
    maxY = Math.max(maxY, r.cy + r.r);
  }
  if (!Number.isFinite(minX)) {
    minX = -100;
    maxX = 100;
    minY = -100;
    maxY = 100;
  }

  const labelOrder = [...visible]
    .filter((id) => {
      const m = metrics.get(id);
      return m !== undefined && !m.pill;
    })
    .sort((a, b) => {
      const da = model.adj.get(a)?.length ?? 0;
      const db = model.adj.get(b)?.length ?? 0;
      if (da !== db) return db - da;
      return (model.nodes.get(a)?.depth ?? 0) - (model.nodes.get(b)?.depth ?? 0);
    });

  return { visible, kids, pos, rings, metrics, bounds: { minX, minY, maxX, maxY }, labelOrder };
}