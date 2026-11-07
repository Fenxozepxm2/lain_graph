import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Network, DataSet } from 'vis-network/standalone';

/* ───────────── Типы данных с бэка ───────────── */

interface DNSNode {
  id: string;
  label: string;
  group: string;
  title?: string;
  description?: string;
  // необязательно: любые пары «название → значение», покажутся в панели справа
  details?: Record<string, string>;
}

interface DNSLink {
  source: string;
  target: string;
  label: string;
}

// необязательно: бэк может сообщить, какие источники ответили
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

/* ───────────── Типы узлов: цвета и объяснения ───────────── */

interface GroupInfo {
  bg: string;
  border: string;
  title: string;
  desc: string;
}

const GROUPS: Record<string, GroupInfo> = {
  root: {
    bg: '#ff4a4a', border: '#ff9a9a', title: 'Домен',
    desc: 'Исследуемый домен. От него расходятся все найденные DNS-записи: адреса, почта, серверы имён, сервисы и поддомены.',
  },
  ip: {
    bg: '#2e9e5b', border: '#6fe0a0', title: 'IP-адрес / подсеть',
    desc: 'Адрес из A/AAAA-записи или разрешённая подсеть из SPF. По адресам видно, где живёт инфраструктура: свой хостинг, облако или CDN.',
  },
  mx: {
    bg: '#2f80ed', border: '#7db1ff', title: 'Почтовый сервер (MX)',
    desc: 'Принимает входящую почту домена. Чем меньше приоритет (prio), тем раньше его пробуют. Показывает, на чём построена почта: Google, Microsoft или свой сервер.',
  },
  ns: {
    bg: '#8e44ad', border: '#c58be0', title: 'DNS-сервер (NS)',
    desc: 'Авторитетный сервер, который хранит все записи домена. Если все NS недоступны, домен перестаёт открываться. По ним видно DNS-провайдера: Route 53, NS1, Cloudflare.',
  },
  service: {
    bg: '#f2c94c', border: '#ffe9a0', title: 'Сторонний сервис',
    desc: 'Токен верификации из TXT-записи. Так сервис (Google, Stripe, Atlassian…) проверяет, что домен принадлежит вам. Это след того, какими сервисами пользуется компания.',
  },
  security: {
    bg: '#f2994a', border: '#ffc690', title: 'Политика безопасности',
    desc: 'SPF: список серверов, которым разрешено слать почту от имени домена. Защищает от подделки отправителя и показывает почтовых провайдеров и рассылочные сервисы.',
  },
  subdomain: {
    bg: '#14b8a6', border: '#6eeadb', title: 'Активный поддомен',
    desc: 'Поддомен из сертификатов (crt.sh), который сейчас резолвится. Показывает реальную поверхность: админки, API, тестовые стенды.',
  },
  stale: {
    bg: '#8a7f72', border: '#c2b8aa', title: 'Заброшенный поддомен',
    desc: 'Поддомен с истёкшим сертификатом или без DNS-ответа. Такие записи опасны: их можно перехватить (subdomain takeover), поэтому их стоит аудировать.',
  },
  domain: {
    bg: '#00a8b5', border: '#6fe3ec', title: 'Домен / CNAME',
    desc: 'Имя-ссылка на другое имя или доверенный домен (например, include из SPF). Часто указывает на CDN, облако или SaaS-платформу.',
  },
  folder: {
    bg: '#3a3a46', border: '#8a8a9a', title: 'Папка',
    desc: 'Объединяет много однотипных записей, чтобы не загромождать граф. Клик раскрывает содержимое, повторный клик сворачивает.',
  },
  default: {
    bg: '#7a7a7a', border: '#b0b0b0', title: 'Прочее',
    desc: 'Узел неизвестного типа.',
  },
};

const getInfo = (group: string): GroupInfo => GROUPS[group] ?? GROUPS.default;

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
};

/* ───────────── Настройки ───────────── */

const BUCKET_THRESHOLD = 5; // сколько одинаковых детей прячем в папку
const H_GAP = 18; // зазор между обычными соседями
const BRANCH_GAP = 56; // зазор рядом с «крупными» узлами (у которых раскрыты дети)
const V_GAP = 44; // зазор между родителем и первым рядом детей
const ROW_GAP = 16; // зазор между рядами детей
const ROW_MAX = 700; // ширина ряда листьев, дальше перенос на новый ряд
const ROW_MAX_BRANCH = 2600; // крупные ветки стоят рядом друг с другом, а не друг под другом
const SPRING_K = 0.085; // жёсткость пружины
const SPRING_DAMP = 0.78; // затухание (ближе к 1 больше пружинит)
const FLOAT_AMP = 1.6; // амплитуда лёгкого «дыхания» узлов, px
const FLOAT_MAX_NODES = 250; // при большем числе узлов дыхание отключается ради производительности
const LEAN = 0.12; // насколько родитель тянется за перетаскиваемым ребёнком
const LEAVE_MS = 450; // сколько узлы «уезжают» в родителя при сворачивании
const REQUEST_TIMEOUT_MS = 90_000;

/* ───────────── Хелперы ───────────── */

const stripPrefix = (s: string) =>
  s.replace(/^(MX|NS):\s*/, '').replace(/\s*\(prio:\d+\)\s*$/, '');

const shorten = (s: string, max = 20) => (s.length > max ? s.slice(0, max - 1) + '…' : s);

/* const nodeSize = (n: GraphNode) => (n.group === 'root' ? 28 : n.isCategory ? 20 : 15); */
const nodeSize = (n: GraphNode) => {
  if (n.group === 'root') return 30;
  if (n.isCategory && n.id.startsWith('folder:')) return 24;
  if (n.isCategory) return 18;

  return 15;
};

// Реальная ширина подписи, чтобы подписи не налезали друг на друга
let measureCtx: CanvasRenderingContext2D | null = null;
const textWidth = (text: string, size: number) => {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.6;
  measureCtx.font = `${size}px Inter, system-ui, sans-serif`;
  return measureCtx.measureText(text).width;
};

/* ───────────── Подготовка дерева ───────────── */

interface Tree {
  nodes: Map<string, GraphNode>;
  children: Map<string, ChildRef[]>;
  rootId: string;
}

interface FolderDefinition {
  id: string;
  label: string;
  description: string;
  matches: (node: GraphNode, edgeLabel: string) => boolean;
}

const ROOT_FOLDERS: FolderDefinition[] = [
  {
    id: 'folder:network',
    label: 'IP-адреса и сети',
    description: 'Адреса и подсети, связанные с исследуемым доменом.',
    matches: (n) => n.group === 'ip',
  },
  {
    id: 'folder:mail',
    label: 'Почтовая инфраструктура',
    description: 'MX-серверы и связанные с ними почтовые компоненты.',
    matches: (n) => n.group === 'mx' && !/доменная структура/i.test(n.label),
  },
  {
    id: 'folder:dns',
    label: 'DNS-инфраструктура',
    description: 'Авторитетные DNS-серверы и связанные доменные записи.',
    matches: (n) => n.group === 'ns',
  },
  {
    id: 'folder:services',
    label: 'Сторонние сервисы',
    description: 'Интеграции, TXT-токены и подтверждения владения доменом.',
    matches: (n) => n.group === 'service',
  },
  {
    id: 'folder:security',
    label: 'Безопасность',
    description: 'SPF и другие обнаруженные политики безопасности.',
    matches: (n) => n.group === 'security',
  },
  {
    id: 'folder:subdomains',
    label: 'Домены и поддомены',
    description: 'Связанные домены, CNAME и результаты обнаружения поддоменов.',
    matches: (n) =>
      n.group === 'domain' ||
      n.group === 'subdomain' ||
      n.group === 'stale' ||
      /доменная структура/i.test(n.label),
  },
];

const createFolderNode = (
  folder: FolderDefinition,
  count: number
): GraphNode => ({
  id: folder.id,
  label: `${folder.label} (${count})`,
  group: 'folder',
  description: folder.description,
  isCategory: true,
});

/* function buildTree(rawNodes: DNSNode[], rawLinks: DNSLink[]): Tree {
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
      // Если все дети одного типа (например, поддомены внутри папки), вложенная папка не нужна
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

  const root = rawNodes.find((n) => n.group === 'root') ?? rawNodes[0];
  return { nodes, children, rootId: root?.id ?? '' };
}
*/

function buildTree(rawNodes: DNSNode[], rawLinks: DNSLink[]): Tree {
  const nodes = new Map<string, GraphNode>();
  rawNodes.forEach((n) => nodes.set(n.id, { ...n }));

  const root = rawNodes.find((n) => n.group === 'root') ?? rawNodes[0];
  const rootId = root?.id ?? '';

  if (!rootId) {
    return {
      nodes,
      children: new Map(),
      rootId: '',
    };
  }

  const links = [...rawLinks];

  const rootLinks = links.filter((l) => l.source === rootId);
  const otherLinks = links.filter((l) => l.source !== rootId);

  const children = new Map<string, ChildRef[]>();
  const seen = new Set<string>();

  const addChild = (
    parent: string,
    child: string,
    label: string
  ) => {
    const key = `${parent}|${child}|${label}`;

    if (seen.has(key)) return;
    seen.add(key);

    if (!children.has(parent)) {
      children.set(parent, []);
    }

    children.get(parent)!.push({
      to: child,
      label,
    });
  };

  // Сначала классифицируем непосредственных детей корня.
  const buckets = new Map<string, DNSLink[]>();
  const ungrouped: DNSLink[] = [];

  for (const link of rootLinks) {
    const node = nodes.get(link.target);

    if (!node) continue;

    // Уже существующие папки от бэкенда сохраняем.
    if (
      node.group === 'folder' ||
      node.isCategory
    ) {
      ungrouped.push(link);
      continue;
    }

    const folder = ROOT_FOLDERS.find((item) =>
      item.matches(node, link.label)
    );

    if (!folder) {
      ungrouped.push(link);
      continue;
    }

    if (!buckets.has(folder.id)) {
      buckets.set(folder.id, []);
    }

    buckets.get(folder.id)!.push(link);
  }

  // Корень -> логическая папка -> исходные узлы.
  for (const folder of ROOT_FOLDERS) {
    const items = buckets.get(folder.id);

    if (!items?.length) continue;

    const folderNode = createFolderNode(folder, items.length);

    nodes.set(folder.id, folderNode);
    addChild(rootId, folder.id, '');

    for (const link of items) {
      addChild(folder.id, link.target, link.label);
    }
  }

  // Неизвестные узлы и существующие папки оставляем доступными.
  for (const link of ungrouped) {
    addChild(link.source, link.target, link.label);
  }

  // Восстанавливаем все связи внутри веток.
  for (const link of otherLinks) {
    if (
      nodes.has(link.source) &&
      nodes.has(link.target)
    ) {
      addChild(link.source, link.target, link.label);
    }
  }

  // Существующая автоматическая группировка больших веток.
  const rawChildren = new Map(children);
  children.clear();

  rawChildren.forEach((list, parent) => {
    const byLabel = new Map<string, ChildRef[]>();

    list.forEach((child) => {
      if (!byLabel.has(child.label)) {
        byLabel.set(child.label, []);
      }

      byLabel.get(child.label)!.push(child);
    });

    const result: ChildRef[] = [];

    byLabel.forEach((items, label) => {
      if (
        items.length >= BUCKET_THRESHOLD &&
        byLabel.size > 1
      ) {
        const catId = `cat:${parent}:${label}`;
        const group =
          nodes.get(items[0].to)?.group ?? 'default';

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

  return { nodes, children, rootId };
}

/* ───────────── Раскладка дерева ───────────── */

interface Box {
  w: number; // ширина узла вместе с подписью
  h: number; // высота узла вместе с подписью
  size: number; // радиус кружка
}

interface SimNode {
  id: string;
  parent?: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number; // целевая позиция из раскладки
  ty: number;
  ph: number; // фаза «дыхания»
  leaving?: boolean; // узел сворачивается и уезжает в родителя
  leaveAt?: number;
}

// Детерминированная раскладка сверху вниз. У каждого поддерева своя полоса, пересечений нет.
// Крупные ветки (с раскрытыми детьми) стоят рядом друг с другом, а листья переносятся рядами.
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

    // Если листьев много, они идут сеткой сверху, а крупные ветки отдельным рядом под ними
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
  const [selected, setSelected] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const networkRef = useRef<Network | null>(null);
  const rafRef = useRef<number | null>(null);
  const simMap = useRef<Map<string, SimNode>>(new Map());
  const draggingRef = useRef<Set<string>>(new Set());
  const abortRef = useRef<AbortController | null>(null);
  const treeRef = useRef<Tree | null>(null);
  const expandedRef = useRef<Set<string>>(new Set());
  const nodesDS = useRef(new DataSet<any>());
  const edgesDS = useRef(new DataSet<any>());

  /* Подпись узла */
  const labelFor = (id: string) => {
    const tree = treeRef.current!;
    const n = tree.nodes.get(id)!;
    const kids = tree.children.get(id)?.length ?? 0;
    const expanded = expandedRef.current.has(id);
    let label = shorten(n.isCategory ? n.label : stripPrefix(n.label), n.isCategory ? 24 : 20);
    if (kids > 0) label += expanded ? '\n▾' : `\n▸ ${kids}`;
    return label;
  };

  /* Размеры «коробки» узла (кружок + подпись) для раскладки */
  const dimsFor = (id: string): Box => {
    const n = treeRef.current!.nodes.get(id)!;
    const size = nodeSize(n);
    const fs = n.group === 'root' ? 16 : 12;
    const lines = labelFor(id).split('\n');
    const textW = Math.max(...lines.map((l) => textWidth(l, fs)));
    const labelH = lines.length * fs * 1.35;
    return { w: Math.max(textW, size * 2) + 12, h: size * 2 + labelH + 6, size };
  };

  /* Анимация: цепочка пружин. Дети едут за родителем с небольшим запаздыванием,
     поэтому ветка живёт как подвес, а не прибита к месту. */
  const step: () => void = useCallback(() => {
    const net = networkRef.current;
    if (!net) {
      rafRef.current = null;
      return;
    }
    const body = (net as any).body.nodes;
    const sm = simMap.current;
    const dragging = draggingRef.current;
    const now = performance.now();
    const floatOn = sm.size <= FLOAT_MAX_NODES;

    // Тянем узел, и родитель слегка наклоняется в ту же сторону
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

    // Map хранит родителей раньше детей, так что родитель уже обновлён к моменту ребёнка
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

    // Свернувшиеся узлы доехали до родителя: убираем их из графа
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
    if (rafRef.current == null) rafRef.current = requestAnimationFrame(step);
  }, [step]);

  /* Оформление одного узла: кружок, подпись снизу */
  const toVisNode = (id: string, pos?: { x: number; y: number }) => {
    const tree = treeRef.current!;
    const n = tree.nodes.get(id)!;
    const info = getInfo(n.group);
    

    const isMainFolder =
    n.isCategory && n.id.startsWith('folder:');

    const folderColors: Record<string, string> = {
      'folder:network': '#2e9e5b',
      'folder:mail': '#2f80ed',
      'folder:dns': '#8e44ad',
      'folder:services': '#d4a72c',
      'folder:security': '#f2994a',
      'folder:subdomains': '#00a8b5',
    };

    const folderColor = folderColors[n.id] ?? '#77778a';



    const expanded = expandedRef.current.has(id);
    const isRoot = n.group === 'root';

    return {
      id,
      label: labelFor(id),
      ...(pos ? { x: pos.x, y: pos.y } : {}),
      title: stripPrefix(n.label), // полное имя в тултипе при наведении
      shape: 'dot',
      size: nodeSize(n),
      borderWidth: n.isCategory ? 3 : expanded ? 4 : 2,
      shapeProperties: { borderDashes: n.isCategory ? [4, 3] : false },
      color: {
        background: isMainFolder
          ? '#1b1b24'
          : n.isCategory
            ? '#16161a'
            : info.bg,

        border: isMainFolder
          ? folderColor
          : n.isCategory
            ? info.bg
            : info.border,

        highlight: {
          background: '#24242d',
          border: '#ffffff',
        },

        hover: {
          background: '#24242d',
          border: '#ffffff',
        },
      },
    
      font: {
        color: '#e6e6ee',
        size: isRoot ? 16 : 12,
        face: 'Inter, system-ui, sans-serif',
        strokeWidth: 3,
        strokeColor: '#141418',
      },

      shadow: { enabled: true, color: 'rgba(0,0,0,0.5)', size: 8, x: 0, y: 2 },
    };

    
  };

  // Подписи на рёбрах убраны: при 100+ узлов они только мешают. Тип связи виден в тултипе.
  const toVisEdge = (e: { id: string; from: string; to: string; label: string }) => ({
    id: e.id,
    from: e.from,
    to: e.to,
    title: e.label || undefined,
    arrows: { to: { enabled: true, scaleFactor: 0.45 } },
    color: { color: '#3f3f4a', highlight: '#ffffff', hover: '#9a9aa8' },
    smooth: { enabled: true, type: 'cubicBezier', forceDirection: 'vertical', roundness: 0.55 },
    width: 1,
  });

  /* Синхронизация видимой части графа с состоянием expanded */
  const sync = useCallback(() => {
    const tree = treeRef.current;
    if (!tree || !tree.rootId) return;

    // BFS: родители обрабатываются раньше детей
    const visible: string[] = [tree.rootId];
    const seenIds = new Set<string>([tree.rootId]);
    const parentOf = new Map<string, string>();
    const visKids = new Map<string, string[]>();
    const edges = new Map<string, { id: string; from: string; to: string; label: string }>();

    for (let q = 0; q < visible.length; q++) {
      const id = visible[q];
      if (!expandedRef.current.has(id)) continue;
      const kidIds: string[] = [];
      (tree.children.get(id) ?? []).forEach((c) => {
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

    // Целевые позиции всех видимых узлов
    const boxCache = new Map<string, Box>();
    const box = (id: string) => {
      let b = boxCache.get(id);
      if (!b) {
        b = dimsFor(id);
        boxCache.set(id, b);
      }
      return b;
    };
    const target = computeLayout(tree.rootId, visKids, box);

    const nds = nodesDS.current;
    const eds = edgesDS.current;
    const sm = simMap.current;

    // Свёрнутые узлы не исчезают мгновенно, а уезжают в родителя (удалит их step)
    const now = performance.now();
    sm.forEach((s, id) => {
      if (seenIds.has(id)) return;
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

    const batch: any[] = [];
    visible.forEach((id) => {
      const t = target.get(id)!;
      let sn = sm.get(id);

      if (sn) {
        sn.tx = t.x;
        sn.ty = t.y;
        sn.leaving = false;
        sn.parent = parentOf.get(id);
        batch.push(toVisNode(id)); // позицию не трогаем: узел сам доедет до новой цели
        return;
      }

      // Новый узел появляется из родителя и «вылетает» на своё место
      const p = parentOf.get(id) ? sm.get(parentOf.get(id)!) : undefined;
      const x = p ? p.x + (Math.random() - 0.5) * 6 : t.x;
      const y = p ? p.y + 6 : t.y;
      sn = { id, parent: parentOf.get(id), x, y, vx: 0, vy: 0, tx: t.x, ty: t.y, ph: Math.random() * 6.283 };
      sm.set(id, sn);
      batch.push(toVisNode(id, { x, y }));
    });
    nds.update(batch);

    const existingEdges = new Set(eds.getIds() as string[]);
    eds.add([...edges.values()].filter((e) => !existingEdges.has(e.id)).map(toVisEdge));

    kick();

    const realShown = visible.filter((id) => !tree.nodes.get(id)?.isCategory).length;
    const realTotal = [...tree.nodes.values()].filter((n) => !n.isCategory).length;
    setStats({ shown: realShown, total: realTotal });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const collapse = (id: string) => {
    const tree = treeRef.current!;
    const visited = new Set<string>();
    const walk = (cur: string) => {
      if (visited.has(cur)) return;
      visited.add(cur);
      expandedRef.current.delete(cur);
      (tree.children.get(cur) ?? []).forEach((c) => walk(c.to));
    };
    walk(id);
  };

  const handleNodeClick = (id: string) => {
    const tree = treeRef.current;
    if (!tree) return;
    setSelected(id);
    if (!(tree.children.get(id)?.length)) return;

    if (expandedRef.current.has(id)) {
      collapse(id);
      sync();
    } else {
      expandedRef.current.add(id);
      sync();
    }
  };

  const fitAll = () =>
    networkRef.current?.fit({ animation: { duration: 450, easingFunction: 'easeInOutQuad' } });

  const collapseAll = () => {
    const tree = treeRef.current;
    if (!tree) return;
    expandedRef.current = new Set([tree.rootId]);
    sync();
  };

  const expandAll = () => {
    const tree = treeRef.current;
    if (!tree) return;
    tree.children.forEach((_, id) => expandedRef.current.add(id));
    sync();
  };

  /* Создание сети (один раз) */
  useEffect(() => {
    if (!containerRef.current) return;

    const network = new Network(
      containerRef.current,
      { nodes: nodesDS.current, edges: edgesDS.current },
      {
        autoResize: true,
        physics: { enabled: false }, // позиции считаем сами, vis только рисует
        interaction: { hover: true, dragNodes: true, tooltipDelay: 150, zoomView: true },
        nodes: {
          // при сильном отдалении подписи не рисуются, чтобы не превращаться в кашу
          scaling: { label: { enabled: false, drawThreshold: 9 } },
        },
      }
    );

    network.on('click', (params) => {
      if (params.nodes.length) handleNodeClick(params.nodes[0] as string);
      else setSelected(null);
    });

    // Перетаскивание: тянем узел вместе с веткой, после отпускания всё пружинит обратно
    network.on('dragStart', (params) => {
      (params.nodes as string[]).forEach((id) => draggingRef.current.add(id));
      kick();
    });
    network.on('dragEnd', (params) => {
      (params.nodes as string[]).forEach((id) => draggingRef.current.delete(id));
      kick();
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
      network.destroy();
      networkRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Таймер ожидания ответа */
  useEffect(() => {
    if (!loading) return;
    const t0 = performance.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed((performance.now() - t0) / 1000), 200);
    return () => clearInterval(id);
  }, [loading]);

  /* Загрузка данных */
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

      const tree = buildTree(data.nodes, data.links);
      treeRef.current = tree;

      const counts: Record<string, number> = {};
      tree.nodes.forEach((n) => {
        const key = n.isCategory ? 'folder' : n.group;
        counts[key] = (counts[key] ?? 0) + 1;
      });
      setLegend(counts);
      setSelected(null);
      setOpenLegend(null);
      setSources(data.meta?.sources ?? null);

      nodesDS.current.clear();
      edgesDS.current.clear();
      simMap.current.clear();
      draggingRef.current.clear();
      expandedRef.current = new Set([tree.rootId]);
      sync();
      setTimeout(fitAll, 900);

      setStatus({
        kind: 'ok',
        ms: performance.now() - t0,
        nodes: [...tree.nodes.values()].filter((n) => !n.isCategory).length,
        at: new Date().toLocaleTimeString('ru-RU'),
      });
    } catch (e: any) {
      console.error('Ошибка загрузки графа:', e);
      let message: string;
      if (e?.name === 'AbortError') {
        message = timedOut
          ? `Бэкенд не ответил за ${REQUEST_TIMEOUT_MS / 1000} с. Обычно виноват медленный crt.sh или долгий резолв поддоменов.`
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

  /* ───────────── Панель с описанием выбранного узла ───────────── */

  const renderDetails = () => {
    const tree = treeRef.current;
    const node = selected && tree ? tree.nodes.get(selected) : null;
    if (!tree || !node) return null;

    const info = node.isCategory ? GROUPS.folder : getInfo(node.group);
    const rows: [string, string][] = [];

    if (!node.isCategory) {
      rows.push(['Имя', stripPrefix(node.label)]);
      const prio = node.label.match(/prio:(\d+)/);
      if (node.group === 'mx' && prio) rows.push(['Приоритет', prio[1]]);
      const extra = node.description ?? node.title;
      if (extra) rows.push(['Описание', extra]);
    }

    const kids = (tree.children.get(node.id) ?? [])
      .map((c) => tree.nodes.get(c.to))
      .filter(Boolean) as GraphNode[];
    const byGroup = new Map<string, string[]>();
    kids.forEach((k) => {
      const key = k.isCategory ? 'folder' : k.group;
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key)!.push(stripPrefix(k.label));
    });
    byGroup.forEach((names, key) => {
      const shown = names.slice(0, 8).join(', ');
      const more = names.length > 8 ? ` и ещё ${names.length - 8}` : '';
      rows.push([getInfo(key).title, shown + more]);
    });

    if (node.details) Object.entries(node.details).forEach(([k, v]) => rows.push([k, String(v)]));

    return (
      <div
        style={{
          position: 'absolute', top: 14, right: 14, width: 310, maxHeight: '62%', overflowY: 'auto',
          padding: '12px 14px', background: 'rgba(20,20,24,0.94)', border: '1px solid #2f2f38',
          borderRadius: 10, fontSize: 13, lineHeight: 1.45,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <span style={{ width: 12, height: 12, borderRadius: '50%', background: info.bg, border: `2px solid ${info.border}`, flexShrink: 0 }} />
          <strong>{node.isCategory ? node.label : info.title}</strong>
          <button
            onClick={() => setSelected(null)}
            aria-label="Закрыть"
            style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#8c8c9a', cursor: 'pointer', fontSize: 16 }}
          >
            ×
          </button>
        </div>
        <div style={{ color: '#b4b4c0', marginBottom: 10 }}>{info.desc}</div>
        {rows.map(([k, v], i) => (
          <div key={i} style={{ marginTop: 6 }}>
            <div style={{ color: '#80808c', fontSize: 12 }}>{k}</div>
            <div style={{ wordBreak: 'break-all' }}>{v}</div>
          </div>
        ))}
      </div>
    );
  };

  /* ───────────── Строка статуса запроса ───────────── */

  const renderStatus = () => {
    if (status.kind === 'idle') return null;

    const cfg =
      status.kind === 'loading'
        ? { color: '#f2c94c', bg: '#26231a', border: '#4a4020' }
        : status.kind === 'ok'
        ? { color: '#4cd18a', bg: '#162219', border: '#24452f' }
        : { color: '#ff6b78', bg: '#2a171b', border: '#5a2a33' };

    let text: string;
    if (status.kind === 'loading') {
      text = `Запрос отправлен, ждём ответ… ${elapsed.toFixed(1)} с`;
    } else if (status.kind === 'ok') {
      text = `Ответ получен за ${(status.ms / 1000).toFixed(1)} с · узлов: ${status.nodes} · ${status.at}`;
    } else {
      text = status.message;
    }

    const failed = sources ? Object.entries(sources).filter(([, s]) => !s.ok) : [];

    return (
      <div style={{ marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 9, padding: '7px 12px', fontSize: 13,
            background: cfg.bg, border: `1px solid ${cfg.border}`, borderRadius: 8, color: '#e6e6ee',
          }}
        >
          <span
            style={{
              width: 9, height: 9, borderRadius: '50%', background: cfg.color,
              animation: status.kind === 'loading' ? 'dnsPulse 1s infinite' : undefined,
            }}
          />
          <span>{text}</span>
          {status.kind === 'loading' && (
            <button
              onClick={cancelFetch}
              style={{ marginLeft: 6, padding: '2px 8px', background: 'transparent', color: '#d8d8e0', border: '1px solid #4a4a56', borderRadius: 5, cursor: 'pointer', fontSize: 12 }}
            >
              Отмена
            </button>
          )}
        </div>

        {/* Статус источников, если бэкенд прислал meta.sources */}
        {sources &&
          Object.entries(sources).map(([name, s]) => (
            <div
              key={name}
              title={s.message}
              style={{
                padding: '6px 10px', fontSize: 12, borderRadius: 8,
                background: s.ok ? '#162219' : '#2a171b',
                border: `1px solid ${s.ok ? '#24452f' : '#5a2a33'}`,
                color: s.ok ? '#4cd18a' : '#ff6b78',
              }}
            >
              {s.ok ? '✓' : '✕'} {name}
              {s.ms !== undefined && ` · ${(s.ms / 1000).toFixed(1)} с`}
              {!s.ok && s.message && ` · ${s.message}`}
            </div>
          ))}

        {failed.length > 0 && (
          <span style={{ fontSize: 12, color: '#f2c94c' }}>Граф неполный: часть источников не ответила</span>
        )}
      </div>
    );
  };

  /* ───────────── Разметка ───────────── */

  const btn: React.CSSProperties = {
    padding: '8px 14px', background: '#26262d', color: '#d8d8e0',
    border: '1px solid #3a3a44', borderRadius: 6, cursor: 'pointer', fontSize: 13,
  };

  const legendOrder = ['root', 'ip', 'mx', 'ns', 'service', 'security', 'subdomain', 'stale', 'domain', 'folder', 'default'];

  return (
    <div
      style={{
        padding: 20, fontFamily: 'Inter, system-ui, sans-serif', background: '#101013',
        color: '#fff', minHeight: '100vh', boxSizing: 'border-box',
      }}
    >
      <style>{`@keyframes dnsPulse { 0%,100% { opacity: 1 } 50% { opacity: .25 } }`}</style>

      <h2 style={{ margin: '0 0 16px', fontWeight: 600 }}>Карта DNS-инфраструктуры</h2>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <input
          type="text"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fetchGraph()}
          placeholder="Введите домен, например github.com"
          style={{
            padding: '9px 12px', width: 270, borderRadius: 6, border: '1px solid #3a3a44',
            background: '#1b1b21', color: '#fff', fontSize: 14,
          }}
        />
        <button
          onClick={fetchGraph}
          disabled={loading}
          style={{
            padding: '9px 18px', background: '#ff3b4a', color: '#fff', border: 'none',
            borderRadius: 6, cursor: loading ? 'wait' : 'pointer', fontWeight: 600, fontSize: 14,
            opacity: loading ? 0.7 : 1,
          }}
        >
          {loading ? 'Сканирование…' : 'Построить граф'}
        </button>

        <span style={{ flex: 1 }} />

        <button style={btn} onClick={collapseAll}>Свернуть всё</button>
        <button style={btn} onClick={expandAll}>Развернуть всё</button>
        <button style={btn} onClick={fitAll}>Вписать в экран</button>
      </div>

      {renderStatus()}

      <div style={{ position: 'relative' }}>
        <div
          ref={containerRef}
          style={{
            height: '74vh', border: '1px solid #2a2a32', borderRadius: 10,
            background: 'radial-gradient(circle at 50% 20%, #1c1c22 0%, #141418 70%)',
            cursor: 'grab',
          }}
        />

        {Object.keys(legend).length > 0 && (
          <div
            style={{
              position: 'absolute', left: 14, bottom: 14, width: 270, padding: 6,
              background: 'rgba(20,20,24,0.94)', border: '1px solid #2f2f38',
              borderRadius: 10, fontSize: 12.5, maxHeight: '55%', overflowY: 'auto',
            }}
          >
            {legendOrder.filter((g) => legend[g]).map((group) => {
              const info = getInfo(group);
              const open = openLegend === group;
              return (
                <div key={group}>
                  <button
                    onClick={() => setOpenLegend(open ? null : group)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '6px 8px',
                      background: open ? '#26262d' : 'transparent', border: 'none', borderRadius: 6,
                      color: '#d8d8e0', cursor: 'pointer', textAlign: 'left', fontSize: 12.5,
                    }}
                  >
                    <span
                      style={{
                        width: 13, height: 13, borderRadius: '50%', flexShrink: 0,
                        background: group === 'folder' ? '#16161a' : info.bg,
                        border: group === 'folder' ? `2px dashed ${info.border}` : `2px solid ${info.border}`,
                      }}
                    />
                    <span>{info.title}</span>
                    <span style={{ marginLeft: 'auto', color: '#80808c' }}>{legend[group]}</span>
                    <span style={{ color: '#80808c', width: 10 }}>{open ? '▾' : '▸'}</span>
                  </button>
                  {open && (
                    <div style={{ padding: '4px 10px 8px 30px', color: '#b4b4c0', lineHeight: 1.45 }}>
                      {info.desc}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {renderDetails()}

        {stats.total > 0 && (
          <div
            style={{
              position: 'absolute', right: 14, bottom: 14, padding: '8px 12px',
              background: 'rgba(20,20,24,0.88)', border: '1px solid #2f2f38', borderRadius: 8,
              fontSize: 12, color: '#a8a8b4', textAlign: 'right', lineHeight: 1.5,
            }}
          >
            Клик по узлу с ▸ раскрывает ветку, с ▾ сворачивает
            <br />
            Ветку можно таскать за узел, она вернётся на место
            <br />
            Показано {stats.shown} из {stats.total}
          </div>
        )}
      </div>
    </div>
  );
}