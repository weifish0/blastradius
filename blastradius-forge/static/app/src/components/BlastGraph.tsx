/**
 * Interactive Blast Radius Graph — radial "blast rings" layout (ring = hops from the change),
 * zoom (wheel / buttons), pan (drag), product & severity filters, critical-path highlighting,
 * search, keyboard-focusable nodes and a details drawer with the evidence behind each node.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Bot,
  BookOpen,
  Crosshair,
  ExternalLink,
  FileText,
  Flag,
  Flame,
  GitBranch,
  Layers,
  Maximize2,
  Minus,
  Package,
  Plus,
  Route,
  ScrollText,
  Server,
  Snowflake,
  Target,
  User,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { BlastGraph as Graph, Evidence, GraphNode, NodeKind, Product, Severity } from '../lib/types';
import { plural, PRODUCT_META, SEVERITY_META } from '../lib/format';
import { openUrl } from '../lib/bridge';
import { Button, Lozenge } from './ui';
import { EvidenceCard } from './EvidenceCard';

const KIND_ICON: Record<NodeKind, LucideIcon> = {
  change: Crosshair,
  issue: GitBranch,
  epic: Layers,
  incident: Flame,
  adr: BookOpen,
  postmortem: ScrollText,
  runbook: FileText,
  doc: FileText,
  team: Users,
  goal: Target,
  person: User,
  freeze: Snowflake,
  release: Package,
  service: Server,
  agent: Bot,
};

const KIND_LABEL: Record<NodeKind, string> = {
  change: 'Change under review',
  issue: 'Work item',
  epic: 'Epic',
  incident: 'Incident',
  adr: 'Architecture decision',
  postmortem: 'Postmortem',
  runbook: 'Runbook',
  doc: 'Document',
  team: 'Team',
  goal: 'Goal',
  person: 'Person',
  freeze: 'Change freeze',
  release: 'Release',
  service: 'Service',
  agent: 'AI agent',
};

const KIND_ORDER: NodeKind[] = ['change', 'service', 'incident', 'freeze', 'release', 'adr', 'postmortem', 'runbook', 'doc', 'issue', 'epic', 'goal', 'team', 'person', 'agent'];
const SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const RING_GAP = 132;

interface Positioned extends GraphNode {
  x: number;
  y: number;
  r: number;
}

function layout(graph: Graph, stretch: number): Map<string, Positioned> {
  const pos = new Map<string, Positioned>();
  const byHop = new Map<number, GraphNode[]>();
  for (const n of graph.nodes) {
    const h = Math.max(0, n.hops);
    if (!byHop.has(h)) byHop.set(h, []);
    byHop.get(h)!.push(n);
  }
  const neighbours = new Map<string, string[]>();
  for (const e of graph.edges) {
    neighbours.set(e.source, [...(neighbours.get(e.source) ?? []), e.target]);
    neighbours.set(e.target, [...(neighbours.get(e.target) ?? []), e.source]);
  }
  const hops = [...byHop.keys()].sort((a, b) => a - b);
  let prevRadius = 0;
  for (const h of hops) {
    const ring = byHop.get(h)!;
    if (h === 0) {
      ring.forEach((n, i) => pos.set(n.id, { ...n, x: i * 60, y: 0, r: n.kind === 'change' ? 28 : 18 }));
      continue;
    }
    // Order nodes by the angle of their closest already-placed parent so branches stay together.
    const parentAngle = (n: GraphNode) => {
      const parents = (neighbours.get(n.id) ?? []).map((id) => pos.get(id)).filter((p): p is Positioned => Boolean(p) && p!.hops < h);
      if (!parents.length) return Number.POSITIVE_INFINITY;
      const p = parents[0]!;
      return p.x === 0 && p.y === 0 ? -1 : Math.atan2(p.y, p.x);
    };
    const sorted = [...ring].sort((a, b) => parentAngle(a) - parentAngle(b) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.label.localeCompare(b.label));
    // Each ring is far enough from the previous one and wide enough for its labels (~128px per node,
    // measured on the ellipse, whose circumference grows with the horizontal stretch).
    const radius = Math.max(prevRadius + RING_GAP, h * RING_GAP, (sorted.length * 128) / (Math.PI * (1 + stretch)));
    prevRadius = radius;
    const offset = h % 2 ? -Math.PI / 2 : -Math.PI / 2 + Math.PI / Math.max(4, sorted.length);
    sorted.forEach((n, i) => {
      const a = offset + (2 * Math.PI * i) / sorted.length;
      pos.set(n.id, { ...n, x: Math.cos(a) * radius * stretch, y: Math.sin(a) * radius, r: n.kind === 'epic' || n.kind === 'incident' ? 18 : 15 });
    });
  }
  return pos;
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export interface BlastGraphProps {
  graph: Graph;
  evidence?: Evidence[];
  height?: number;
  focusNodeId?: string;
  compact?: boolean;
}

export function BlastGraph({ graph, evidence = [], height = 560, focusNodeId, compact }: BlastGraphProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(1.6);
  useEffect(() => {
    const el = shellRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry?.contentRect;
      if (r && r.height > 0) setAspect(Math.round((r.width / r.height) * 20) / 20);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Stretch rings into ellipses so wide containers are used instead of letterboxing a circle.
  const stretch = Math.min(1.8, Math.max(1, aspect * 0.8));
  const positions = useMemo(() => layout(graph, stretch), [graph, stretch]);
  const ringRadius = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of positions.values()) if (p.hops > 0) m.set(p.hops, Math.max(m.get(p.hops) ?? 0, Math.abs(p.y), Math.abs(p.x) / stretch));
    return m;
  }, [positions, stretch]);
  // Base frame: the bounding box of all nodes (+ label room), padded to the container's aspect ratio.
  const frame = useMemo(() => {
    const pts = [...positions.values()];
    const minX = Math.min(...pts.map((p) => p.x - 90));
    const maxX = Math.max(...pts.map((p) => p.x + 90));
    const minY = Math.min(...pts.map((p) => p.y - p.r - 24));
    const maxY = Math.max(...pts.map((p) => p.y + p.r + 40));
    let w = maxX - minX;
    let h = maxY - minY;
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
    return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w, h };
  }, [positions, aspect]);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const [hiddenProducts, setHidden] = useState<Set<Product>>(new Set());
  const [severityFloor, setSeverityFloor] = useState<Severity | 'all'>('all');
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | undefined>(focusNodeId);
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);

  // Follow external focus changes and re-fit when a new graph arrives (adjust state during render, no effect).
  const [seen, setSeen] = useState({ focusNodeId, graph });
  if (seen.focusNodeId !== focusNodeId || seen.graph !== graph) {
    if (seen.focusNodeId !== focusNodeId) setSelected(focusNodeId);
    if (seen.graph !== graph) setView({ k: 1, x: 0, y: 0 });
    setSeen({ focusNodeId, graph });
  }

  const products = useMemo(() => [...new Set(graph.nodes.map((n) => n.product))].sort(), [graph]);
  const criticalNodes = useMemo(() => new Set(graph.criticalPaths.flat()), [graph]);
  const criticalEdges = useMemo(() => new Set(graph.edges.filter((e) => e.critical).map((e) => e.id)), [graph]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return new Set(
      graph.nodes
        .filter((n) => n.kind === 'change' || !hiddenProducts.has(n.product))
        .filter((n) => n.kind === 'change' || severityFloor === 'all' || SEV_RANK[n.severity] <= SEV_RANK[severityFloor])
        .filter((n) => !criticalOnly || criticalNodes.has(n.id))
        .filter((n) => !q || n.kind === 'change' || `${n.label} ${n.sublabel ?? ''}`.toLowerCase().includes(q))
        .map((n) => n.id),
    );
  }, [graph, hiddenProducts, severityFloor, criticalOnly, criticalNodes, query]);

  const pathToSelected = useMemo(() => {
    if (!selected) return new Set<string>();
    const path = graph.criticalPaths.find((p) => p.includes(selected));
    return new Set(path ?? []);
  }, [graph, selected]);

  // Fit the whole blast radius on mount / when the graph changes.
  const fit = () => setView({ k: 1, x: 0, y: 0 });

  const vbW = frame.w / view.k;
  const vbH = frame.h / view.k;
  const vbX = frame.cx + view.x - vbW / 2;
  const vbY = frame.cy + view.y - vbH / 2;
  const viewBox = `${vbX} ${vbY} ${vbW} ${vbH}`;

  /** Zoom by `factor`, keeping graph point (gx, gy) fixed on screen. */
  const zoomAt = (factor: number, gx = frame.cx + view.x, gy = frame.cy + view.y) =>
    setView((v) => {
      const k = Math.min(4, Math.max(0.4, v.k * factor));
      const w0 = frame.w / v.k;
      const h0 = frame.h / v.k;
      const x0 = frame.cx + v.x - w0 / 2;
      const y0 = frame.cy + v.y - h0 / 2;
      const fx = (gx - x0) / w0;
      const fy = (gy - y0) / h0;
      const w1 = frame.w / k;
      const h1 = frame.h / k;
      return { k, x: gx - fx * w1 + w1 / 2 - frame.cx, y: gy - fy * h1 + h1 / 2 - frame.cy };
    });

  const pxToGraph = () => {
    const rect = svgRef.current?.getBoundingClientRect();
    return rect && rect.width ? vbW / rect.width : 1;
  };

  const toGraphCoords = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: frame.cx, y: frame.cy };
    const s = pxToGraph();
    return { x: vbX + (clientX - rect.left) * s, y: vbY + (clientY - rect.top) * s };
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && compact) return; // let compact embeds scroll the page
      e.preventDefault();
      const p = toGraphCoords(e.clientX, e.clientY);
      zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, p.x, p.y);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  });

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('[data-node]')) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    setDragging(true);
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const scale = pxToGraph();
    const dx = (e.clientX - d.x) * scale;
    const dy = (e.clientY - d.y) * scale;
    if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
    setView((v) => ({ ...v, x: d.vx - dx, y: d.vy - dy }));
  };
  const onPointerUp = () => {
    if (drag.current && !drag.current.moved) setSelected(undefined);
    drag.current = null;
    setDragging(false);
  };

  const selectedNode = selected ? graph.nodes.find((n) => n.id === selected) : undefined;
  const selectedEvidence = selectedNode ? evidence.filter((e) => selectedNode.evidenceIds.includes(e.id) || e.nodeId === selectedNode.id) : [];
  const hopsPresent = [...new Set(graph.nodes.map((n) => n.hops))].filter((h) => h > 0).sort((a, b) => a - b);
  const pathCrumbs = selectedNode ? graph.criticalPaths.find((p) => p.at(-1) === selectedNode.id) : undefined;

  return (
    <div className="stack g8">
      {!compact ? (
        <div className="row wrap between g8">
          <div className="row wrap g4" role="group" aria-label="Filter by product">
            {products.map((p) => (
              <button
                key={p}
                type="button"
                className="chip"
                aria-pressed={!hiddenProducts.has(p)}
                onClick={() =>
                  setHidden((prev) => {
                    const next = new Set(prev);
                    if (next.has(p)) next.delete(p);
                    else next.add(p);
                    return next;
                  })
                }
              >
                <span className="dot" style={{ background: PRODUCT_META[p]?.color }} />
                {PRODUCT_META[p]?.label ?? p}
              </button>
            ))}
          </div>
          <div className="row g8">
            <input className="input" style={{ width: 180 }} placeholder="Search nodes" aria-label="Search graph nodes" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select className="select" style={{ width: 150 }} aria-label="Minimum severity" value={severityFloor} onChange={(e) => setSeverityFloor(e.target.value as Severity | 'all')}>
              <option value="all">All severities</option>
              <option value="critical">Critical only</option>
              <option value="high">High and above</option>
              <option value="medium">Medium and above</option>
            </select>
          </div>
        </div>
      ) : null}
      <div className="graph-shell" style={{ height }} ref={shellRef}>
        <div className="graph-toolbar">
          <Button compact iconOnly aria-label="Zoom in" onClick={() => zoomAt(1.25)}>
            <Plus size={14} />
          </Button>
          <Button compact iconOnly aria-label="Zoom out" onClick={() => zoomAt(1 / 1.25)}>
            <Minus size={14} />
          </Button>
          <Button compact iconOnly aria-label="Fit graph" onClick={fit}>
            <Maximize2 size={14} />
          </Button>
          <Button compact aria-pressed={criticalOnly} onClick={() => setCriticalOnly((v) => !v)} appearance={criticalOnly ? 'primary' : 'default'} disabled={!graph.criticalPaths.length}>
            <Route size={14} /> Critical paths ({graph.criticalPaths.length})
          </Button>
        </div>
        <svg
          ref={svgRef}
          viewBox={viewBox}
          preserveAspectRatio="xMidYMid meet"
          className={dragging ? 'dragging' : undefined}
          role="img"
          aria-label={`Blast radius graph: ${graph.stats.nodeCount} entities, ${graph.stats.downstreamIssues} downstream work items, ${graph.criticalPaths.length} critical paths`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <defs>
            <marker id="br-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="var(--br-border-bold)" />
            </marker>
            <marker id="br-arrow-critical" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="var(--br-danger-bold)" />
            </marker>
          </defs>
          {hopsPresent.map((h) => {
            const r = ringRadius.get(h) ?? h * RING_GAP;
            return (
              <g key={h}>
                <ellipse className="ring" rx={r * stretch} ry={r} />
                <text className="ring-label" x={6} y={-r + 14}>
                  {h} hop{h === 1 ? '' : 's'}
                </text>
              </g>
            );
          })}
          {graph.edges.map((e) => {
            const s = positions.get(e.source);
            const t = positions.get(e.target);
            if (!s || !t || !visible.has(e.source) || !visible.has(e.target)) return null;
            const crit = criticalEdges.has(e.id);
            const onPath = pathToSelected.has(e.source) && pathToSelected.has(e.target);
            const dim = (criticalOnly && !crit) || (selected && !onPath && e.source !== selected && e.target !== selected);
            const len = Math.hypot(t.x - s.x, t.y - s.y) || 1;
            const ux = (t.x - s.x) / len;
            const uy = (t.y - s.y) / len;
            return (
              <line
                key={e.id}
                x1={s.x + ux * s.r}
                y1={s.y + uy * s.r}
                x2={t.x - ux * (t.r + 3)}
                y2={t.y - uy * (t.r + 3)}
                stroke={crit ? 'var(--br-danger-bold)' : 'var(--br-border-bold)'}
                strokeWidth={crit || onPath ? 2.5 : 1.25}
                strokeOpacity={dim ? 0.15 : crit ? 0.9 : 0.55}
                strokeDasharray={e.relation === 'relates' || e.relation === 'mentions' ? '4 4' : undefined}
                markerEnd={`url(#${crit ? 'br-arrow-critical' : 'br-arrow'})`}
              >
                <title>{e.relation}</title>
              </line>
            );
          })}
          {[...positions.values()]
            .filter((n) => visible.has(n.id))
            .map((n) => {
              const Icon = KIND_ICON[n.kind] ?? FileText;
              const isSel = n.id === selected;
              const dim = (criticalOnly && !criticalNodes.has(n.id)) || (selected && !isSel && !pathToSelected.has(n.id) && !graph.edges.some((e) => (e.source === selected && e.target === n.id) || (e.target === selected && e.source === n.id)));
              const halo = n.severity === 'critical' ? 'var(--br-danger-bold)' : n.severity === 'high' ? 'var(--br-chart-3)' : undefined;
              const productColor = PRODUCT_META[n.product]?.color ?? 'var(--br-border-bold)';
              return (
                <g
                  key={n.id}
                  data-node
                  transform={`translate(${n.x},${n.y})`}
                  opacity={dim ? 0.25 : 1}
                  tabIndex={0}
                  role="button"
                  aria-label={`${KIND_LABEL[n.kind]}: ${n.label}${n.sublabel ? `, ${n.sublabel}` : ''}, severity ${n.severity}, ${n.hops} hops`}
                  style={{ cursor: 'pointer', outline: 'none' }}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setSelected(isSel ? undefined : n.id);
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      setSelected(isSel ? undefined : n.id);
                    }
                  }}
                >
                  {halo ? <circle r={n.r + 6} fill="none" stroke={halo} strokeWidth={3} strokeOpacity={0.55} /> : null}
                  {isSel ? <circle r={n.r + 10} fill="none" stroke="var(--br-border-focused)" strokeWidth={2} /> : null}
                  <circle r={n.r} fill={n.kind === 'change' ? productColor : 'var(--br-surface-raised)'} stroke={productColor} strokeWidth={n.kind === 'change' ? 0 : 2.5} />
                  <Icon x={-n.r * 0.55} y={-n.r * 0.55} width={n.r * 1.1} height={n.r * 1.1} color={n.kind === 'change' ? 'var(--br-text-inverse)' : productColor} strokeWidth={2.25} aria-hidden />
                  <text className="node-label" y={n.r + 14} textAnchor="middle" fontWeight={n.kind === 'change' ? 653 : 400}>
                    {truncate(n.label, n.kind === 'change' ? 32 : 22)}
                  </text>
                  {n.sublabel && !compact ? (
                    <text className="node-sub" y={n.r + 26} textAnchor="middle">
                      {truncate(n.sublabel, 26)}
                    </text>
                  ) : null}
                  <title>{`${n.label}${n.sublabel ? ` — ${n.sublabel}` : ''}`}</title>
                </g>
              );
            })}
        </svg>
        {!compact ? (
          <div className="graph-legend" aria-hidden>
            <span className="row g4">
              <span className="dot" style={{ background: 'var(--br-danger-bold)' }} /> critical
            </span>
            <span className="row g4">
              <span className="dot" style={{ background: 'var(--br-chart-3)' }} /> high
            </span>
            <span>rings = hops from the change · drag to pan · scroll to zoom</span>
          </div>
        ) : null}
        {selectedNode ? (
          <aside className="drawer" aria-label={`Details for ${selectedNode.label}`}>
            <div className="row top between">
              <div className="stack g4 grow">
                <span className="row g4 subtlest">
                  <span className="dot" style={{ background: PRODUCT_META[selectedNode.product]?.color }} />
                  {KIND_LABEL[selectedNode.kind]} · {PRODUCT_META[selectedNode.product]?.label}
                </span>
                <h3>{selectedNode.label}</h3>
                {selectedNode.sublabel ? <span className="subtle">{selectedNode.sublabel}</span> : null}
              </div>
              <Button appearance="subtle" iconOnly aria-label="Close details" onClick={() => setSelected(undefined)}>
                <X size={16} />
              </Button>
            </div>
            <div className="row wrap g4">
              <Lozenge tone={SEVERITY_META[selectedNode.severity].tone === 'neutral' ? 'neutral' : SEVERITY_META[selectedNode.severity].tone} bold={selectedNode.severity === 'critical'}>
                {selectedNode.severity}
              </Lozenge>
              <Lozenge>{selectedNode.hops} hop{selectedNode.hops === 1 ? '' : 's'}</Lozenge>
              {criticalNodes.has(selectedNode.id) ? (
                <Lozenge tone="danger">
                  <Flag size={10} aria-hidden /> On critical path
                </Lozenge>
              ) : null}
            </div>
            {pathCrumbs ? (
              <div className="stack g4">
                <span className="label">Risk path</span>
                <span className="subtle" style={{ fontSize: 12 }}>
                  {pathCrumbs.map((id) => graph.nodes.find((x) => x.id === id)?.label ?? id).join(' → ')}
                </span>
              </div>
            ) : null}
            {Object.keys(selectedNode.meta).length ? (
              <dl className="stack g4" style={{ margin: 0 }}>
                {Object.entries(selectedNode.meta).map(([k, v]) => (
                  <div key={k} className="row between g8">
                    <dt className="subtlest">{k}</dt>
                    <dd style={{ margin: 0, textAlign: 'right' }}>{String(v)}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {selectedNode.url ? (
              <Button onClick={() => void openUrl(selectedNode.url!)}>
                Open in {PRODUCT_META[selectedNode.product]?.label ?? 'Atlassian'} <ExternalLink size={14} />
              </Button>
            ) : null}
            {selectedEvidence.length ? (
              <div className="stack g8">
                <span className="label">Evidence ({selectedEvidence.length})</span>
                {selectedEvidence.map((e) => (
                  <EvidenceCard key={e.id} e={e} />
                ))}
              </div>
            ) : null}
          </aside>
        ) : null}
      </div>
      {!compact ? (
        <div className="row wrap g16 subtlest">
          <span>{plural(graph.stats.nodeCount, 'entity', 'entities')}</span>
          <span>{plural(graph.stats.edgeCount, 'relationship')}</span>
          <span>{plural(graph.stats.downstreamIssues, 'downstream work item')}</span>
          <span>{plural(graph.stats.teamsAffected, 'team')}</span>
          <span>{plural(graph.stats.peopleAffected, 'person', 'people')}</span>
          <span>max {plural(graph.stats.maxHops, 'hop')}</span>
          <span>products: {graph.stats.productsTouched.map((p) => PRODUCT_META[p]?.label ?? p).join(', ')}</span>
        </div>
      ) : null}
    </div>
  );
}
