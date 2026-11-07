
import React, { useEffect, useMemo, useRef, useState } from "react";
import * as d3 from "d3";
import {
  Search,
  X,
  Network,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Trash2,
  Copy,
  ChevronRight,
} from "lucide-react";


import { fetchDNSGraph } from "../api/graph";
import type { GraphResponse } from "../types/graph";


/* ───────────────────────── Types ───────────────────────── */

type NodeId = string;

interface BackendNode {
  id: string;
  label?: string;
  group?: string;
  title?: string;
  description?: string;
  [key: string]: unknown;
}

interface BackendLink {
  source: string;
  target: string;
  label?: string;
  [key: string]: unknown;
}

interface BackendGraphResponse {
  nodes: BackendNode[];
  links: BackendLink[];
  meta?: Record<string, unknown>;
}

interface GraphNode extends d3.SimulationNodeDatum {
  id: NodeId;
  label: string;
  group: string;
  title?: string;
  description?: string;
  properties: Record<string, unknown>;
}

interface GraphLink extends d3.SimulationLinkDatum<GraphNode> {
  source: string | GraphNode;
  target: string | GraphNode;
  label: string;
  properties: Record<string, unknown>;
}

interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

interface GraphApi {
  fit: () => void;
  zoom: (factor: number) => void;
}

interface AppProps {
  data: BackendGraphResponse;
}

/* ───────────────────────── Helpers ───────────────────────── */

const COLORS: Record<string, string> = {
  stale: "#e59a57",
  active: "#3ee6b0",
  ip: "#4aa8ff",
  domain: "#3ee6b0",
  asn: "#b18cff",
  prefix: "#e5c15b",
  geo: "#6db9ff",
};

const getColor = (group: string): string =>
  COLORS[group.toLowerCase()] ?? "#9ca3af";

const getId = (
  value: string | GraphNode | d3.SimulationNodeDatum
): string => {
  return typeof value === "string"
    ? value
    : "id" in value && typeof value.id === "string"
      ? value.id
      : "";
};

/**
 * Преобразует ответ API в модель, удобную для D3.
 *
 * Важно:
 * - не предполагает конкретных типов узлов;
 * - не предполагает конкретных типов связей;
 * - добавляет отсутствующие узлы, встречающиеся в links;
 * - сохраняет дополнительные поля API в properties.
 */
function normalizeGraph(response: BackendGraphResponse): GraphData {
  const nodeMap = new Map<string, GraphNode>();

  for (const raw of response.nodes ?? []) {
    if (!raw.id) continue;

    const {
      id,
      label,
      group,
      title,
      description,
      ...properties
    } = raw;

    nodeMap.set(id, {
      id,
      label: label ?? id,
      group: group ?? "unknown",
      title,
      description,
      properties,
    });
  }

  const links: GraphLink[] = [];

  for (const raw of response.links ?? []) {
    if (!raw.source || !raw.target) continue;

    // Некоторые endpoints могут отсутствовать в nodes.
    for (const id of [raw.source, raw.target]) {
      if (!nodeMap.has(id)) {
        nodeMap.set(id, {
          id,
          label: id,
          group: "unknown",
          properties: {},
        });
      }
    }

    const { source, target, label, ...properties } = raw;

    links.push({
      source,
      target,
      label: label ?? "RELATED",
      properties,
    });
  }

  return {
    nodes: [...nodeMap.values()],
    links,
  };
}

/* ───────────────────────── Graph ───────────────────────── */

interface GraphCanvasProps {
  graph: GraphData;
  selectedId: string | null;
  onSelect: (id: string) => void;
  apiRef: React.MutableRefObject<GraphApi | null>;
}

function GraphCanvas({
  graph,
  selectedId,
  onSelect,
  apiRef,
}: GraphCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const simulationRef =
    useRef<d3.Simulation<GraphNode, GraphLink> | null>(null);

  const transformRef = useRef<d3.ZoomTransform>(d3.zoomIdentity);

  useEffect(() => {
    const svgElement = svgRef.current;
    if (!svgElement) return;

    const svg = d3.select(svgElement);
    svg.selectAll("*").remove();

    const width = svgElement.clientWidth || 1000;
    const height = svgElement.clientHeight || 700;

    const root = svg.append("g").attr("class", "viewport");

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.08, 5])
      .on("zoom", (event) => {
        transformRef.current = event.transform;
        root.attr("transform", event.transform.toString());
      });

    svg.call(zoom);

    const linksLayer = root.append("g");
    const nodesLayer = root.append("g");

    const linkElements = linksLayer
      .selectAll<SVGLineElement, GraphLink>("line")
      .data(graph.links)
      .join("line")
      .attr("stroke", "#64748b")
      .attr("stroke-opacity", 0.38)
      .attr("stroke-width", 1.2);

    const linkLabels = linksLayer
      .selectAll<SVGTextElement, GraphLink>("text")
      .data(graph.links)
      .join("text")
      .text((d) => d.label)
      .attr("font-size", 9)
      .attr("fill", "#8b95a5")
      .attr("text-anchor", "middle")
      .attr("pointer-events", "none");

    const nodeGroups = nodesLayer
      .selectAll<SVGGElement, GraphNode>("g")
      .data(graph.nodes, (d) => d.id)
      .join("g")
      .style("cursor", "pointer")
      .on("click", (_event, d) => onSelect(d.id))
      .call(
        d3
          .drag<SVGGElement, GraphNode>()
          .on("start", (event, d) => {
            const simulation = simulationRef.current;
            if (!event.active) simulation?.alphaTarget(0.25).restart();
            d.fx = d.x;
            d.fy = d.y;
          })
          .on("drag", (event, d) => {
            d.fx = event.x;
            d.fy = event.y;
          })
          .on("end", (event, d) => {
            const simulation = simulationRef.current;
            if (!event.active) simulation?.alphaTarget(0);
            d.fx = null;
            d.fy = null;
          })
      );

    nodeGroups
      .append("circle")
      .attr("r", (d) => (d.group === "unknown" ? 5 : 7))
      .attr("fill", (d) => getColor(d.group))
      .attr("stroke", "#121214")
      .attr("stroke-width", 1.5);

    nodeGroups
      .append("text")
      .text((d) => d.label)
      .attr("x", 11)
      .attr("y", 4)
      .attr("font-size", 10)
      .attr("fill", "#cbd5e1")
      .attr("pointer-events", "none");

    const simulation = d3
      .forceSimulation<GraphNode>(graph.nodes)
      .force(
        "link",
        d3
          .forceLink<GraphNode, GraphLink>(graph.links)
          .id((d) => d.id)
          .distance(90)
          .strength(0.35)
      )
      .force("charge", d3.forceManyBody<GraphNode>().strength(-180))
      .force(
        "collide",
        d3.forceCollide<GraphNode>().radius(18)
      )
      .force("center", d3.forceCenter(width / 2, height / 2))
      .alphaDecay(0.025);

    simulationRef.current = simulation;

    simulation.on("tick", () => {
      linkElements
        .attr("x1", (d) => (d.source as GraphNode).x ?? 0)
        .attr("y1", (d) => (d.source as GraphNode).y ?? 0)
        .attr("x2", (d) => (d.target as GraphNode).x ?? 0)
        .attr("y2", (d) => (d.target as GraphNode).y ?? 0);

      linkLabels
        .attr(
          "x",
          (d) =>
            (((d.source as GraphNode).x ?? 0) +
              ((d.target as GraphNode).x ?? 0)) /
            2
        )
        .attr(
          "y",
          (d) =>
            (((d.source as GraphNode).y ?? 0) +
              ((d.target as GraphNode).y ?? 0)) /
            2
        );

      nodeGroups.attr(
        "transform",
        (d) => `translate(${d.x ?? 0},${d.y ?? 0})`
      );
    });

    apiRef.current = {
      fit: () => {
        const bounds = root.node()?.getBBox();
        if (!bounds || !bounds.width || !bounds.height) return;

        const scale = Math.min(
          0.9,
          width / (bounds.width + 100),
          height / (bounds.height + 100)
        );

        const x = width / 2 - (bounds.x + bounds.width / 2) * scale;
        const y = height / 2 - (bounds.y + bounds.height / 2) * scale;

        svg
          .transition()
          .duration(450)
          .call(
            zoom.transform,
            d3.zoomIdentity.translate(x, y).scale(scale)
          );
      },
      zoom: (factor: number) => {
        svg
          .transition()
          .duration(180)
          .call(zoom.scaleBy, factor);
      },
    };

    return () => {
      simulation.stop();
      simulationRef.current = null;
      apiRef.current = null;
    };
  }, [graph, onSelect, apiRef]);

  // Подсветка выбранного узла и его непосредственных соседей.
  useEffect(() => {
    const svg = d3.select(svgRef.current);
    const graphNodes = graph.nodes;
    const graphLinks = graph.links;

    const neighbors = new Set<string>();

    if (selectedId) {
      for (const link of graphLinks) {
        const source = getId(link.source);
        const target = getId(link.target);

        if (source === selectedId) neighbors.add(target);
        if (target === selectedId) neighbors.add(source);
      }
    }

    svg
      .selectAll<SVGGElement, GraphNode>("g.viewport g g")
      .attr("opacity", (d) => {
        if (!selectedId) return 1;
        return d.id === selectedId || neighbors.has(d.id) ? 1 : 0.2;
      });

    svg
      .selectAll<SVGGElement, GraphNode>("g.viewport g g")
      .select("circle")
      .attr("stroke", (d) =>
        d.id === selectedId ? "#ff9a64" : "#121214"
      )
      .attr("stroke-width", (d) => (d.id === selectedId ? 3 : 1.5));
  }, [selectedId, graph]);

  return (
    <svg
      ref={svgRef}
      className="h-full w-full"
      style={{ background: "#121214", touchAction: "none" }}
    />
  );
}

/* ───────────────────────── App ───────────────────────── */

export default function App({ data }: AppProps) {
  const [graphData, setGraphData] = useState<GraphResponse | null>(null);
  const [domain, setDomain] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleScan() {
    if (!domain.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchDNSGraph(domain.trim());
      setGraphData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Неизвестная ошибка");
    } finally {
      setLoading(false);
    }
  }

  // Обновленный вызов, учитывающий бэкенд-данные
  // Стало:
  const graph = useMemo(() => normalizeGraph((graphData || data) as BackendGraphResponse), [data, graphData]);


  const [selectedId, setSelectedId] = useState<string | null>(
    graph.nodes[0]?.id ?? null
  );
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<string>("all");

  const apiRef = useRef<GraphApi | null>(null);


  // Если пришёл новый результат сканирования — выбираем первый узел,
  // только если прежний выбранный узел больше не существует.
  useEffect(() => {
    if (
      selectedId &&
      !graph.nodes.some((node) => node.id === selectedId)
    ) {
      setSelectedId(graph.nodes[0]?.id ?? null);
    }
  }, [graph, selectedId]);

  const groups = useMemo(
    () => [...new Set(graph.nodes.map((node) => node.group))].sort(),
    [graph]
  );

  const filteredNodes = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return graph.nodes.filter((node) => {
      const matchesQuery =
        !normalizedQuery ||
        node.label.toLowerCase().includes(normalizedQuery) ||
        node.id.toLowerCase().includes(normalizedQuery) ||
        node.group.toLowerCase().includes(normalizedQuery);

      const matchesGroup =
        groupFilter === "all" || node.group === groupFilter;

      return matchesQuery && matchesGroup;
    });
  }, [graph, query, groupFilter]);

  const selectedNode = selectedId
    ? graph.nodes.find((node) => node.id === selectedId) ?? null
    : null;

  const relatedLinks = useMemo(() => {
    if (!selectedId) return [];

    return graph.links.filter(
      (link) =>
        getId(link.source) === selectedId ||
        getId(link.target) === selectedId
    );
  }, [graph, selectedId]);

  const relatedNodes = useMemo(() => {
    if (!selectedId) return [];

    const ids = new Set<string>();

    for (const link of relatedLinks) {
      const source = getId(link.source);
      const target = getId(link.target);

      if (source !== selectedId) ids.add(source);
      if (target !== selectedId) ids.add(target);
    }

    return [...ids]
      .map((id) => graph.nodes.find((node) => node.id === id))
      .filter((node): node is GraphNode => Boolean(node));
  }, [graph, relatedLinks, selectedId]);

  const copyValue = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch (error) {
      console.error("Clipboard error:", error);
    }
  };

  const removeNode = (id: string) => {
    // В этом варианте данные API не мутируются.
    // Удаление лучше реализовать как локальное состояние графа,
    // если оно действительно требуется в интерфейсе.
    console.info("Удаление узла:", id);
  };

  return (
    <div
      className="flex h-screen w-full overflow-hidden text-slate-200"
      style={{ background: "#121214", fontFamily: "monospace" }}
    >
      {/* Левая панель */}
      <aside
        className="flex w-[300px] shrink-0 flex-col border-r border-slate-800"
        style={{ background: "#18181c" }}
      >
        <div className="flex items-center gap-2 border-b border-slate-800 p-3">
          <Network size={17} color="#c4673a" />
          <span className="font-semibold">LAIN / Entities</span>
          <span className="ml-auto text-xs text-slate-500">
            {graph.nodes.length}
          </span>
        </div>

        <div className="flex items-center gap-2 border-b border-slate-800 p-3">
          <Search size={14} className="shrink-0 text-slate-500" />
          <input
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="example.com"
          />

          <button onClick={handleScan} disabled={loading}>
            {loading ? "Сканирование..." : "Сканировать"}
          </button>
        </div>

        <div className="border-b border-slate-800 p-3">
          <label className="mb-2 block text-[10px] uppercase text-slate-500">
            Тип сущности
          </label>
          <select
            value={groupFilter}
            onChange={(event) => setGroupFilter(event.target.value)}
            className="w-full rounded-md border border-slate-700 p-2 text-xs outline-none"
            style={{ background: "#1f1f25" }}
          >
            <option value="all">Все группы</option>
            {groups.map((group) => (
              <option key={group} value={group}>
                {group}
              </option>
            ))}
          </select>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {filteredNodes.map((node) => {
            const active = selectedId === node.id;

            return (
              <button
                key={node.id}
                onClick={() => setSelectedId(node.id)}
                className="flex w-full items-center gap-2 border-b border-slate-800/70 px-3 py-2.5 text-left"
                style={{
                  background: active ? "#25252c" : "transparent",
                  boxShadow: active
                    ? "inset 2px 0 #c4673a"
                    : "none",
                }}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: getColor(node.group) }}
                />
                <span className="min-w-0 flex-1 truncate text-xs">
                  {node.label}
                </span>
                <span className="max-w-[75px] truncate rounded px-1.5 py-0.5 text-[9px] text-slate-400"
                  style={{ background: "#303039" }}
                >
                  {node.group}
                </span>
              </button>
            );
          })}

          {filteredNodes.length === 0 && (
            <div className="p-4 text-xs text-slate-500">
              Ничего не найдено.
            </div>
          )}
        </div>
      </aside>

      {/* Центральный граф */}
      <main className="relative min-w-0 flex-1">
        <GraphCanvas
          graph={graph}
          selectedId={selectedId}
          onSelect={setSelectedId}
          apiRef={apiRef}
        />

        <div className="absolute left-3 top-3 flex gap-1.5">
          <button
            className="rounded-md border border-slate-700 p-2"
            style={{ background: "#18181c" }}
            onClick={() => apiRef.current?.zoom(1.3)}
            title="Приблизить"
          >
            <ZoomIn size={15} />
          </button>
          <button
            className="rounded-md border border-slate-700 p-2"
            style={{ background: "#18181c" }}
            onClick={() => apiRef.current?.zoom(0.77)}
            title="Отдалить"
          >
            <ZoomOut size={15} />
          </button>
          <button
            className="rounded-md border border-slate-700 p-2"
            style={{ background: "#18181c" }}
            onClick={() => apiRef.current?.fit()}
            title="Вписать граф"
          >
            <Maximize2 size={15} />
          </button>
        </div>

        <div
          className="absolute bottom-3 left-3 rounded-md border border-slate-800 px-3 py-2 text-[10px] text-slate-400"
          style={{ background: "#18181ce8" }}
        >
          {graph.nodes.length} nodes · {graph.links.length} relations
        </div>
      </main>

      {/* Правая панель */}
      <aside
        className="flex w-[340px] shrink-0 flex-col border-l border-slate-800"
        style={{ background: "#18181c" }}
      >
        {!selectedNode ? (
          <div className="p-5 text-xs text-slate-500">
            Выбери сущность в списке или на графе.
          </div>
        ) : (
          <>
            <div className="border-b border-slate-800 p-4">
              <div className="mb-2 flex items-center gap-2">
                <span
                  className="rounded px-2 py-1 text-[10px]"
                  style={{
                    color: getColor(selectedNode.group),
                    background: `${getColor(selectedNode.group)}20`,
                  }}
                >
                  {selectedNode.group}
                </span>
                <button
                  className="ml-auto text-slate-500 hover:text-white"
                  title="Копировать ID"
                  onClick={() => copyValue(selectedNode.id)}
                >
                  <Copy size={14} />
                </button>
                <button
                  className="text-slate-500 hover:text-red-400"
                  title="Удалить из интерфейса"
                  onClick={() => removeNode(selectedNode.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>

              <h2 className="break-all text-sm font-semibold text-white">
                {selectedNode.label}
              </h2>

              <p className="mt-2 break-all text-[10px] text-slate-500">
                {selectedNode.id}
              </p>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {/* Описание */}
              {(selectedNode.title || selectedNode.description) && (
                <section className="border-b border-slate-800 p-4">
                  <h3 className="mb-2 text-[10px] uppercase tracking-wider text-slate-500">
                    Описание
                  </h3>

                  {selectedNode.title && (
                    <p className="text-xs leading-relaxed text-slate-200">
                      {selectedNode.title}
                    </p>
                  )}

                  {selectedNode.description &&
                    selectedNode.description !== selectedNode.title && (
                      <p className="mt-2 text-xs leading-relaxed text-slate-400">
                        {selectedNode.description}
                      </p>
                    )}
                </section>
              )}

              {/* Дополнительные свойства */}
              <section className="border-b border-slate-800 p-4">
                <h3 className="mb-2 text-[10px] uppercase tracking-wider text-slate-500">
                  Свойства
                </h3>

                {Object.entries(selectedNode.properties).length === 0 ? (
                  <p className="text-xs text-slate-600">
                    Дополнительных свойств нет.
                  </p>
                ) : (
                  Object.entries(selectedNode.properties).map(([key, value]) => (
                    <div
                      key={key}
                      className="flex items-start gap-3 border-b border-slate-800/70 py-2 last:border-0"
                    >
                      <span className="w-1/3 shrink-0 text-[10px] text-slate-500">
                        {key}
                      </span>
                      <span className="min-w-0 flex-1 break-all text-[10px] text-slate-300">
                        {typeof value === "object"
                          ? JSON.stringify(value)
                          : String(value ?? "N/A")}
                      </span>
                    </div>
                  ))
                )}
              </section>

              {/* Связанные узлы */}
              <section className="border-b border-slate-800 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-[10px] uppercase tracking-wider text-slate-500">
                    Связанные сущности
                  </h3>
                  <span className="text-[10px] text-slate-500">
                    {relatedNodes.length}
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  {relatedNodes.map((node) => (
                    <button
                      key={node.id}
                      onClick={() => setSelectedId(node.id)}
                      className="flex min-w-0 items-center gap-2 rounded-md p-2 text-left hover:bg-white/5"
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ background: getColor(node.group) }}
                      />
                      <span className="min-w-0 flex-1 truncate text-[10px]">
                        {node.label}
                      </span>
                      <ChevronRight
                        size={12}
                        className="shrink-0 text-slate-600"
                      />
                    </button>
                  ))}

                  {relatedNodes.length === 0 && (
                    <p className="text-xs text-slate-600">
                      Связанных сущностей нет.
                    </p>
                  )}
                </div>
              </section>

              {/* Связи */}
              <section className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-[10px] uppercase tracking-wider text-slate-500">
                    Связи
                  </h3>
                  <span className="text-[10px] text-slate-500">
                    {relatedLinks.length}
                  </span>
                </div>

                <div className="flex flex-col gap-2">
                  {relatedLinks.map((link, index) => {
                    const sourceId = getId(link.source);
                    const targetId = getId(link.target);

                    const outgoing = sourceId === selectedNode.id;
                    const otherId = outgoing ? targetId : sourceId;

                    return (
                      <div
                        key={`${sourceId}-${targetId}-${link.label}-${index}`}
                        className="rounded-md border border-slate-800 p-2"
                        style={{ background: "#15151a" }}
                      >
                        <div className="mb-2 flex items-center gap-1.5">
                          <span className="text-[9px] text-slate-500">
                            {outgoing ? "Исходящая" : "Входящая"}
                          </span>
                          <span className="ml-auto rounded px-1.5 py-0.5 text-[9px]"
                            style={{
                              color: "#e5ad79",
                              background: "rgba(229,173,121,0.12)",
                            }}
                          >
                            {link.label}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span className="min-w-0 flex-1 truncate text-[10px] text-slate-400">
                            {outgoing ? selectedNode.label : otherId}
                          </span>
                          <ChevronRight
                            size={12}
                            className="shrink-0 text-slate-600"
                          />
                          <button
                            onClick={() => setSelectedId(otherId)}
                            className="min-w-0 flex-1 truncate text-right text-[10px] text-slate-200 hover:text-orange-300"
                          >
                            {outgoing
                              ? otherId
                              : selectedNode.label}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
