import type { Cloud, Model, Point } from '../types';
import type { Metrics } from './metrics';

const GAP = 28; // зазор между соседними облаками: они не смешиваются
const LEAF_PAD = 7; // запас вокруг точки
const LEAF_GAP = 2; // зазор между точками внутри облака
const CLUSTER_GAP = 200; // зазор между облаками связанных доменов
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

interface Item {
  id: string;
  /** Радиус, который занимает узел вместе со всем своим облаком */
  R: number;
  /** Узел сам является облаком (у него есть раскрытые дети) */
  branch: boolean;
}

interface Built {
  R: number;
  /** Позиции всех потомков относительно центра узла */
  rel: Map<string, Point>;
}

/** Облако из одинаковых точек: подсолнух. Выглядит как естественный клубок, а не как сетка. */
function sunflower(items: Item[], hub: Metrics): Map<string, Point> {
  const out = new Map<string, Point>();
  const Ri = items[0].R;
  const s = Ri * 1.08;
  const rho0 = (hub.pill ? hub.h / 2 : hub.r) + Ri;
  const halfW = hub.w / 2 + Ri;
  const halfH = hub.h / 2 + Ri;

  let placed = 0;
  for (let k = 0; placed < items.length && k < items.length * 6 + 50; k++) {
    const rho = Math.sqrt(rho0 * rho0 + s * s * k);
    const a = k * GOLDEN;
    const x = Math.cos(a) * rho;
    const y = Math.sin(a) * rho;
    // широкая «пилюля» в центре не должна перекрываться точками
    if (hub.pill && Math.abs(x) < halfW && Math.abs(y) < halfH) continue;
    out.set(items[placed].id, { x, y });
    placed++;
  }
  return out;
}

/** Облака разного размера: жадная упаковка по спирали, сначала самые крупные */
function packGreedy(items: Item[], hub: Metrics): Map<string, Point> {
  const out = new Map<string, Point>();
  const sorted = [...items].sort((a, b) => b.R - a.R);
  const maxR = sorted[0].R;
  const cs = 2 * maxR + 2 * GAP;

  const placed: { x: number; y: number; r: number; branch: boolean }[] = [];
  const grid = new Map<string, number[]>();
  const key = (ix: number, iy: number) => `${ix},${iy}`;

  const free = (x: number, y: number, it: Item): boolean => {
    const pad = it.branch ? GAP / 2 : LEAF_GAP;
    if (hub.pill) {
      if (Math.abs(x) < hub.w / 2 + it.R + pad && Math.abs(y) < hub.h / 2 + it.R + pad) return false;
    } else if (Math.hypot(x, y) < hub.r + it.R + pad) {
      return false;
    }
    const ix = Math.floor(x / cs);
    const iy = Math.floor(y / cs);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = grid.get(key(ix + dx, iy + dy));
        if (!list) continue;
        for (const idx of list) {
          const p = placed[idx];
          const gap = it.branch || p.branch ? GAP : LEAF_GAP;
          if (Math.hypot(x - p.x, y - p.y) < it.R + p.r + gap) return false;
        }
      }
    }
    return true;
  };

  for (const it of sorted) {
    const step = Math.max(it.R * 0.8, 6);
    const start = (hub.pill ? hub.h / 2 : hub.r) + it.R * 0.5;
    let spot: Point | null = null;
    for (let k = 0; k < 40000; k++) {
      const rho = start + step * Math.sqrt(k);
      const a = k * GOLDEN;
      const x = Math.cos(a) * rho;
      const y = Math.sin(a) * rho;
      if (free(x, y, it)) {
        spot = { x, y };
        break;
      }
    }
    if (!spot) spot = { x: start + it.R * 2, y: 0 };

    const idx = placed.length;
    placed.push({ x: spot.x, y: spot.y, r: it.R, branch: it.branch });
    const kk = key(Math.floor(spot.x / cs), Math.floor(spot.y / cs));
    const list = grid.get(kk);
    if (list) list.push(idx);
    else grid.set(kk, [idx]);
    out.set(it.id, spot);
  }
  return out;
}

/**
 * «Облака»: у каждого узла с раскрытыми детьми дети собираются в облако вокруг него.
 * Облако получает радиус по числу и размеру потомков, поэтому соседние облака (группы,
 * ветки) никогда не пересекаются. Основной домен окружён облаками своих групп.
 * Связанные домены получают свои облака правее.
 */
export function layoutCloud(
  model: Model,
  kids: Map<string, string[]>,
  metrics: Map<string, Metrics>
): { pos: Map<string, Point>; clouds: Cloud[] } {
  const built = new Map<string, Built>();

  const build = (id: string): Built => {
    const cached = built.get(id);
    if (cached) return cached;

    const hub = metrics.get(id)!;
    const list = kids.get(id) ?? [];
    const subs = new Map<string, Built>();
    const items: Item[] = list.map((c) => {
      const mc = metrics.get(c)!;
      if ((kids.get(c)?.length ?? 0) > 0) {
        const b = build(c);
        subs.set(c, b);
        return { id: c, R: b.R, branch: true };
      }
      return { id: c, R: mc.pill ? mc.w / 2 + 4 : mc.r + LEAF_PAD, branch: false };
    });

    const rel = new Map<string, Point>();
    let R = hub.pill ? hub.w / 2 + 10 : hub.r + 10;

    if (items.length > 0) {
      const equal = items.every((i) => !i.branch && Math.abs(i.R - items[0].R) < 0.5);
      const spots = equal ? sunflower(items, hub) : packGreedy(items, hub);
      for (const it of items) {
        const p = spots.get(it.id)!;
        rel.set(it.id, p);
        const sub = subs.get(it.id);
        if (sub) sub.rel.forEach((q, d) => rel.set(d, { x: p.x + q.x, y: p.y + q.y }));
        R = Math.max(R, Math.hypot(p.x, p.y) + it.R + GAP / 2);
      }
    }

    const b: Built = { R, rel };
    built.set(id, b);
    return b;
  };

  const pos = new Map<string, Point>();
  const clouds: Cloud[] = [];
  let right = 0;
  let first = true;

  for (const root of model.roots) {
    const b = build(root);
    const cx = first ? 0 : right + CLUSTER_GAP + b.R;
    pos.set(root, { x: cx, y: 0 });
    b.rel.forEach((p, id) => pos.set(id, { x: cx + p.x, y: p.y }));
    right = cx + b.R;
    first = false;
  }

  built.forEach((b, id) => {
    const p = pos.get(id);
    if (p) clouds.push({ id, x: p.x, y: p.y, r: b.R, n: b.rel.size });
  });
  clouds.sort((a, b) => b.r - a.r);

  return { pos, clouds };
}