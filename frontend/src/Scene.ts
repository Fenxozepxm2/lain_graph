import type { Model, Point } from './Types';

const SPRING_K = 0.1; // жёсткость пружины
const SPRING_DAMP = 0.76; // затухание (ближе к 1 больше пружинит)
const FADE = 0.16; // скорость появления и исчезновения

export interface RNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  /** Прозрачность: 0 скрыт, 1 виден */
  a: number;
  vis: boolean;
}

/**
 * Анимированные позиции узлов. Раскладка задаёт цели, сцена плавно подводит к ним узлы.
 * Новые узлы вылетают из родителя, свёрнутые уезжают в него и гаснут.
 */
export class Scene {
  nodes = new Map<string, RNode>();

  clear(): void {
    this.nodes.clear();
  }

  retarget(model: Model, layout: Map<string, Point>, visible: Set<string>): void {
    for (const id of visible) {
      const t = layout.get(id);
      if (!t) continue;
      const existing = this.nodes.get(id);
      if (existing) {
        existing.tx = t.x;
        existing.ty = t.y;
        existing.vis = true;
        continue;
      }
      const from = this.spawnPoint(model, id, layout) ?? t;
      this.nodes.set(id, { id, x: from.x, y: from.y, vx: 0, vy: 0, tx: t.x, ty: t.y, a: 0, vis: true });
    }

    this.nodes.forEach((r, id) => {
      if (visible.has(id)) return;
      r.vis = false;
      const target = this.nearestVisibleTarget(model, id, visible, layout);
      if (target) {
        r.tx = target.x;
        r.ty = target.y;
      }
    });
  }

  /** Откуда вылетает новый узел: текущая позиция ближайшего предка */
  private spawnPoint(model: Model, id: string, layout: Map<string, Point>): Point | null {
    let cur = model.nodes.get(id)?.parent ?? null;
    const guard = new Set<string>();
    while (cur && !guard.has(cur)) {
      guard.add(cur);
      const r = this.nodes.get(cur);
      if (r) return { x: r.x, y: r.y };
      const t = layout.get(cur);
      if (t) return t;
      cur = model.nodes.get(cur)?.parent ?? null;
    }
    return null;
  }

  private nearestVisibleTarget(
    model: Model,
    id: string,
    visible: Set<string>,
    layout: Map<string, Point>
  ): Point | null {
    let cur = model.nodes.get(id)?.parent ?? null;
    const guard = new Set<string>();
    while (cur && !guard.has(cur)) {
      guard.add(cur);
      if (visible.has(cur)) return layout.get(cur) ?? null;
      cur = model.nodes.get(cur)?.parent ?? null;
    }
    return null;
  }

  /** Один шаг анимации. Возвращает true, пока что-то движется */
  step(): boolean {
    let active = false;
    this.nodes.forEach((r, id) => {
      const dx = r.tx - r.x;
      const dy = r.ty - r.y;
      r.vx = (r.vx + dx * SPRING_K) * SPRING_DAMP;
      r.vy = (r.vy + dy * SPRING_K) * SPRING_DAMP;
      r.x += r.vx;
      r.y += r.vy;

      const target = r.vis ? 1 : 0;
      r.a += (target - r.a) * FADE;

      if (!r.vis && r.a < 0.02) {
        this.nodes.delete(id);
        active = true;
        return;
      }
      if (
        Math.abs(dx) > 0.2 ||
        Math.abs(dy) > 0.2 ||
        Math.abs(r.vx) > 0.05 ||
        Math.abs(r.vy) > 0.05 ||
        Math.abs(target - r.a) > 0.01
      ) {
        active = true;
      }
    });
    return active;
  }
}