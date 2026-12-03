import type { Model, Point, Ring } from '../types';
import type { Metrics } from './metrics';

const TWO_PI = Math.PI * 2;
const FIRST_LAYER = 150; // минимальный радиус первого слоя
const LAYER_GAP = 100; // минимальный зазор между слоями
const CLUSTER_GAP = 160; // зазор между «луками» связанных доменов

/** Сколько дуги на слое занимает узел */
function arcOf(m: Metrics): number {
  return (m.pill ? Math.max(m.w, m.h) : 2 * m.r + 14) + 10;
}

/**
 * Раскладывает узлы одного слоя по кругу так, чтобы они не перекрывались,
 * но оставались как можно ближе к желаемым углам (метод PAV, без итераций).
 */
function packAngles(des: number[], arcs: number[], radius: number): number[] {
  const n = des.length;
  if (n === 0) return [];
  if (n === 1) return [des[0]];

  // нормализуем в [0, 2π), сортируем и начинаем с самого широкого промежутка
  const norm = des.map((d) => ((d % TWO_PI) + TWO_PI) % TWO_PI);
  const order = norm.map((_, i) => i).sort((a, b) => norm[a] - norm[b]);
  let cut = 0;
  let best = -1;
  for (let i = 0; i < n; i++) {
    const a = norm[order[i]];
    const b = i === n - 1 ? norm[order[0]] + TWO_PI : norm[order[i + 1]];
    if (b - a > best) {
      best = b - a;
      cut = (i + 1) % n;
    }
  }
  const idx = order.slice(cut).concat(order.slice(0, cut));
  const sd: number[] = [];
  let prev = -Infinity;
  for (const i of idx) {
    let v = norm[i];
    while (v < prev) v += TWO_PI;
    sd.push(v);
    prev = v;
  }
  const sa = idx.map((i) => arcs[i]);

  // минимальные расстояния между соседями
  const need: number[] = sa.map((a, i) => (i === 0 ? 0 : (sa[i - 1] + a) / 2 / radius));
  const off: number[] = [];
  let o = 0;
  for (let i = 0; i < n; i++) {
    o += need[i];
    off.push(o);
  }
  const y = sd.map((d, i) => d - off[i]);

  // изотоническая регрессия: значения не убывают
  const val: number[] = [];
  const cnt: number[] = [];
  for (let i = 0; i < n; i++) {
    val.push(y[i]);
    cnt.push(1);
    while (val.length > 1 && val[val.length - 2] > val[val.length - 1]) {
      const v2 = val.pop()!;
      const c2 = cnt.pop()!;
      const v1 = val.pop()!;
      const c1 = cnt.pop()!;
      val.push((v1 * c1 + v2 * c2) / (c1 + c2));
      cnt.push(c1 + c2);
    }
  }
  let ang: number[] = [];
  let k = 0;
  for (let b = 0; b < val.length; b++) {
    for (let c = 0; c < cnt[b]; c++) {
      ang.push(val[b] + off[k]);
      k++;
    }
  }

  // не хватило места на стыке круга: распределяем равномерно
  const wrapNeed = (sa[n - 1] + sa[0]) / 2 / radius;
  if (ang[0] + TWO_PI - ang[n - 1] < wrapNeed - 1e-6) {
    const total = off[n - 1] + wrapNeed;
    ang = off.map((v) => sd[0] + (TWO_PI * v) / total);
  }

  const result = new Array<number>(n);
  idx.forEach((orig, i) => {
    result[orig] = ang[i];
  });
  return result;
}

interface Cluster {
  pos: Map<string, Point>;
  radii: number[];
  radius: number;
}

function onionCluster(root: string, kids: Map<string, string[]>, metrics: Map<string, Metrics>): Cluster {
  const pos = new Map<string, Point>();
  pos.set(root, { x: 0, y: 0 });

  // слои = глубина
  const levels: string[][] = [[root]];
  const parentOf = new Map<string, string>();
  let frontier = [root];
  for (;;) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const k of kids.get(id) ?? []) {
        next.push(k);
        parentOf.set(k, id);
      }
    }
    if (next.length === 0) break;
    levels.push(next);
    frontier = next;
  }

  // вес = число листьев, чтобы крупные группы получали больше места на первом слое
  const weight = new Map<string, number>();
  const calc = (id: string): number => {
    const list = kids.get(id) ?? [];
    if (list.length === 0) {
      weight.set(id, 1);
      return 1;
    }
    let s = 0;
    for (const k of list) s += calc(k);
    weight.set(id, s);
    return s;
  };
  calc(root);

  const angle = new Map<string, number>();
  const radii: number[] = [];
  let prevR = 0;

  /** Насколько узел выступает от своей точки: пилюли широкие, у точек есть значок */
  const half = (id: string): number => {
    const m = metrics.get(id)!;
    return m.pill ? m.w / 2 : m.r + 6;
  };
  let prevHalf = half(root);

  for (let d = 1; d < levels.length; d++) {
    const ring = levels[d];
    const arcs = ring.map((id) => arcOf(metrics.get(id)!));
    const total = arcs.reduce((s, a) => s + a, 0);
    const curHalf = ring.reduce((m, id) => Math.max(m, half(id)), 0);
    // слои не должны задевать друг друга, даже если в них широкие пилюли
    const minGap = Math.max(d === 1 ? FIRST_LAYER : LAYER_GAP, prevHalf + curHalf + 28);
    const R = Math.max(prevR + minGap, (total / TWO_PI) * 1.08);

    const des: number[] = [];
    if (d === 1) {
      const tw = ring.reduce((s, id) => s + weight.get(id)!, 0);
      let cum = 0;
      for (const id of ring) {
        const w = weight.get(id)!;
        des.push(-Math.PI / 2 + (TWO_PI * (cum + w / 2)) / tw);
        cum += w;
      }
    } else {
      const seen = new Map<string, number>();
      ring.forEach((id, i) => {
        const p = parentOf.get(id)!;
        const sib = kids.get(p)!;
        const order = seen.get(p) ?? 0;
        seen.set(p, order + 1);
        des.push(angle.get(p)! + (order - (sib.length - 1) / 2) * (arcs[i] / R));
      });
    }

    const final = packAngles(des, arcs, R);
    ring.forEach((id, i) => {
      angle.set(id, final[i]);
      pos.set(id, { x: Math.cos(final[i]) * R, y: Math.sin(final[i]) * R });
    });
    radii.push(R);
    prevR = R;
    prevHalf = curHalf;
  }

  return { pos, radii, radius: (radii.length > 0 ? radii[radii.length - 1] : 0) + 70 };
}

/**
 * «Лук»: домен в центре, вокруг него слои (глубина), в слое узлы стоят рядом со своими родителями.
 * Связанные домены рисуются как второй лук правее.
 */
export function layoutOnion(
  model: Model,
  kids: Map<string, string[]>,
  metrics: Map<string, Metrics>
): { pos: Map<string, Point>; rings: Ring[] } {
  const pos = new Map<string, Point>();
  const rings: Ring[] = [];
  let right = 0;
  let first = true;

  for (const root of model.roots) {
    const c = onionCluster(root, kids, metrics);
    const cx = first ? 0 : right + CLUSTER_GAP + c.radius;
    c.pos.forEach((p, id) => pos.set(id, { x: p.x + cx, y: p.y }));
    for (const r of c.radii) rings.push({ cx, cy: 0, r });
    right = cx + c.radius;
    first = false;
  }

  return { pos, rings };
}