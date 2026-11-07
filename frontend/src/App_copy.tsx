import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Network, DataSet } from 'vis-network/standalone';
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from 'd3-force';
import type { Simulation, SimulationNodeDatum } from 'd3-force';

/* ───────────── Типы данных с бэка ───────────── */

interface DNSNode {
  id: string;
  label: string;
  group: string;
  title?: string;
  description?: string;
  // любые пары «название → значение», показываются в панели справа
  details?: Record<string, string>;
}

interface DNSLink {
  source: string;
  target: string;
  label: string;
}

interface SourceStatus {
  ok: boolean;
  message?: string;
  ms?: number;
}

interface GraphNode extends DNSNode {
  isCategory?: boolean;
}

interface ChildRef {
  to: string;
  label: string;
}

/* ───────────── Оформление ───────────── */

const UI = {
  bg: '#0f1216',
  canvas: '#11151a',
  panel: '#151a20',
  panel2: '#1b2129',
  border: '#252c36',
  text: '#e6ebf2',
  muted: '#8795a8',
  accent: '#ff7a45',
};

const FONT = 'Inter, system-ui, sans-serif';

/* ───────────── Типы узлов: цвета и объяснения ───────────── */

interface GroupInfo {
  bg: string;
  title: string;
  desc: string;
}

const GROUPS: Record<string, GroupInfo> = {
  root: {
    bg: '#ff4d4d', title: 'Домен',
    desc: 'Исследуемый домен. От него расходятся все найденные DNS-записи: адреса, почта, серверы имён, сервисы и поддомены.',
  },
  ip: {
    bg: '#4da3ff', title: 'IP-адрес / подсеть',
    desc: 'Адрес из A/AAAA-записи или разрешённая подсеть из SPF. По адресам видно, где живёт инфраструктура: свой хостинг, облако или CDN.',
  },
  mx: {
    bg: '#8b7cff', title: 'Почтовый сервер (MX)',
    desc: 'Принимает входящую почту домена. Чем меньше приоритет (prio), тем раньше его пробуют. Показывает, на чём построена почта: Google, Microsoft или свой сервер.',
  },
  ns: {
    bg: '#c084fc', title: 'DNS-сервер (NS)',
    desc: 'Авторитетный сервер, который хранит все записи домена. Если все NS недоступны, домен перестаёт открываться. По ним видно DNS-провайдера: Route 53, NS1, Cloudflare.',
  },
  service: {
    bg: '#f5c542', title: 'Сторонний сервис',
    desc: 'Токен верификации из TXT-записи. Так сервис (Google, Stripe, Atlassian…) проверяет, что домен принадлежит вам. Это след того, какими сервисами пользуется компания.',
  },
  security: {
    bg: '#f59e42', title: 'Политика безопасности',
    desc: 'SPF: список серверов, которым разрешено слать почту от имени домена. Защищает от подделки отправителя и показывает почтовых провайдеров и рассылочные сервисы.',
  },
  subdomain: {
    bg: '#5fd3a8', title: 'Активный поддомен',
    desc: 'Поддомен из сертификатов (crt.sh), который сейчас резолвится. Показывает реальную поверхность: админки, API, тестовые стенды.',
  },
  stale: {
    bg: '#9b8f82', title: 'Заброшенный поддомен',
    desc: 'Поддомен с истёкшим сертификатом или без DNS-ответа. Такие записи опасны: их можно перехватить (subdomain takeover), поэтому их стоит аудировать.',
  },
  domain: {
    bg: '#2bb5b5', title: 'Домен / CNAME',
    desc: 'Имя-ссылка на другое имя или доверенный домен (например, include из SPF). Часто указывает на CDN, облако или SaaS-платформу.',
  },
  prefix: {
    bg: '#a3e635', title: 'Сеть (префикс)',
    desc: 'BGP-префикс: блок адресов, который провайдер объявляет в интернете. Все IP из одного префикса принадлежат одной сети. Данные RIPEstat.',
  },
  asn: {
    bg: '#f472b6', title: 'Автономная система (ASN)',
    desc: 'Организация, которая управляет сетью и маршрутизацией. Показывает, кому реально принадлежит инфраструктура (GitHub, Amazon, Cloudflare…) и кто её провайдеры (апстримы).',
  },
  geo: {
    bg: '#cbd5e1', title: 'Расположение',
    desc: 'Страна и город, где, вероятно, размещена сеть, по данным RIPEstat. Это оценка: для CDN и anycast реальные серверы могут быть где угодно.',
  },
  folder: {
    bg: '#6b7685', title: 'Папка',
    desc: 'Объединяет много однотипных записей, чтобы не загромождать граф. Клик раскрывает содержимое, повторный клик сворачивает.',
  },
  default: {
    bg: '#7a7a7a', title: 'Прочее',
    desc: 'Узел неизвестного типа.',
  },
};

const getInfo = (group: string): GroupInfo => GROUPS[group] ?? GROUPS.default;

const LEGEND_ORDER = [
  'root', 'ip', 'mx', 'ns', 'service', 'security', 'subdomain', 'stale',
  'domain', 'prefix', 'asn', 'geo', 'folder', 'default',
];

const CATEGORY_TITLES: Record<string, string> = {
  A: 'IP-адреса',
  AAAA: 'IPv6-адреса',
  NS: 'NS-серверы',
  MX: 'Почтовые серверы',
  Verification: 'Верификации',
  TXT: 'TXT-записи',
  include: 'Доверенные провайдеры',
  allow_net: 'Разрешённые подсети',
  Sub: 'Поддомены',
  Stale: 'Заброшенные',
  Prefix: 'Сети (префиксы)',
  ASN: 'Автономные системы',
  Geo: 'Расположение',
  Upstream: 'Апстримы',
};

/* ───────────── Настройки ───────────── */

const BUCKET_THRESHOLD = 5; // сколько одинаковых детей прячем в папку
const H_GAP = 14; // зазор между обычными соседями
const BRANCH_GAP = 44; // зазор рядом с «крупными» узлами
const V_GAP = 46; // зазор между родителем и первым рядом детей
const ROW_GAP = 14; // зазор между рядами детей
const ROW_MAX = 700; // ширина ряда листьев
const ROW_MAX_BRANCH = 2600; // ширина ряда крупных веток
const SPRING_K = 0.085; // жёсткость пружины (режим «Дерево»)
const SPRING_DAMP = 0.78; // затухание
const FLOAT_AMP = 1.2; // «дыхание» узлов, px
const FLOAT_MAX_NODES = 250;
const LEAN = 0.12;
const LEAVE_MS = 450;
const DOT_R = 6; // радиус точки-листа
const REQUEST_TIMEOUT_MS = 90_000;
const LIST_LIMIT = 300;

/* ───────────── Хелперы ───────────── */

const stripPrefix = (s: string) =>
  s.replace(/^(MX|NS):\s*/, '').replace(/\s*\(prio:\d+\)\s*$/, '');

const shorten = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

const displayName = (n: GraphNode) =>
  shorten(n.isCategory ? n.label : stripPrefix(n.label), n.isCategory ? 30 : 26);

const hexToRgba = (hex: string, a: number) => {
  const v = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

let measureCtx: CanvasRenderingContext2D | null = null;
const textWidth = (text: string, size: number) => {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.6;
  measureCtx.font = `${size}px ${FONT}`;
  return measureCtx.measureText(text).width;
};

/* ───────────── Подготовка дерева ───────────── */

interface Tree {
  nodes: Map<string, GraphNode>;
  children: Map<string, ChildRef[]>;
  parent: Map<string, { from: string; label: string }>;
  rootId: string;
}

function buildTree(rawNodes: DNSNode[], rawLinks: DNSLink[]): Tree {
  const nodes = new Map<string, GraphNode>();
  rawNodes.forEach((n) => nodes.set(n.id, { ...n }));

  const seen = new Set<string>();
  const rawChildren = new Map<string, ChildRef[]>();
  rawLinks.forEach((l) => {
    const key = `${l.source}|${l.target}|${l.label}`;
    if (seen.has(key) || !nodes.has(l.source) || !nodes.has(l.target)) return;
    seen.add(key);
    if (!rawChildren.has(l.source)) rawChildren.set(l.source, []);
    rawChildren.get(l.source)!.push({ to: l.target, label: l.label });
  });

  const children = new Map<string, ChildRef[]>();
  rawChildren.forEach((list, parent) => {
    const byLabel = new Map<string, ChildRef[]>();
    list.forEach((c) => {
      if (!byLabel.has(c.label)) byLabel.set(c.label, []);
      byLabel.get(c.label)!.push(c);
    });

    const result: ChildRef[] = [];
    byLabel.forEach((items, label) => {
      // Если все дети одного типа, вложенная папка не нужна
      if (items.length >= BUCKET_THRESHOLD && byLabel.size > 1) {
        const catId = `cat:${parent}:${label}`;
        const group = nodes.get(items[0].to)?.group ?? 'default';
        nodes.set(catId, {
          id: catId,
          label: `${CATEGORY_TITLES[label] ?? label} (${items.length})`,
          group,
          isCategory: true,
        });
        children.set(catId, items);
        result.push({ to: catId, label: '' });
      } else {
        result.push(...items);
      }
    });
    children.set(parent, result);
  });

  const parent = new Map<string, { from: string; label: string }>();
  children.forEach((list, p) => {
    list.forEach((c) => {
      if (!parent.has(c.to)) parent.set(c.to, { from: p, label: c.label });
    });
  });

  const root = rawNodes.find((n) => n.group === 'root') ?? rawNodes[0];
  return { nodes, children, parent, rootId: root?.id ?? '' };
}

/* ───────────── Метрики узла: «пилюля» для раскрываемых, точка для листьев ───────────── */

function nodeMetrics(tree: Tree, expanded: Set<string>, id: string) {
  const n = tree.nodes.get(id)!;
  const kids = tree.children.get(id)?.length ?? 0;
  const root = n.group === 'root';
  const hub = root || !!n.isCategory || kids > 0;
  const text = displayName(n);

  if (hub) {
    const fs = root ? 14 : 12;
    const badge = kids > 0 ? (expanded.has(id) ? '▾' : `▸ ${kids}`) : '';
    const tw = textWidth(text, fs);
    const bw = badge ? textWidth(badge, 11) + 8 : 0;
    const w = 28 + tw + bw + 10;
    const h = root ? 36 : 30;
    return { n, kids, hub, root, text, badge, fs, w, h, size: h / 2, hitW: w, hitH: h };
  }

  const tw = textWidth(text, 11);
  return {
    n, kids, hub, root, text, badge: '', fs: 11,
    w: Math.max(tw, 16) + 8, h: DOT_R * 2 + 4 + 14, size: DOT_R,
    hitW: DOT_R * 2 + 6, hitH: DOT_R * 2 + 6,
  };
}

/* ───────────── Раскладка «Дерево» ───────────── */

interface Box {
  w: number;
  h: number;
  size: number;
}

interface SimNode extends SimulationNodeDatum {
  id: string;
  parent?: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number; // целевая позиция в режиме «Дерево»
  ty: number;
  ph: number; // фаза «дыхания»
  kids: number; // сколько детей показано
  hub: boolean;
  r: number; // радиус для столкновений в режиме «Облако»
  leaving?: boolean;
  leaveAt?: number;
}

function computeLayout(
  rootId: string,
  visKids: Map<string, string[]>,
  box: (id: string) => Box
): Map<string, { x: number; y: number }> {
  interface Row { kids: string[]; w: number; h: number; branch: boolean }
  interface Info { sw: number; sh: number; rows: Row[] }
  const info = new Map<string, Info>();

  const isBranch = (id: string) => (visKids.get(id)?.length ?? 0) > 0;
  const gap = (a: string, b: string) => (isBranch(a) || isBranch(b) ? BRANCH_GAP : H_GAP);

  const measure = (id: string) => {
    const b = box(id);
    let kids = visKids.get(id) ?? [];
    kids.forEach(measure);

    const leaves = kids.filter((k) => !isBranch(k));
    const branches = kids.filter(isBranch);
    const split = leaves.length > 8 && branches.length > 0;
    if (split) kids = [...leaves, ...branches];

    const rows: Row[] = [];
    let cur: Row = { kids: [], w: 0, h: 0, branch: false };
    kids.forEach((k) => {
      const ki = info.get(k)!;
      const kb = isBranch(k);
      const prev = cur.kids[cur.kids.length - 1];
      const limit = cur.branch || kb ? ROW_MAX_BRANCH : ROW_MAX;
      const forceBreak = split && kb && !cur.branch && cur.kids.length > 0;
      if (cur.kids.length && (forceBreak || cur.w + gap(prev, k) + ki.sw > limit)) {
        rows.push(cur);
        cur = { kids: [], w: 0, h: 0, branch: false };
      }
      const last = cur.kids[cur.kids.length - 1];
      cur.w += (last !== undefined ? gap(last, k) : 0) + ki.sw;
      cur.h = Math.max(cur.h, ki.sh);
      cur.branch = cur.branch || kb;
      cur.kids.push(k);
    });
    if (cur.kids.length) rows.push(cur);

    const blockW = rows.reduce((m, r) => Math.max(m, r.w), 0);
    const blockH = rows.reduce((sum, r) => sum + r.h, 0) + Math.max(rows.length - 1, 0) * ROW_GAP;
    info.set(id, { sw: Math.max(b.w, blockW), sh: b.h + (rows.length ? V_GAP + blockH : 0), rows });
  };
  measure(rootId);

  const pos = new Map<string, { x: number; y: number }>();
  const place = (id: string, cx: number, top: number) => {
    const b = box(id);
    const inf = info.get(id)!;
    pos.set(id, { x: cx, y: top + b.size });
    let rowTop = top + b.h + V_GAP;
    inf.rows.forEach((r) => {
      let cursor = cx - r.w / 2;
      r.kids.forEach((k, i) => {
        const sw = info.get(k)!.sw;
        place(k, cursor + sw / 2, rowTop);
        cursor += sw + (i < r.kids.length - 1 ? gap(k, r.kids[i + 1]) : 0);
      });
      rowTop += r.h + ROW_GAP;
    });
  };
  place(rootId, 0, 0);
  return pos;
}

/* ───────────── Статус запроса ───────────── */

type Status =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; ms: number; nodes: number; at: string }
  | { kind: 'error'; message: string; ms: number };

type LayoutMode = 'tree' | 'cloud';

/* ───────────── Компонент ───────────── */

export default function App() {
  const [domain, setDomain] = useState('github.com');
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [sources, setSources] = useState<Record<string, SourceStatus> | null>(null);
  const [stats, setStats] = useState({ shown: 0, total: 0 });
  const [legend, setLegend] = useState<Record<string, number>>({});
  const [openLegend, setOpenLegend] = useState<string | null>(null);
  const [showLegend, setShowLegend] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [tree, setTree] = useState<Tree | null>(null);
  const [mode, setMode] = useState<LayoutMode>('tree');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [showLeft, setShowLeft] = useState(true);
  const [showRight, setShowRight] = useState(true);

  const containerRef = useRef<HTMLDivElement>(null);
  const networkRef = useRef<Network | null>(null);
  const cloudRef = useRef<Simulation<SimNode, undefined> | null>(null);
  const rafRef = useRef<number | null>(null);
  const simMap = useRef<Map<string, SimNode>>(new Map());
  const draggingRef = useRef<Set<string>>(new Set());
  const abortRef = useRef<AbortController | null>(null);
  const treeRef = useRef<Tree | null>(null);
  const modeRef = useRef<LayoutMode>('tree');
  const expandedRef = useRef<Set<string>>(new Set());
  const visEdgesRef = useRef<{ id: string; from: string; to: string; label: string }[]>([]);
  const nodesDS = useRef(new DataSet<any>());
  const edgesDS = useRef(new DataSet<any>());

  /* ───── Отрисовка узла на canvas: «пилюля» для раскрываемых, точка для листьев ───── */

  const renderNode = useCallback((args: any) => {
    const { ctx, id, x, y, state } = args;
    const tr = treeRef.current;
    if (!tr || !tr.nodes.has(id)) {
      return { drawNode() {}, nodeDimensions: { width: 12, height: 12 } };
    }
    const expanded = expandedRef.current;
    const m = nodeMetrics(tr, expanded, id);
    const color = getInfo(m.n.group).bg;
    const sel = !!state?.selected;
    const hov = !!state?.hover;
    const scale = networkRef.current?.getScale() ?? 1;

    const drawNode = () => {
      ctx.save();
      if (m.hub) {
        const left = x - m.w / 2;
        const top = y - m.h / 2;
        const glow = sel || hov || m.root;
        ctx.shadowColor = glow ? hexToRgba(color, 0.7) : 'rgba(0,0,0,0.55)';
        ctx.shadowBlur = glow ? 18 : 8;
        ctx.shadowOffsetY = glow ? 0 : 2;
        roundRect(ctx, left, top, m.w, m.h, m.h / 2);
        ctx.fillStyle = 'rgba(24,29,36,0.96)';
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;

        ctx.lineWidth = sel ? 2 : 1.2;
        ctx.strokeStyle = sel ? '#ffffff' : hexToRgba(color, expanded.has(id) ? 0.95 : 0.5);
        if (m.n.isCategory) ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.arc(left + 15, y, m.root ? 7 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.font = `${m.root ? 600 : 500} ${m.fs}px ${FONT}`;
        ctx.fillStyle = '#e6ebf2';
        ctx.fillText(m.text, left + 28, y + 0.5);

        if (m.badge) {
          ctx.font = `600 11px ${FONT}`;
          ctx.textAlign = 'right';
          ctx.fillStyle = expanded.has(id) ? '#8795a8' : color;
          ctx.fillText(m.badge, left + m.w - 12, y + 0.5);
        }
      } else {
        const r = DOT_R + (hov || sel ? 1.5 : 0);
        if (sel || hov) {
          ctx.shadowColor = hexToRgba(color, 0.9);
          ctx.shadowBlur = 14;
        }
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.stroke();
        if (sel) {
          ctx.beginPath();
          ctx.arc(x, y, r + 3, 0, Math.PI * 2);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        // подпись только при достаточном приближении, чтобы не было каши
        if (scale >= 0.75 || sel || hov) {
          ctx.font = `11px ${FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(15,18,22,0.92)';
          ctx.strokeText(m.text, x, y + r + 4);
          ctx.fillStyle = sel || hov ? '#ffffff' : '#aeb8c4';
          ctx.fillText(m.text, x, y + r + 4);
        }
      }
      ctx.restore();
    };

    return { drawNode, nodeDimensions: { width: m.hitW, height: m.hitH } };
  }, []);

  const toVisNode = (id: string, pos?: { x: number; y: number }) => {
    const n = treeRef.current!.nodes.get(id)!;
    return {
      id,
      shape: 'custom',
      ctxRenderer: renderNode,
      title: stripPrefix(n.label),
      ...(pos ? { x: pos.x, y: pos.y } : {}),
    };
  };

  // Подписи на рёбрах убраны. Тип связи виден в тултипе и в панели справа.
  const toVisEdge = (e: { id: string; from: string; to: string; label: string }) => ({
    id: e.id,
    from: e.from,
    to: e.to,
    title: e.label || undefined,
    arrows: { to: { enabled: true, scaleFactor: 0.35 } },
    color: { color: 'rgba(150,165,180,0.22)', highlight: 'rgba(210,222,235,0.85)', hover: 'rgba(210,222,235,0.6)', inherit: false },
    smooth: false,
    width: 1,
    selectionWidth: 1.4,
    hoverWidth: 0,
  });

  /* ───── Режим «Дерево»: цепочка пружин ───── */

  const step: () => void = useCallback(() => {
    const net = networkRef.current;
    if (!net || modeRef.current !== 'tree') {
      rafRef.current = null;
      return;
    }
    const body = (net as any).body.nodes;
    const sm = simMap.current;
    const dragging = draggingRef.current;
    const now = performance.now();
    const floatOn = sm.size <= FLOAT_MAX_NODES;

    const lean = new Map<string, { x: number; y: number }>();
    dragging.forEach((id) => {
      const s = sm.get(id);
      const bn = body[id];
      if (!s || !bn) return;
      s.x = bn.x;
      s.y = bn.y;
      if (s.parent) {
        const cap = (v: number) => Math.max(-40, Math.min(40, v * LEAN));
        lean.set(s.parent, { x: cap(s.x - s.tx), y: cap(s.y - s.ty) });
      }
    });

    let active = dragging.size > 0 || (floatOn && sm.size > 0);
    const done: string[] = [];

    sm.forEach((s) => {
      if (dragging.has(s.id)) return;
      const p = s.parent ? sm.get(s.parent) : undefined;
      let gx = p ? p.x + (s.tx - p.tx) : s.tx;
      let gy = p ? p.y + (s.ty - p.ty) : s.ty;
      const l = lean.get(s.id);
      if (l) {
        gx += l.x;
        gy += l.y;
      }
      if (floatOn && !s.leaving) {
        gx += Math.sin(now * 0.0009 + s.ph) * FLOAT_AMP;
        gy += Math.cos(now * 0.0007 + s.ph * 1.3) * FLOAT_AMP;
      }
      const dx = gx - s.x;
      const dy = gy - s.y;
      s.vx = (s.vx + dx * SPRING_K) * SPRING_DAMP;
      s.vy = (s.vy + dy * SPRING_K) * SPRING_DAMP;
      s.x += s.vx;
      s.y += s.vy;
      if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2 || Math.abs(s.vx) > 0.05 || Math.abs(s.vy) > 0.05) active = true;

      const bn = body[s.id];
      if (bn) {
        bn.x = s.x;
        bn.y = s.y;
      }
      if (s.leaving) {
        active = true;
        if (now - (s.leaveAt ?? 0) > LEAVE_MS) done.push(s.id);
      }
    });

    if (done.length) {
      const doneSet = new Set(done);
      nodesDS.current.remove(done);
      edgesDS.current.remove(
        edgesDS.current
          .get()
          .filter((e: any) => doneSet.has(e.to) || doneSet.has(e.from))
          .map((e: any) => e.id)
      );
      done.forEach((id) => sm.delete(id));
    }

    net.redraw();
    rafRef.current = active ? requestAnimationFrame(step) : null;
  }, []);

  const kick = useCallback(() => {
    if (modeRef.current !== 'tree') return;
    if (rafRef.current == null) rafRef.current = requestAnimationFrame(step);
  }, [step]);

  /* ───── Режим «Облако»: силовая раскладка d3-force ───── */

  const rebuildCloud = useCallback((alpha: number) => {
    const sim = cloudRef.current;
    if (!sim) return;
    const nodes = [...simMap.current.values()].filter((s) => !s.leaving);
    const ids = new Set(nodes.map((n) => n.id));
    const links = visEdgesRef.current
      .filter((e) => ids.has(e.from) && ids.has(e.to))
      .map((e) => ({ source: e.from, target: e.to }));
    sim.nodes(nodes);
    (sim.force('link') as any).links(links);
    sim.alpha(alpha).restart();
  }, []);

  /* ───── Синхронизация видимой части графа ───── */

  const sync = useCallback(() => {
    const tr = treeRef.current;
    if (!tr || !tr.rootId) return;
    const cloud = modeRef.current === 'cloud';

    const visible: string[] = [tr.rootId];
    const seenIds = new Set<string>([tr.rootId]);
    const parentOf = new Map<string, string>();
    const visKids = new Map<string, string[]>();
    const edges = new Map<string, { id: string; from: string; to: string; label: string }>();

    for (let q = 0; q < visible.length; q++) {
      const id = visible[q];
      if (!expandedRef.current.has(id)) continue;
      const kidIds: string[] = [];
      (tr.children.get(id) ?? []).forEach((c) => {
        const eid = `${id}->${c.to}`;
        edges.set(eid, { id: eid, from: id, to: c.to, label: c.label });
        if (!seenIds.has(c.to)) {
          seenIds.add(c.to);
          parentOf.set(c.to, id);
          visible.push(c.to);
          kidIds.push(c.to);
        }
      });
      visKids.set(id, kidIds);
    }

    const mCache = new Map<string, ReturnType<typeof nodeMetrics>>();
    const metrics = (id: string) => {
      let m = mCache.get(id);
      if (!m) {
        m = nodeMetrics(tr, expandedRef.current, id);
        mCache.set(id, m);
      }
      return m;
    };
    const target = computeLayout(tr.rootId, visKids, (id) => {
      const m = metrics(id);
      return { w: m.w, h: m.h, size: m.size };
    });

    const nds = nodesDS.current;
    const eds = edgesDS.current;
    const sm = simMap.current;

    const gone: string[] = [];
    sm.forEach((_, id) => {
      if (!seenIds.has(id)) gone.push(id);
    });

    if (cloud) {
      // в «Облаке» свёрнутые узлы исчезают сразу
      eds.remove(eds.get().filter((e: any) => !edges.has(e.id)).map((e: any) => e.id));
      if (gone.length) {
        nds.remove(gone);
        gone.forEach((id) => sm.delete(id));
      }
    } else {
      // в «Дереве» свёрнутые узлы уезжают в родителя
      const now = performance.now();
      gone.forEach((id) => {
        const s = sm.get(id)!;
        if (!s.leaving) {
          s.leaving = true;
          s.leaveAt = now;
        }
        const p = s.parent ? sm.get(s.parent) : undefined;
        if (p) {
          s.tx = p.tx;
          s.ty = p.ty;
        }
      });
      eds.remove(
        eds
          .get()
          .filter((e: any) => !edges.has(e.id) && !sm.get(e.to)?.leaving)
          .map((e: any) => e.id)
      );
    }

    const fresh: any[] = [];
    visible.forEach((id) => {
      const t = target.get(id)!;
      const m = metrics(id);
      const kids = visKids.get(id)?.length ?? 0;
      const r = m.hub ? Math.min(m.w / 2, 64) : 9;
      let sn = sm.get(id);

      if (sn) {
        sn.tx = t.x;
        sn.ty = t.y;
        sn.leaving = false;
        sn.parent = parentOf.get(id);
        sn.kids = kids;
        sn.hub = m.hub;
        sn.r = r;
        return;
      }

      // Новый узел появляется из родителя
      const p = parentOf.get(id) ? sm.get(parentOf.get(id)!) : undefined;
      const x = p ? p.x + (Math.random() - 0.5) * 10 : t.x;
      const y = p ? p.y + 6 + Math.random() * 4 : t.y;
      sn = {
        id, parent: parentOf.get(id), x, y, vx: 0, vy: 0,
        tx: t.x, ty: t.y, ph: Math.random() * 6.283, kids, hub: m.hub, r,
      };
      sm.set(id, sn);
      fresh.push(toVisNode(id, { x, y }));
    });
    if (fresh.length) nds.add(fresh);

    const existingEdges = new Set(eds.getIds() as string[]);
    eds.add([...edges.values()].filter((e) => !existingEdges.has(e.id)).map(toVisEdge));
    visEdgesRef.current = [...edges.values()];

    if (cloud) rebuildCloud(0.7);
    else kick();

    const realShown = visible.filter((id) => !tr.nodes.get(id)?.isCategory).length;
    const realTotal = [...tr.nodes.values()].filter((n) => !n.isCategory).length;
    setStats({ shown: realShown, total: realTotal });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const collapse = (id: string) => {
    const tr = treeRef.current!;
    const visited = new Set<string>();
    const walk = (cur: string) => {
      if (visited.has(cur)) return;
      visited.add(cur);
      expandedRef.current.delete(cur);
      (tr.children.get(cur) ?? []).forEach((c) => walk(c.to));
    };
    walk(id);
  };

  const handleNodeClick = (id: string) => {
    const tr = treeRef.current;
    if (!tr) return;
    setSelected(id);
    if (!(tr.children.get(id)?.length)) return;

    if (expandedRef.current.has(id)) {
      collapse(id);
    } else {
      expandedRef.current.add(id);
    }
    sync();
  };

  /* Показать узел из списка или из связей: раскрыть путь от корня, выделить, подъехать камерой */
  const revealNode = (id: string) => {
    const tr = treeRef.current;
    if (!tr) return;
    let cur = tr.parent.get(id)?.from;
    const guard = new Set<string>();
    while (cur && !guard.has(cur)) {
      guard.add(cur);
      expandedRef.current.add(cur);
      cur = tr.parent.get(cur)?.from;
    }
    sync();
    setSelected(id);
    setTimeout(() => {
      const net = networkRef.current;
      if (!net) return;
      try {
        net.selectNodes([id]);
        net.focus(id, {
          scale: Math.max(0.9, Math.min(net.getScale(), 1.3)),
          animation: { duration: 600, easingFunction: 'easeInOutQuad' },
        });
      } catch {
        /* узла нет в сети */
      }
    }, modeRef.current === 'tree' ? 700 : 1200);
  };

  const fitAll = () =>
    networkRef.current?.fit({ animation: { duration: 450, easingFunction: 'easeInOutQuad' } });

  const collapseAll = () => {
    const tr = treeRef.current;
    if (!tr) return;
    expandedRef.current = new Set([tr.rootId]);
    sync();
  };

  const expandAll = () => {
    const tr = treeRef.current;
    if (!tr) return;
    tr.children.forEach((_, id) => expandedRef.current.add(id));
    sync();
  };

  const switchMode = (m: LayoutMode) => {
    if (m === modeRef.current) return;
    modeRef.current = m;
    setMode(m);
    const sm = simMap.current;

    if (m === 'cloud') {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      // узлы, которые ещё «уезжали» при сворачивании, убираем сразу
      const leaving = [...sm.values()].filter((s) => s.leaving).map((s) => s.id);
      if (leaving.length) {
        const set = new Set(leaving);
        nodesDS.current.remove(leaving);
        edgesDS.current.remove(
          edgesDS.current.get().filter((e: any) => set.has(e.to) || set.has(e.from)).map((e: any) => e.id)
        );
        leaving.forEach((id) => sm.delete(id));
      }
      sm.forEach((s) => {
        s.vx = 0;
        s.vy = 0;
        s.fx = null;
        s.fy = null;
      });
      rebuildCloud(0.9);
    } else {
      cloudRef.current?.stop();
      sm.forEach((s) => {
        s.vx = 0;
        s.vy = 0;
        s.fx = null;
        s.fy = null;
      });
      sync();
    }
    setTimeout(fitAll, m === 'cloud' ? 1600 : 1000);
  };

  /* ───── Создание сети и силовой симуляции (один раз) ───── */

  useEffect(() => {
    if (!containerRef.current) return;

    const network = new Network(
      containerRef.current,
      { nodes: nodesDS.current, edges: edgesDS.current },
      {
        autoResize: true,
        physics: { enabled: false }, // позиции считаем сами, vis только рисует
        interaction: { hover: true, dragNodes: true, tooltipDelay: 150, zoomView: true },
      }
    );

    const cloud = forceSimulation<SimNode>([])
      .alphaDecay(0.03)
      .velocityDecay(0.4)
      .force(
        'link',
        forceLink<SimNode, any>([])
          .id((d: any) => d.id)
          .distance((l: any) => 34 + Math.min(70, Math.sqrt(l.source.kids || 1) * 7))
          .strength(0.85)
      )
      .force('charge', forceManyBody<SimNode>().strength((d) => (d.hub ? -260 : -40)).distanceMax(450).theta(0.9))
      .force('collide', forceCollide<SimNode>().radius((d) => d.r).strength(0.8))
      .force('x', forceX<SimNode>(0).strength(0.015))
      .force('y', forceY<SimNode>(0).strength(0.015))
      .on('tick', () => {
        if (modeRef.current !== 'cloud') return;
        const bodyNodes = (network as any).body.nodes;
        simMap.current.forEach((n) => {
          if (draggingRef.current.has(n.id)) return;
          const bn = bodyNodes[n.id];
          if (bn) {
            bn.x = n.x;
            bn.y = n.y;
          }
        });
        network.redraw();
      });
    cloud.stop();
    cloudRef.current = cloud;

    network.on('click', (params) => {
      if (params.nodes.length) handleNodeClick(params.nodes[0] as string);
      else setSelected(null);
    });

    network.on('dragStart', (params) => {
      const body = (network as any).body.nodes;
      (params.nodes as string[]).forEach((id) => {
        draggingRef.current.add(id);
        if (modeRef.current === 'cloud') {
          const s = simMap.current.get(id);
          const bn = body[id];
          if (s && bn) {
            s.fx = bn.x;
            s.fy = bn.y;
          }
        }
      });
      if (modeRef.current === 'cloud') cloud.alphaTarget(0.25).restart();
      else kick();
    });
    network.on('dragging', (params) => {
      if (modeRef.current !== 'cloud') return;
      const body = (network as any).body.nodes;
      (params.nodes as string[]).forEach((id) => {
        const s = simMap.current.get(id);
        const bn = body[id];
        if (s && bn) {
          s.fx = bn.x;
          s.fy = bn.y;
        }
      });
    });
    network.on('dragEnd', (params) => {
      (params.nodes as string[]).forEach((id) => {
        draggingRef.current.delete(id);
        const s = simMap.current.get(id);
        if (s && modeRef.current === 'cloud') {
          s.fx = null;
          s.fy = null;
        }
      });
      if (modeRef.current === 'cloud') cloud.alphaTarget(0);
      else kick();
    });

    network.on('hoverNode', (params) => {
      const clickable = !!treeRef.current?.children.get(params.node as string)?.length;
      if (containerRef.current) containerRef.current.style.cursor = clickable ? 'pointer' : 'grab';
    });
    network.on('blurNode', () => {
      if (containerRef.current) containerRef.current.style.cursor = 'grab';
    });

    networkRef.current = network;
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      cloud.stop();
      network.destroy();
      networkRef.current = null;
      cloudRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Панели меняют размер холста */
  useEffect(() => {
    const t = setTimeout(() => {
      const net = networkRef.current as any;
      if (!net) return;
      net.setSize('100%', '100%');
      net.redraw();
    }, 60);
    return () => clearTimeout(t);
  }, [showLeft, showRight]);

  /* Таймер ожидания ответа */
  useEffect(() => {
    if (!loading) return;
    const t0 = performance.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed((performance.now() - t0) / 1000), 200);
    return () => clearInterval(id);
  }, [loading]);

  /* ───── Загрузка данных ───── */

  const fetchGraph = async () => {
    const d = domain.trim();
    if (!d || loading) return;

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, REQUEST_TIMEOUT_MS);
    const t0 = performance.now();

    setLoading(true);
    setStatus({ kind: 'loading' });
    setSources(null);

    try {
      const response = await fetch('http://127.0.0.1:8000/api/dns-graph?domain=' + encodeURIComponent(d), {
        signal: ctrl.signal,
      });
      if (!response.ok) {
        let detail = '';
        try {
          const j = await response.json();
          if (typeof j?.detail === 'string') detail = j.detail;
        } catch {
          /* тело не JSON */
        }
        throw new Error(`Бэкенд ответил HTTP ${response.status}${detail ? ': ' + detail : ''}`);
      }
      const data = await response.json();
      if (!data.nodes || !data.links) throw new Error('В ответе нет nodes или links');

      const tr = buildTree(data.nodes, data.links);
      treeRef.current = tr;
      setTree(tr);

      const counts: Record<string, number> = {};
      tr.nodes.forEach((n) => {
        const key = n.isCategory ? 'folder' : n.group;
        counts[key] = (counts[key] ?? 0) + 1;
      });
      setLegend(counts);
      setSelected(null);
      setOpenLegend(null);
      setSearch('');
      setTypeFilter('');
      setSources(data.meta?.sources ?? null);

      nodesDS.current.clear();
      edgesDS.current.clear();
      simMap.current.clear();
      draggingRef.current.clear();
      expandedRef.current = new Set([tr.rootId]);
      sync();
      setTimeout(fitAll, modeRef.current === 'cloud' ? 1600 : 900);

      setStatus({
        kind: 'ok',
        ms: performance.now() - t0,
        nodes: [...tr.nodes.values()].filter((n) => !n.isCategory).length,
        at: new Date().toLocaleTimeString('ru-RU'),
      });
    } catch (e: any) {
      console.error('Ошибка загрузки графа:', e);
      let message: string;
      if (e?.name === 'AbortError') {
        message = timedOut
          ? `Бэкенд не ответил за ${REQUEST_TIMEOUT_MS / 1000} с. Обычно виноват медленный crt.sh или RIPEstat.`
          : 'Запрос отменён.';
      } else if (e instanceof TypeError) {
        message = 'Нет связи с бэкендом (127.0.0.1:8000): сервер не запущен или блокирует CORS.';
      } else {
        message = e?.message ?? 'Неизвестная ошибка';
      }
      setStatus({ kind: 'error', message, ms: performance.now() - t0 });
    } finally {
      clearTimeout(timer);
      abortRef.current = null;
      setLoading(false);
    }
  };

  const cancelFetch = () => abortRef.current?.abort();

  /* ───── Список сущностей слева ───── */

  const entities = useMemo(() => {
    if (!tree) return [];
    const q = search.trim().toLowerCase();
    const order = (g: string) => {
      const i = LEGEND_ORDER.indexOf(g);
      return i === -1 ? 99 : i;
    };
    return [...tree.nodes.values()]
      .filter((n) => {
        if (n.isCategory) return false;
        if (typeFilter && n.group !== typeFilter) return false;
        if (!q) return true;
        return (
          stripPrefix(n.label).toLowerCase().includes(q) ||
          (n.description ?? n.title ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => order(a.group) - order(b.group) || a.label.localeCompare(b.label));
  }, [tree, search, typeFilter]);

  /* ───── Мелкие UI-компоненты ───── */

  const pill = (id: string) => {
    const n = tree?.nodes.get(id);
    if (!n) return null;
    const c = getInfo(n.group).bg;
    return (
      <button
        key={id}
        onClick={() => revealNode(id)}
        title={stripPrefix(n.label)}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: 140, padding: '3px 9px',
          background: hexToRgba(c, 0.15), border: `1px solid ${hexToRgba(c, 0.45)}`, color: '#dbe4ee',
          borderRadius: 999, fontSize: 11.5, cursor: 'pointer', fontFamily: FONT,
        }}
      >
        <span style={{ width: 6, height: 6, borderRadius: '50%', background: c, flexShrink: 0 }} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName(n)}</span>
      </button>
    );
  };

  const tbtn = (active = false): React.CSSProperties => ({
    padding: '7px 11px',
    background: active ? hexToRgba(UI.accent, 0.16) : 'rgba(21,26,32,0.92)',
    color: active ? UI.accent : '#cfd8e3',
    border: `1px solid ${active ? hexToRgba(UI.accent, 0.7) : UI.border}`,
    borderRadius: 8,
    cursor: 'pointer',
    fontSize: 12.5,
    fontFamily: FONT,
    backdropFilter: 'blur(6px)',
  });

  /* ───── Панель справа: описание узла и связи ───── */

  const renderDetails = () => {
    const node = selected && tree ? tree.nodes.get(selected) : null;

    if (!tree || !node) {
      return (
        <div style={{ padding: 18, color: UI.muted, fontSize: 13, lineHeight: 1.6 }}>
          Кликните по узлу, чтобы увидеть описание, свойства и связи.
          <br />
          <br />
          Узлы с меткой <span style={{ color: '#cfd8e3' }}>▸</span> раскрываются кликом, точки это листья.
        </div>
      );
    }

    const info = node.isCategory ? GROUPS.folder : getInfo(node.group);
    const color = node.isCategory ? getInfo(node.group).bg : info.bg;
    const rows: [string, string][] = [];

    rows.push(['Тип', node.isCategory ? 'Папка' : info.title]);
    if (!node.isCategory) {
      rows.push(['Имя', stripPrefix(node.label)]);
      const prio = node.label.match(/prio:(\d+)/);
      if (node.group === 'mx' && prio) rows.push(['Приоритет', prio[1]]);
      const extra = node.description ?? node.title;
      if (extra) rows.push(['Описание', extra]);
    }
    if (node.details) Object.entries(node.details).forEach(([k, v]) => rows.push([k, String(v)]));

    const kids = tree.children.get(node.id) ?? [];
    const incoming = tree.parent.get(node.id);
    const hasKids = kids.length > 0;
    const isExpanded = expandedRef.current.has(node.id);

    return (
      <div style={{ padding: '14px 16px 24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <span style={{ width: 11, height: 11, borderRadius: '50%', background: color, flexShrink: 0, boxShadow: `0 0 10px ${hexToRgba(color, 0.7)}` }} />
          <div style={{ fontSize: 15, fontWeight: 600, wordBreak: 'break-all', flex: 1 }}>
            {node.isCategory ? node.label : stripPrefix(node.label)}
          </div>
          <button
            onClick={() => setSelected(null)}
            aria-label="Закрыть"
            style={{ background: 'none', border: 'none', color: UI.muted, cursor: 'pointer', fontSize: 18, lineHeight: 1 }}
          >
            ×
          </button>
        </div>

        <div style={{ margin: '12px 0 14px', color: '#aab6c4', fontSize: 12.5, lineHeight: 1.55 }}>{info.desc}</div>

        {hasKids && (
          <button onClick={() => handleNodeClick(node.id)} style={{ ...tbtn(), width: '100%', marginBottom: 14 }}>
            {isExpanded ? 'Свернуть ветку' : `Раскрыть (${kids.length})`}
          </button>
        )}

        <div style={{ border: `1px solid ${UI.border}`, borderRadius: 8, overflow: 'hidden' }}>
          {rows.map(([k, v], i) => (
            <div
              key={i}
              style={{
                display: 'grid', gridTemplateColumns: '38% 1fr', gap: 8, padding: '8px 10px', fontSize: 12.5,
                borderTop: i ? `1px solid ${UI.border}` : 'none', background: i % 2 ? 'transparent' : 'rgba(255,255,255,0.015)',
              }}
            >
              <div style={{ color: UI.muted }}>{k}</div>
              <div style={{ wordBreak: 'break-word', color: '#e6ebf2' }}>{v}</div>
            </div>
          ))}
        </div>

        <div style={{ margin: '18px 0 8px', fontSize: 12.5, color: UI.muted }}>
          <span style={{ color: '#fff', fontWeight: 600 }}>{kids.length + (incoming ? 1 : 0)}</span> связ{kids.length + (incoming ? 1 : 0) === 1 ? 'ь' : 'ей'}
        </div>

        <div style={{ display: 'grid', gap: 8 }}>
          {incoming && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
              {pill(incoming.from)}
              <span style={{ color: UI.muted }}>→ {incoming.label || 'содержит'} →</span>
              {pill(node.id)}
            </div>
          )}
          {kids.slice(0, 40).map((c) => (
            <div key={c.to} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
              {pill(node.id)}
              <span style={{ color: UI.muted }}>→ {c.label || 'содержит'} →</span>
              {pill(c.to)}
            </div>
          ))}
          {kids.length > 40 && <div style={{ color: UI.muted, fontSize: 12 }}>и ещё {kids.length - 40}</div>}
        </div>
      </div>
    );
  };

  /* ───── Строка статуса запроса ───── */

  const renderStatus = () => {
    if (status.kind === 'idle') return null;

    const cfg =
      status.kind === 'loading'
        ? { color: '#f2c94c', bg: '#26231a', border: '#4a4020' }
        : status.kind === 'ok'
        ? { color: '#4cd18a', bg: '#162219', border: '#24452f' }
        : { color: '#ff6b78', bg: '#2a171b', border: '#5a2a33' };

    let text: string;
    if (status.kind === 'loading') text = `Запрос отправлен, ждём ответ… ${elapsed.toFixed(1)} с`;
    else if (status.kind === 'ok') text = `Ответ за ${(status.ms / 1000).toFixed(1)} с · узлов: ${status.nodes} · ${status.at}`;
    else text = status.message;

    const failed = sources ? Object.entries(sources).filter(([, s]) => !s.ok) : [];

    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 9, padding: '6px 11px', fontSize: 12.5,
            background: cfg.bg, border: `1px solid ${cfg.border}`, borderRadius: 8, color: UI.text,
          }}
        >
          <span
            style={{
              width: 8, height: 8, borderRadius: '50%', background: cfg.color,
              animation: status.kind === 'loading' ? 'dnsPulse 1s infinite' : undefined,
            }}
          />
          <span>{text}</span>
          {status.kind === 'loading' && (
            <button
              onClick={cancelFetch}
              style={{ marginLeft: 4, padding: '1px 8px', background: 'transparent', color: '#d8d8e0', border: '1px solid #4a4a56', borderRadius: 5, cursor: 'pointer', fontSize: 12 }}
            >
              Отмена
            </button>
          )}
        </div>

        {sources &&
          Object.entries(sources).map(([name, s]) => (
            <div
              key={name}
              title={s.message}
              style={{
                padding: '5px 9px', fontSize: 12, borderRadius: 8,
                background: s.ok ? '#162219' : '#2a171b',
                border: `1px solid ${s.ok ? '#24452f' : '#5a2a33'}`,
                color: s.ok ? '#4cd18a' : '#ff6b78',
              }}
            >
              {s.ok ? '✓' : '✕'} {name}
              {s.ms !== undefined && s.ms > 0 && ` · ${(s.ms / 1000).toFixed(1)} с`}
              {!s.ok && s.message && ` · ${s.message}`}
            </div>
          ))}

        {failed.length > 0 && <span style={{ fontSize: 12, color: '#f2c94c' }}>Граф неполный: часть источников не ответила</span>}
      </div>
    );
  };

  /* ───────────── Разметка ───────────── */

  return (
    <div
      style={{
        height: '100vh', display: 'flex', flexDirection: 'column', background: UI.bg,
        color: UI.text, fontFamily: FONT, boxSizing: 'border-box',
      }}
    >
      <style>{`
        @keyframes dnsPulse { 0%,100% { opacity: 1 } 50% { opacity: .25 } }
        .dns-scroll::-webkit-scrollbar { width: 8px }
        .dns-scroll::-webkit-scrollbar-thumb { background: #2a323d; border-radius: 4px }
      `}</style>

      {/* Шапка */}
      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 14px',
          borderBottom: `1px solid ${UI.border}`, background: UI.panel,
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 15, marginRight: 6 }}>DNS Map</div>
        <input
          type="text"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fetchGraph()}
          placeholder="Домен, например github.com"
          style={{
            padding: '8px 11px', width: 250, borderRadius: 8, border: `1px solid ${UI.border}`,
            background: UI.panel2, color: '#fff', fontSize: 13.5, fontFamily: FONT, outline: 'none',
          }}
        />
        <button
          onClick={fetchGraph}
          disabled={loading}
          style={{
            padding: '8px 16px', background: UI.accent, color: '#fff', border: 'none', borderRadius: 8,
            cursor: loading ? 'wait' : 'pointer', fontWeight: 600, fontSize: 13.5, opacity: loading ? 0.7 : 1, fontFamily: FONT,
          }}
        >
          {loading ? 'Сканирование…' : 'Построить граф'}
        </button>
        {renderStatus()}
      </div>

      {/* Основная область: список | граф | детали */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {showLeft && (
          <div
            style={{
              width: 290, flexShrink: 0, display: 'flex', flexDirection: 'column',
              borderRight: `1px solid ${UI.border}`, background: UI.panel,
            }}
          >
            <div style={{ padding: 12, borderBottom: `1px solid ${UI.border}`, display: 'grid', gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                Объекты <span style={{ color: UI.muted, fontWeight: 400 }}>· {entities.length}</span>
              </div>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск по имени и описанию"
                style={{
                  padding: '7px 10px', borderRadius: 8, border: `1px solid ${UI.border}`,
                  background: UI.panel2, color: '#fff', fontSize: 12.5, fontFamily: FONT, outline: 'none',
                }}
              />
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                style={{
                  padding: '7px 8px', borderRadius: 8, border: `1px solid ${UI.border}`,
                  background: UI.panel2, color: '#e6ebf2', fontSize: 12.5, fontFamily: FONT,
                }}
              >
                <option value="">Все типы</option>
                {LEGEND_ORDER.filter((g) => g !== 'folder' && legend[g]).map((g) => (
                  <option key={g} value={g}>
                    {getInfo(g).title} ({legend[g]})
                  </option>
                ))}
              </select>
            </div>

            <div className="dns-scroll" style={{ flex: 1, overflowY: 'auto', padding: 6 }}>
              {!tree && <div style={{ padding: 12, color: UI.muted, fontSize: 12.5 }}>Постройте граф, и здесь появится список всех найденных объектов.</div>}
              {entities.slice(0, LIST_LIMIT).map((n) => {
                const c = getInfo(n.group).bg;
                const active = selected === n.id;
                return (
                  <button
                    key={n.id}
                    onClick={() => revealNode(n.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '7px 9px',
                      background: active ? UI.panel2 : 'transparent', border: 'none', borderRadius: 8,
                      color: '#dbe4ee', cursor: 'pointer', textAlign: 'left', fontSize: 12.5, fontFamily: FONT,
                    }}
                  >
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: c, flexShrink: 0 }} />
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {stripPrefix(n.label)}
                    </span>
                    <span
                      style={{
                        fontSize: 10.5, padding: '1px 7px', borderRadius: 999, flexShrink: 0,
                        background: hexToRgba(c, 0.16), color: c,
                      }}
                    >
                      {n.group}
                    </span>
                  </button>
                );
              })}
              {entities.length > LIST_LIMIT && (
                <div style={{ padding: 10, color: UI.muted, fontSize: 12 }}>
                  Показаны первые {LIST_LIMIT} из {entities.length}. Уточните поиск.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Холст */}
        <div style={{ flex: 1, minWidth: 0, position: 'relative', background: UI.canvas }}>
          <div ref={containerRef} style={{ position: 'absolute', inset: 0, cursor: 'grab' }} />

          {/* Панель инструментов */}
          <div style={{ position: 'absolute', top: 12, left: 12, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button style={tbtn(showLeft)} onClick={() => setShowLeft((v) => !v)} title="Список объектов">☰ Список</button>
            <button style={tbtn()} onClick={collapseAll} title="Свернуть всё до корня">Свернуть всё</button>
            <button style={tbtn()} onClick={expandAll} title="Раскрыть все ветки">Развернуть всё</button>
            <button style={tbtn()} onClick={fitAll} title="Вписать граф в экран">⤢ Вписать</button>
          </div>
          <div style={{ position: 'absolute', top: 12, right: 12, display: 'flex', gap: 6 }}>
            <button style={tbtn(mode === 'tree')} onClick={() => switchMode('tree')} title="Строгое дерево сверху вниз">Дерево</button>
            <button style={tbtn(mode === 'cloud')} onClick={() => switchMode('cloud')} title="Силовая раскладка: кластеры вокруг узлов">Облако</button>
            <button style={tbtn(showRight)} onClick={() => setShowRight((v) => !v)} title="Панель деталей">ⓘ Детали</button>
          </div>

          {/* Легенда с пояснениями */}
          {Object.keys(legend).length > 0 && (
            <div style={{ position: 'absolute', left: 12, bottom: 12, width: 270 }}>
              <button
                style={{ ...tbtn(showLegend), marginBottom: 6 }}
                onClick={() => setShowLegend((v) => !v)}
              >
                Легенда {showLegend ? '▾' : '▸'}
              </button>
              {showLegend && (
                <div
                  className="dns-scroll"
                  style={{
                    padding: 6, background: 'rgba(21,26,32,0.95)', border: `1px solid ${UI.border}`,
                    borderRadius: 10, fontSize: 12.5, maxHeight: '45vh', overflowY: 'auto',
                  }}
                >
                  {LEGEND_ORDER.filter((g) => legend[g]).map((group) => {
                    const info = getInfo(group);
                    const open = openLegend === group;
                    return (
                      <div key={group}>
                        <button
                          onClick={() => setOpenLegend(open ? null : group)}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '6px 8px',
                            background: open ? UI.panel2 : 'transparent', border: 'none', borderRadius: 6,
                            color: '#d8d8e0', cursor: 'pointer', textAlign: 'left', fontSize: 12.5, fontFamily: FONT,
                          }}
                        >
                          <span
                            style={{
                              width: 11, height: 11, borderRadius: '50%', flexShrink: 0,
                              background: group === 'folder' ? 'transparent' : info.bg,
                              border: group === 'folder' ? `2px dashed ${info.bg}` : 'none',
                            }}
                          />
                          <span>{info.title}</span>
                          <span style={{ marginLeft: 'auto', color: UI.muted }}>{legend[group]}</span>
                          <span style={{ color: UI.muted, width: 10 }}>{open ? '▾' : '▸'}</span>
                        </button>
                        {open && (
                          <div style={{ padding: '4px 10px 8px 30px', color: '#b4b4c0', lineHeight: 1.45 }}>{info.desc}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {stats.total > 0 && (
            <div
              style={{
                position: 'absolute', right: 12, bottom: 12, padding: '6px 10px', fontSize: 12,
                background: 'rgba(21,26,32,0.9)', border: `1px solid ${UI.border}`, borderRadius: 8, color: UI.muted,
              }}
            >
              Показано {stats.shown} из {stats.total}
            </div>
          )}
        </div>

        {showRight && (
          <div
            className="dns-scroll"
            style={{
              width: 330, flexShrink: 0, overflowY: 'auto', borderLeft: `1px solid ${UI.border}`, background: UI.panel,
            }}
          >
            {renderDetails()}
          </div>
        )}
      </div>
    </div>
  );
}