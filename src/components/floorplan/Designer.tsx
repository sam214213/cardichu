'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Group, Image as KImage, Layer, Line, Rect, Stage, Transformer, Circle } from 'react-konva';
import type Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import { api, ApiError } from '@/lib/api';
import { DEFAULT_TIERS, INCLUSION_LABELS, INCLUSION_OPTIONS, KIND_META, gridLabel, nextLabel, objectBounds, unitKeyOf, type LayerKey, type ObjectKind, type PlanBackground, type PlanDocument, type PlanObject, type ShapeKind } from '@/shared/floorplan';
import { centsToDollars, dollarsToCents, money } from '@/shared/format';
import { GridLines, PlanShape, staticPaint, objectGroupProps, type Paint } from './shapes';
import { Button, Field, Modal } from '@/components/ui/client';
import { cx } from '@/components/ui';

interface Tier { key: string; name: string; color: string; priceEarlyCents: number | null; priceRegularCents: number; priceLateCents: number | null }
interface Props {
  plan: { id: string; name: string; widthFt: number; lengthFt: number; document: PlanDocument; background: PlanBackground | null; revision: number; isTemplate: boolean; eventId: string | null };
  tiers: Tier[]; event: { id: string; name: string; slug: string } | null; versions: { id: string; name: string; revision: number; createdAt: string }[]; canEdit: boolean;
}
type Snap = { doc: PlanDocument; w: number; l: number; bg: PlanBackground | null };
type Tool = 'select' | 'pan' | 'polygon' | 'calibrate';
const LAYERS: LayerKey[] = ['zones', 'structure', 'tables', 'labels'];
const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 9)}`;
const round = (n: number, p = 2) => Math.round(n * 10 ** p) / 10 ** p;

const LIBRARY: { group: string; items: { label: string; kind: ObjectKind; shape: ShapeKind; w: number; h: number; extra?: Partial<PlanObject> }[] }[] = [
  { group: 'Tables', items: [
    { label: '8 ft table', kind: 'table', shape: 'rect', w: 8, h: 2.5 }, { label: '6 ft table', kind: 'table', shape: 'rect', w: 6, h: 2.5 },
    { label: 'Square', kind: 'table', shape: 'rect', w: 4, h: 4 }, { label: 'Round', kind: 'table', shape: 'round', w: 5, h: 5 },
    { label: 'Half table', kind: 'table', shape: 'half_round', w: 6, h: 3 }, { label: 'L-shape', kind: 'table', shape: 'L', w: 10, h: 10, extra: { armFt: 2.5 } },
    { label: 'U-shape', kind: 'table', shape: 'U', w: 12, h: 10, extra: { armFt: 2.5 } }, { label: 'T-shape', kind: 'table', shape: 'T', w: 12, h: 10, extra: { armFt: 2.5 } },
    { label: 'Island booth', kind: 'table', shape: 'island', w: 10, h: 10, extra: { chairs: 4 } },
  ] },
  { group: 'Venue', items: (['wall', 'door', 'entrance', 'stage', 'pillar', 'restroom'] as ObjectKind[]).map((k) => ({ label: KIND_META[k].label, kind: k, shape: 'rect' as ShapeKind, w: KIND_META[k].defaultW, h: KIND_META[k].defaultH })) },
  { group: 'Zones', items: (['staff_area', 'food_court', 'trade_area', 'zone', 'no_walk', 'aisle', 'label'] as ObjectKind[]).map((k) => ({ label: KIND_META[k].label, kind: k, shape: 'rect' as ShapeKind, w: KIND_META[k].defaultW, h: KIND_META[k].defaultH })) },
];

export default function Designer({ plan, tiers: initialTiers, event, versions: initialVersions, canEdit }: Props) {
  const [cur, setCur] = useState<Snap>({ doc: plan.document, w: plan.widthFt, l: plan.lengthFt, bg: plan.background });
  const past = useRef<Snap[]>([]), future = useRef<Snap[]>([]);
  const [, force] = useState(0);
  const [sel, setSel] = useState<string[]>([]);
  const [tool, setTool] = useState<Tool>('select');
  const [snap15, setSnap15] = useState(true);
  const [layers, setLayers] = useState<Record<LayerKey, { visible: boolean; locked: boolean }>>({ zones: { visible: true, locked: false }, structure: { visible: true, locked: false }, tables: { visible: true, locked: false }, labels: { visible: true, locked: false } });
  const [view, setView] = useState({ scale: 6, x: 40, y: 40 });
  const [size, setSize] = useState({ w: 900, h: 640 });
  const [save, setSave] = useState<{ state: 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'; message?: string; warnings: string[] }>({ state: 'saved', warnings: [] });
  const revision = useRef(plan.revision);
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] });
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [poly, setPoly] = useState<number[]>([]);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [calib, setCalib] = useState<{ x: number; y: number }[]>([]);
  const [tiers, setTiers] = useState<Tier[]>(initialTiers.length ? initialTiers : DEFAULT_TIERS.map((t) => ({ ...t, priceEarlyCents: null, priceRegularCents: 0, priceLateCents: null })));
  const [versions, setVersions] = useState(initialVersions);
  const [vendorNames, setVendorNames] = useState<Map<string, string>>(new Map());
  const [showNames, setShowNames] = useState(false);
  const [modal, setModal] = useState<null | 'rows' | 'version' | 'template'>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [panelMsg, setPanelMsg] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null), stageRef = useRef<Konva.Stage>(null), trRef = useRef<Konva.Transformer>(null), gridRef = useRef<Konva.Layer>(null);
  const dragStart = useRef<Map<string, { x: number; y: number }>>(new Map());
  const { doc } = cur;
  const tierMap = useMemo(() => new Map(tiers.map((t) => [t.key, t])), [tiers]);
  const byId = useMemo(() => new Map(doc.objects.map((o) => [o.id, o])), [doc.objects]);
  const selected = sel.map((id) => byId.get(id)).filter(Boolean) as PlanObject[];
  const editable = (o: PlanObject) => canEdit && !o.locked && !layers[o.layer].locked;

  /* ── history & persistence ── */
  const commit = useCallback((next: Partial<Snap>) => {
    setCur((c) => { past.current.push(c); if (past.current.length > 100) past.current.shift(); future.current = []; return { ...c, ...next }; });
    setSave((s) => ({ ...s, state: 'dirty' }));
  }, []);
  const setObjects = useCallback((fn: (objs: PlanObject[]) => PlanObject[]) => setCur((c) => {
    past.current.push(c); if (past.current.length > 100) past.current.shift(); future.current = [];
    setSave((s) => ({ ...s, state: 'dirty' }));
    return { ...c, doc: { ...c.doc, objects: fn(c.doc.objects) } };
  }), []);
  const undo = () => { const p = past.current.pop(); if (!p) return; setCur((c) => { future.current.push(c); return p; }); setSave((s) => ({ ...s, state: 'dirty' })); force((n) => n + 1); };
  const redo = () => { const f = future.current.pop(); if (!f) return; setCur((c) => { past.current.push(c); return f; }); setSave((s) => ({ ...s, state: 'dirty' })); force((n) => n + 1); };

  useEffect(() => {
    if (save.state !== 'dirty' || !canEdit) return;
    const t = setTimeout(async () => {
      setSave((s) => ({ ...s, state: 'saving' }));
      try {
        const r = await api<{ revision: number; warnings: string[] }>(`admin/floor-plans/${plan.id}`, { method: 'PUT', body: { document: cur.doc, widthFt: cur.w, lengthFt: cur.l, background: cur.bg, expectedRevision: revision.current } });
        revision.current = r.revision;
        setSave((s) => (s.state === 'saving' ? { state: 'saved', warnings: r.warnings } : { ...s, warnings: r.warnings }));
      } catch (e) {
        const err = e as ApiError;
        setSave({ state: err.status === 409 && /Someone else/.test(err.message) ? 'conflict' : 'error', message: err.message, warnings: [] });
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [cur, save.state, plan.id, canEdit]);

  useEffect(() => { // vendor names for the show-day export
    if (!event) return;
    api<{ tables: { unitKey: string; vendor: { name: string } | null }[] }>(`admin/events/${event.id}/tables`).then((r) => setVendorNames(new Map(r.tables.filter((t) => t.vendor).map((t) => [t.unitKey, t.vendor!.name])))).catch(() => undefined);
  }, [event]);

  /* ── layout & view ── */
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const fitView = useCallback(() => { const s = Math.min((size.w - 60) / cur.w, (size.h - 60) / cur.l); setView({ scale: s, x: (size.w - cur.w * s) / 2, y: (size.h - cur.l * s) / 2 }); }, [size, cur.w, cur.l]);
  const fitted = useRef(false);
  useEffect(() => { if (!fitted.current && size.w > 100) { fitted.current = true; fitView(); } }, [size, fitView]);
  const toFeet = () => stageRef.current?.getRelativePointerPosition() ?? { x: 0, y: 0 };
  const snapV = (v: number) => (doc.settings.snap ? Math.round(v / doc.settings.gridFt) * doc.settings.gridFt : v);

  /* ── transformer attachment ── */
  useEffect(() => {
    const tr = trRef.current, st = stageRef.current; if (!tr || !st) return;
    const nodes = sel.map((id) => st.findOne(`#${id}`)).filter((n): n is Konva.Node => !!n && editable(byId.get(n.id())!));
    tr.nodes(tool === 'select' ? nodes : []); tr.getLayer()?.batchDraw();
  });

  /* ── object operations ── */
  const tableLabels = () => new Set(doc.objects.filter((o) => o.kind === 'table').map((o) => o.label ?? ''));
  const lastTableLabel = () => [...doc.objects].reverse().find((o) => o.kind === 'table')?.label;
  const add = (it: (typeof LIBRARY)[number]['items'][number]) => {
    if (!canEdit) return;
    const c = { x: (size.w / 2 - view.x) / view.scale, y: (size.h / 2 - view.y) / view.scale };
    const meta = KIND_META[it.kind];
    const o: PlanObject = {
      id: uid(it.kind), kind: it.kind, shape: it.shape, x: snapV(c.x - it.w / 2) + it.w / 2, y: snapV(c.y - it.h / 2) + it.h / 2, w: it.w, h: it.h, rotation: 0, layer: meta.layer, z: Math.max(0, ...doc.objects.map((x) => x.z)) + 1, ...it.extra,
      ...(it.kind === 'table' ? { label: nextLabel(lastTableLabel() ?? 'T0', tableLabels()), sellable: true, tierKey: 'standard', chairs: it.extra?.chairs ?? 2, chairSide: 'back', customerSide: 'front', inclusions: ['chairs'], staffStatus: 'available' } : { label: it.kind === 'label' ? 'Label' : meta.label }),
    } as PlanObject;
    setObjects((objs) => [...objs, o]); setSel([o.id]); setTool('select');
  };
  const update = (ids: string[], patch: Partial<PlanObject> | ((o: PlanObject) => Partial<PlanObject>)) => setObjects((objs) => objs.map((o) => (ids.includes(o.id) ? { ...o, ...(typeof patch === 'function' ? patch(o) : patch) } : o)));
  const remove = () => { const ids = selected.filter(editable).map((o) => o.id); if (!ids.length) return; setObjects((objs) => objs.filter((o) => !ids.includes(o.id))); setSel([]); };
  const duplicate = () => {
    const taken = tableLabels(); const idMap = new Map<string, string>();
    const copies = selected.map((o) => { const id = uid(o.kind); idMap.set(o.id, id); let label = o.label; if (o.kind === 'table') { label = nextLabel(o.label, taken); taken.add(label); } return { ...o, id, x: o.x + 2, y: o.y + 2, label, z: o.z + 1, groupId: o.groupId ? `${o.groupId}-c` : null, unitId: o.unitId ? `${o.unitId}-c` : null, locked: false }; });
    setObjects((objs) => [...objs, ...copies]); setSel(copies.map((c) => c.id));
  };
  const group = () => { if (selected.length < 2) return; const g = uid('grp'); update(sel, { groupId: g }); };
  const ungroup = () => update(sel, { groupId: null });
  const merge = () => { const t = selected.filter((o) => o.kind === 'table'); if (t.length < 2) return; const u = uid('unit'); update(t.map((x) => x.id), { unitId: u, groupId: u }); };
  const unmerge = () => update(sel, { unitId: null });
  const zorder = (dir: 1 | -1) => { const zs = doc.objects.map((o) => o.z); update(sel, { z: dir > 0 ? Math.max(...zs) + 1 : Math.min(...zs) - 1 }); };
  const nudge = (dx: number, dy: number) => update(selected.filter(editable).map((o) => o.id), (o) => ({ x: round(o.x + dx), y: round(o.y + dy) }));
  const rotateBy = (deg: number) => update(selected.filter(editable).map((o) => o.id), (o) => ({ rotation: ((o.rotation + deg) % 360 + 360) % 360 }));
  const selectWithGroups = (ids: string[], additive: boolean) => {
    const gs = new Set(ids.map((i) => byId.get(i)?.groupId).filter(Boolean));
    const all = new Set([...ids, ...doc.objects.filter((o) => o.groupId && gs.has(o.groupId)).map((o) => o.id)]);
    setSel((s) => (additive ? [...new Set([...s, ...all])] : [...all]));
  };

  /* ── keyboard ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.code === 'Space') { setSpaceDown(e.type === 'keydown'); e.preventDefault(); return; }
      if (e.type !== 'keydown') return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); }
      else if (mod && e.key.toLowerCase() === 'g') { e.preventDefault(); if (e.shiftKey) ungroup(); else group(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
      else if (e.key === 'Escape') { setSel([]); setPoly([]); setCalib([]); setTool('select'); }
      else if (e.key === 'Enter' && tool === 'polygon') finishPolygon();
      else if (e.key.startsWith('Arrow') && sel.length) { e.preventDefault(); const st = e.shiftKey ? 1 : doc.settings.gridFt / 4; nudge(e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0); }
      else if (e.key.toLowerCase() === 'v') setTool('select');
      else if (e.key.toLowerCase() === 'h') setTool('pan');
    };
    window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKey);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); };
  });

  /* ── drag with grid snap, alignment guides and group moves ── */
  const onDragStart = (e: KonvaEventObject<DragEvent>, o: PlanObject) => {
    let ids = sel;
    if (!sel.includes(o.id)) { const g = o.groupId; ids = g ? doc.objects.filter((x) => x.groupId === g).map((x) => x.id) : [o.id]; setSel(ids); }
    dragStart.current = new Map(ids.map((id) => { const n = byId.get(id)!; return [id, { x: n.x, y: n.y }]; }));
    if (!dragStart.current.has(o.id)) dragStart.current.set(o.id, { x: o.x, y: o.y });
    e.cancelBubble = true;
  };
  const onDragMove = (e: KonvaEventObject<DragEvent>, o: PlanObject) => {
    const node = e.target; const st0 = dragStart.current.get(o.id)!;
    let nx = node.x(), ny = node.y();
    const b = objectBounds({ ...o, x: nx, y: ny }); const bw = b.maxX - b.minX, bh = b.maxY - b.minY;
    if (doc.settings.snap) { nx = snapV(nx - bw / 2) + bw / 2; ny = snapV(ny - bh / 2) + bh / 2; }
    const others = doc.objects.filter((x) => !dragStart.current.has(x.id) && layers[x.layer].visible).map(objectBounds);
    const gv: number[] = [], gh: number[] = []; const T = 0.6;
    const xs = [nx - bw / 2, nx, nx + bw / 2], ys = [ny - bh / 2, ny, ny + bh / 2];
    let bestX: number | null = null, bestY: number | null = null;
    for (const ob of others) {
      for (const [i, cx2] of [ob.minX, (ob.minX + ob.maxX) / 2, ob.maxX].entries()) for (const [j, mx] of xs.entries()) if (Math.abs(mx - cx2) < T && bestX === null) { bestX = cx2 - (mx - nx); gv.push(cx2); void i; void j; }
      for (const cy2 of [ob.minY, (ob.minY + ob.maxY) / 2, ob.maxY]) for (const my of ys) if (Math.abs(my - cy2) < T && bestY === null) { bestY = cy2 - (my - ny); gh.push(cy2); }
    }
    if (bestX !== null) nx = bestX; if (bestY !== null) ny = bestY;
    node.position({ x: nx, y: ny });
    const dx = nx - st0.x, dy = ny - st0.y;
    for (const [id, p] of dragStart.current) if (id !== o.id) stageRef.current?.findOne(`#${id}`)?.position({ x: p.x + dx, y: p.y + dy });
    setGuides({ v: gv.slice(0, 2), h: gh.slice(0, 2) });
  };
  const onDragEnd = (e: KonvaEventObject<DragEvent>, o: PlanObject) => {
    const st0 = dragStart.current.get(o.id)!; const dx = e.target.x() - st0.x, dy = e.target.y() - st0.y;
    const moves = new Map([...dragStart.current].map(([id, p]) => [id, { x: round(p.x + dx), y: round(p.y + dy) }]));
    setObjects((objs) => objs.map((x) => (moves.has(x.id) ? { ...x, ...moves.get(x.id)! } : x)));
    setGuides({ v: [], h: [] }); dragStart.current = new Map();
  };
  const onTransformEnd = () => {
    const tr = trRef.current; if (!tr) return;
    const patches = new Map<string, Partial<PlanObject>>();
    for (const n of tr.nodes()) {
      const o = byId.get(n.id()); if (!o) continue;
      const sx = Math.abs(n.scaleX()), sy = Math.abs(n.scaleY());
      const w = Math.max(0.5, round(o.w * sx)), h = Math.max(0.3, round(o.h * sy));
      patches.set(o.id, { x: round(n.x()), y: round(n.y()), w, h, rotation: round(((n.rotation() % 360) + 360) % 360, 1), points: o.points?.map((v, i) => round(v * (i % 2 ? sy : sx), 3)), armFt: o.armFt ? round(o.armFt * Math.min(sx, sy)) : undefined });
      n.scale({ x: 1, y: 1 }); n.offset({ x: w / 2, y: h / 2 });
    }
    setObjects((objs) => objs.map((o) => (patches.has(o.id) ? { ...o, ...patches.get(o.id) } : o)));
  };

  /* ── stage pointer: marquee, polygon drawing, calibration ── */
  const onStageDown = (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
    const onEmpty = e.target === stageRef.current || e.target.name() === 'floor' || e.target.name() === 'bg';
    const p = toFeet();
    if (tool === 'polygon') { setPoly((pts) => [...pts, snapV(p.x), snapV(p.y)]); return; }
    if (tool === 'calibrate') {
      const pts = [...calib, p]; setCalib(pts);
      if (pts.length === 2 && cur.bg) {
        const measured = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const real = Number(window.prompt('Real distance between the two points, in feet:', '20'));
        if (real > 0 && measured > 0) { const f = real / measured, a = pts[0]; commit({ bg: { ...cur.bg, xFt: round(a.x - (a.x - cur.bg.xFt) * f), yFt: round(a.y - (a.y - cur.bg.yFt) * f), widthFt: round(cur.bg.widthFt * f), heightFt: round(cur.bg.heightFt * f) } }); setPanelMsg(`Background scaled ×${f.toFixed(3)} so the two points are ${real} ft apart.`); }
        setCalib([]); setTool('select');
      }
      return;
    }
    if (tool === 'select' && onEmpty && !spaceDown) { if (!(e.evt as MouseEvent).shiftKey) setSel([]); setMarquee({ x1: p.x, y1: p.y, x2: p.x, y2: p.y }); }
  };
  const onStageMove = () => { const p = toFeet(); setPointer(p); if (marquee) setMarquee((m) => m && { ...m, x2: p.x, y2: p.y }); };
  const onStageUp = (e: KonvaEventObject<MouseEvent | TouchEvent>) => {
    if (!marquee) return;
    const [x1, x2] = [Math.min(marquee.x1, marquee.x2), Math.max(marquee.x1, marquee.x2)], [y1, y2] = [Math.min(marquee.y1, marquee.y2), Math.max(marquee.y1, marquee.y2)];
    if (x2 - x1 > 0.3 || y2 - y1 > 0.3) {
      const hit = doc.objects.filter((o) => layers[o.layer].visible && !layers[o.layer].locked).filter((o) => { const b = objectBounds(o); return b.minX < x2 && b.maxX > x1 && b.minY < y2 && b.maxY > y1; }).map((o) => o.id);
      selectWithGroups(hit, (e.evt as MouseEvent).shiftKey);
    }
    setMarquee(null);
  };
  const finishPolygon = () => {
    if (poly.length < 6) { setPoly([]); setTool('select'); return; }
    const xs = poly.filter((_, i) => i % 2 === 0), ys = poly.filter((_, i) => i % 2 === 1);
    const minX = Math.min(...xs), minY = Math.min(...ys), w = Math.max(0.5, Math.max(...xs) - minX), h = Math.max(0.5, Math.max(...ys) - minY);
    const o: PlanObject = { id: uid('table'), kind: 'table', shape: 'polygon', x: minX + w / 2, y: minY + h / 2, w, h, rotation: 0, points: poly.map((v, i) => round(v - (i % 2 ? minY : minX), 3)), layer: 'tables', z: Math.max(0, ...doc.objects.map((x) => x.z)) + 1, label: nextLabel(lastTableLabel() ?? 'P0', tableLabels()), sellable: true, tierKey: 'featured', chairs: 0, customerSide: 'front', inclusions: ['chairs'], staffStatus: 'available' };
    setObjects((objs) => [...objs, o]); setSel([o.id]); setPoly([]); setTool('select');
  };

  /* ── background ── */
  const uploadBackground = async (file: File) => {
    if (file.type === 'application/pdf') { setPanelMsg('PDF backgrounds are not supported yet. Export the PDF page as a PNG or JPG and upload that.'); return; }
    const form = new FormData(); form.append('file', file); form.append('purpose', 'floor_background');
    try {
      const up = await api<{ key: string; url: string }>('admin/uploads', { form });
      const img = new window.Image();
      img.onload = () => commit({ bg: { fileKey: up.key, url: up.url, xFt: 0, yFt: 0, widthFt: cur.w, heightFt: round(cur.w * (img.naturalHeight / img.naturalWidth)), opacity: 0.5, locked: true } });
      img.src = up.url;
      setPanelMsg('Background added. Use “Calibrate scale” to match it to real feet.');
    } catch (e) { setPanelMsg((e as Error).message); }
  };
  const bgImg = useImageEl(cur.bg?.url);

  /* ── export ── */
  const renderPng = () => {
    const st = stageRef.current!; const prev = { s: st.scaleX(), x: st.x(), y: st.y() }; const prevSel = sel;
    trRef.current?.nodes([]); gridRef.current?.hide();
    const s = Math.min(14, 3000 / cur.w); st.scale({ x: s, y: s }); st.position({ x: 0, y: 0 });
    const url = st.toDataURL({ x: 0, y: 0, width: cur.w * s, height: cur.l * s, pixelRatio: 1 });
    st.scale({ x: prev.s, y: prev.s }); st.position({ x: prev.x, y: prev.y }); gridRef.current?.show(); setSel(prevSel);
    return { url, w: cur.w * s, h: cur.l * s };
  };
  const withNames = async (fn: () => void) => { const before = showNames; setShowNames(true); await new Promise((r) => setTimeout(r, 60)); fn(); setShowNames(before); };
  const exportPng = () => withNames(() => { const { url } = renderPng(); const a = document.createElement('a'); a.href = url; a.download = `${plan.name.replace(/\W+/g, '-')}.png`; a.click(); });
  const exportPdf = () => withNames(async () => {
    const { url, w, h } = renderPng();
    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF({ orientation: w >= h ? 'landscape' : 'portrait', unit: 'pt', format: 'letter' });
    const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight(), m = 36;
    pdf.setFontSize(16); pdf.text(event ? `${event.name} — floor plan` : plan.name, m, m);
    const k = Math.min((pw - 2 * m) / w, (ph - 2 * m - 24) / h);
    // 'FAST' = Flate-compress the image. Without it jsPDF embeds raw pixels: an 11 MB PDF for one floor plan.
    pdf.addImage(url, 'PNG', m, m + 16, w * k, h * k, undefined, 'FAST');
    const rows = doc.objects.filter((o) => o.kind === 'table').map((o) => `${o.label ?? '?'}  ${vendorNames.get(unitKeyOf(o)) ?? '— open —'}`).sort();
    if (rows.length) { pdf.addPage(); pdf.setFontSize(14); pdf.text('Tables and vendors', m, m); pdf.setFontSize(10); rows.forEach((r, i) => { const col = Math.floor(i / 48); pdf.text(r, m + col * 180, m + 22 + (i % 48) * 13); }); }
    pdf.save(`${plan.name.replace(/\W+/g, '-')}.pdf`);
  });

  /* ── render helpers ── */
  const paintOf = (o: PlanObject): Paint => {
    if (o.kind !== 'table') return staticPaint(o);
    const t = tierMap.get(o.tierKey ?? 'standard');
    const blocked = o.staffStatus && o.staffStatus !== 'available';
    const vName = showNames ? vendorNames.get(unitKeyOf(o)) : undefined;
    return { fill: o.sellable === false ? '#F1F2F7' : blocked ? '#ECEEF4' : '#FFFFFF', stroke: t?.color ?? '#2A2E4F', strokeWidth: 2, text: vName ?? o.label, subText: vName ? o.label : o.unitId ? 'merged' : blocked ? o.staffStatus!.replace('_', ' ') : undefined, dash: o.sellable === false ? [3, 3] : undefined };
  };
  const objs = useMemo(() => [...doc.objects].sort((a, b) => a.z - b.z), [doc.objects]);
  const stageDraggable = tool === 'pan' || spaceDown;
  const single = selected.length === 1 ? selected[0] : null;
  const selTables = selected.filter((o) => o.kind === 'table');

  return (
    <div className="flex flex-col h-[calc(100vh-120px)] min-h-[640px] -mx-4 sm:-mx-8 -mb-8 border-t border-line">
      {/* top bar */}
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 bg-white border-b border-line">
        <div className="flex rounded-[10px] border border-line overflow-hidden" role="toolbar" aria-label="Tools">
          {([['select', 'Select (V)'], ['pan', 'Pan (H)'], ['polygon', 'Draw shape'], ['calibrate', 'Calibrate']] as [Tool, string][]).map(([t, l]) => (
            <button key={t} onClick={() => { setTool(t); setPoly([]); setCalib([]); if (t === 'calibrate' && !cur.bg) setPanelMsg('Upload a background image first, then calibrate.'); }} disabled={!canEdit && t !== 'select' && t !== 'pan'} className={cx('px-3 py-1.5 text-sm border-r border-line last:border-r-0', tool === t ? 'bg-ink text-white' : 'hover:bg-paper')}>{l}</button>
          ))}
        </div>
        <Button size="sm" variant="secondary" onClick={undo} disabled={!past.current.length}>Undo</Button>
        <Button size="sm" variant="secondary" onClick={redo} disabled={!future.current.length}>Redo</Button>
        <Button size="sm" variant="secondary" onClick={() => setModal('rows')} disabled={!canEdit}>Add row / grid</Button>
        <span className="mx-1 h-6 w-px bg-line" />
        <Button size="sm" variant="ghost" onClick={() => setView((v) => ({ ...v, scale: v.scale * 1.2 }))}>Zoom in</Button>
        <Button size="sm" variant="ghost" onClick={() => setView((v) => ({ ...v, scale: v.scale / 1.2 }))}>Zoom out</Button>
        <Button size="sm" variant="ghost" onClick={fitView}>Fit</Button>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span aria-live="polite" className={cx('tabular', save.state === 'error' || save.state === 'conflict' ? 'text-danger' : 'text-muted')}>
            {!canEdit ? 'View only' : save.state === 'saved' ? `Saved · revision ${revision.current}` : save.state === 'saving' ? 'Saving…' : save.state === 'dirty' ? 'Unsaved changes' : save.state === 'conflict' ? 'Edited elsewhere' : 'Save failed'}
          </span>
          {save.state === 'conflict' && <Button size="sm" variant="secondary" onClick={() => window.location.reload()}>Reload latest</Button>}
          {save.state === 'error' && <Button size="sm" variant="secondary" onClick={() => setSave((s) => ({ ...s, state: 'dirty' }))}>Retry</Button>}
          <Button size="sm" variant="secondary" onClick={exportPng}>PNG</Button>
          <Button size="sm" variant="secondary" onClick={exportPdf}>PDF</Button>
        </div>
      </div>
      {(save.message && save.state !== 'saved') || save.warnings.length > 0 ? <div className={cx('px-4 py-2 text-sm border-b', save.state === 'error' || save.state === 'conflict' ? 'bg-danger-tint text-danger border-danger/20' : 'bg-warn-tint text-warn border-warn/20')}>{save.state === 'error' || save.state === 'conflict' ? save.message : save.warnings.join(' ')}</div> : null}

      <div className="flex flex-1 min-h-0">
        {/* library */}
        <aside className="w-44 shrink-0 bg-white border-r border-line overflow-y-auto p-3 hidden md:block" aria-label="Object library">
          {LIBRARY.map((g) => (
            <div key={g.group} className="mb-4">
              <p className="text-xs font-semibold text-muted mb-1.5">{g.group}</p>
              <div className="flex flex-col gap-1">{g.items.map((it) => <button key={it.label} disabled={!canEdit} onClick={() => add(it)} className="text-left text-sm rounded-[8px] px-2 py-1.5 hover:bg-paper border border-transparent hover:border-line disabled:opacity-40">{it.label}</button>)}</div>
            </div>
          ))}
        </aside>

        {/* canvas */}
        <div ref={wrap} className={cx('flex-1 min-w-0 relative bg-[#EEF0F5]', stageDraggable ? 'cursor-grab' : tool === 'polygon' || tool === 'calibrate' ? 'cursor-crosshair' : '')}>
          <Stage ref={stageRef} width={size.w} height={size.h} scaleX={view.scale} scaleY={view.scale} x={view.x} y={view.y} draggable={stageDraggable}
            onDragEnd={(e) => { if (e.target === stageRef.current) setView((v) => ({ ...v, x: e.target.x(), y: e.target.y() })); }}
            onWheel={(e) => { e.evt.preventDefault(); const st = stageRef.current!; const p = st.getPointerPosition()!; const f = e.evt.deltaY > 0 ? 1 / 1.1 : 1.1; setView((v) => { const s = Math.max(0.6, Math.min(80, v.scale * f)); return { scale: s, x: p.x - ((p.x - v.x) / v.scale) * s, y: p.y - ((p.y - v.y) / v.scale) * s }; }); }}
            onMouseDown={onStageDown} onTouchStart={onStageDown} onMouseMove={onStageMove} onMouseUp={onStageUp} onTouchEnd={onStageUp} onDblClick={() => tool === 'polygon' && finishPolygon()}>
            <Layer>
              <Rect name="floor" width={cur.w} height={cur.l} fill="#FFFFFF" shadowColor="#171A33" shadowOpacity={0.08} shadowBlur={12} />
              {bgImg && cur.bg && <KImage name="bg" image={bgImg} x={cur.bg.xFt} y={cur.bg.yFt} width={cur.bg.widthFt} height={cur.bg.heightFt} opacity={cur.bg.opacity} />}
            </Layer>
            <Layer ref={gridRef} listening={false}>{doc.settings.showGrid && <GridLines w={cur.w} h={cur.l} step={doc.settings.gridFt} />}</Layer>
            <Layer>
              {objs.filter((o) => layers[o.layer].visible).map((o) => (
                <Group key={o.id} id={o.id} {...objectGroupProps(o)} draggable={tool === 'select' && !spaceDown && editable(o)}
                  onMouseDown={(e) => { if (tool !== 'select') return; e.cancelBubble = true; const add2 = e.evt.shiftKey; if (add2 && sel.includes(o.id)) setSel((s) => s.filter((x) => x !== o.id)); else if (!sel.includes(o.id) || add2) selectWithGroups([o.id], add2); }}
                  onTap={() => tool === 'select' && selectWithGroups([o.id], false)}
                  onDragStart={(e) => onDragStart(e, o)} onDragMove={(e) => onDragMove(e, o)} onDragEnd={(e) => onDragEnd(e, o)} onTransformEnd={onTransformEnd}>
                  <PlanShape o={o} paint={paintOf(o)} />
                  {o.locked && <Rect width={o.w} height={o.h} stroke="#8A90A8" strokeWidth={1} dash={[2, 2]} strokeScaleEnabled={false} listening={false} />}
                </Group>
              ))}
              <Transformer ref={trRef} rotateEnabled rotationSnaps={snap15 ? Array.from({ length: 24 }, (_, i) => i * 15) : []} rotationSnapTolerance={snap15 ? 8 : 0} keepRatio={false} ignoreStroke anchorSize={8} borderStroke="#2B36D9" anchorStroke="#2B36D9" boundBoxFunc={(o, n) => (n.width < 4 || n.height < 4 ? o : n)} />
              {guides.v.map((x, i) => <Line key={`v${i}`} points={[x, -1000, x, 3000]} stroke="#E0337E" strokeWidth={1} strokeScaleEnabled={false} dash={[4, 4]} listening={false} />)}
              {guides.h.map((y, i) => <Line key={`h${i}`} points={[-1000, y, 3000, y]} stroke="#E0337E" strokeWidth={1} strokeScaleEnabled={false} dash={[4, 4]} listening={false} />)}
              {marquee && <Rect x={Math.min(marquee.x1, marquee.x2)} y={Math.min(marquee.y1, marquee.y2)} width={Math.abs(marquee.x2 - marquee.x1)} height={Math.abs(marquee.y2 - marquee.y1)} fill="rgba(43,54,217,.08)" stroke="#2B36D9" strokeWidth={1} strokeScaleEnabled={false} listening={false} />}
              {tool === 'polygon' && poly.length > 0 && <Line points={[...poly, ...(pointer ? [snapV(pointer.x), snapV(pointer.y)] : [])]} stroke="#2B36D9" strokeWidth={2} strokeScaleEnabled={false} dash={[6, 4]} listening={false} />}
              {calib.map((p, i) => <Circle key={i} x={p.x} y={p.y} radius={0.6} fill="#E0337E" listening={false} />)}
            </Layer>
          </Stage>
          <div className="absolute left-3 bottom-3 text-xs bg-white/90 border border-line rounded-[8px] px-2 py-1 tabular text-muted">
            {cur.w} × {cur.l} ft {pointer && `· ${pointer.x.toFixed(1)}, ${pointer.y.toFixed(1)} ft`}
            {tool === 'polygon' && ' · click to add points, double-click or Enter to finish'}{tool === 'calibrate' && ' · click two points a known distance apart'}
          </div>
        </div>

        {/* inspector */}
        <aside className="w-80 shrink-0 bg-white border-l border-line overflow-y-auto p-4 space-y-5 text-sm" aria-label="Inspector">
          {panelMsg && <div className="rounded-[8px] bg-cobalt-tint text-cobalt-dark px-3 py-2 flex gap-2"><span className="flex-1">{panelMsg}</span><button onClick={() => setPanelMsg(null)} aria-label="Dismiss">×</button></div>}
          {single ? <ObjectInspector o={single} tiers={tiers} canEdit={editable(single)} onChange={(p) => update([single.id], p)} />
            : selected.length > 1 ? (
              <section className="space-y-3">
                <h3 className="font-semibold text-base">{selected.length} selected</h3>
                {selTables.length > 0 && <>
                  <Field label="Tier"><select className="input" onChange={(e) => update(selTables.map((t) => t.id), { tierKey: e.target.value })} defaultValue=""><option value="" disabled>Set tier for {selTables.length} tables…</option>{tiers.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select></Field>
                  <Field label="Status"><select className="input" onChange={(e) => update(selTables.map((t) => t.id), { staffStatus: e.target.value as PlanObject['staffStatus'] })} defaultValue=""><option value="" disabled>Set status…</option><option value="available">Available</option><option value="reserved">Reserved by staff</option><option value="blocked">Blocked</option><option value="not_for_sale">Not for sale</option></select></Field>
                  <BulkPrice onApply={(c) => update(selTables.map((t) => t.id), { priceOverrideCents: c })} />
                  <Field label="Chairs per table"><input className="input" type="number" min={0} max={12} placeholder="e.g. 2" onBlur={(e) => e.target.value !== '' && update(selTables.map((t) => t.id), { chairs: Number(e.target.value) })} /></Field>
                </>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={group}>Group</Button><Button size="sm" variant="secondary" onClick={ungroup}>Ungroup</Button>
                  {selTables.length > 1 && <Button size="sm" variant="secondary" onClick={merge}>Merge into one unit</Button>}
                  <Button size="sm" variant="secondary" onClick={unmerge}>Unmerge</Button>
                  <Button size="sm" variant="secondary" onClick={() => update(sel, (o) => ({ locked: !o.locked }))}>Lock / unlock</Button>
                </div>
              </section>
            ) : (
              <PlanSettings cur={cur} canEdit={canEdit} snap15={snap15} setSnap15={setSnap15} onDims={(w, l) => commit({ w, l })} onSettings={(s) => commit({ doc: { ...doc, settings: { ...doc.settings, ...s } } })}
                onBg={(bg) => commit({ bg })} onUpload={uploadBackground} onCalibrate={() => setTool('calibrate')} />
            )}
          {selected.length > 0 && (
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              <Button size="sm" variant="secondary" onClick={() => rotateBy(-15)}>⟲ 15°</Button><Button size="sm" variant="secondary" onClick={() => rotateBy(15)}>⟳ 15°</Button>
              <Button size="sm" variant="secondary" onClick={duplicate}>Duplicate</Button>
              <Button size="sm" variant="secondary" onClick={() => zorder(1)}>Bring front</Button><Button size="sm" variant="secondary" onClick={() => zorder(-1)}>Send back</Button>
              <Button size="sm" variant="danger" onClick={remove}>Delete</Button>
            </div>
          )}
          <section>
            <h3 className="font-semibold mb-2">Layers</h3>
            {LAYERS.map((l) => (
              <div key={l} className="flex items-center justify-between py-1">
                <span className="capitalize">{l} <span className="text-muted">({doc.objects.filter((o) => o.layer === l).length})</span></span>
                <span className="flex gap-3">
                  <label className="flex items-center gap-1"><input type="checkbox" checked={layers[l].visible} onChange={(e) => setLayers((s) => ({ ...s, [l]: { ...s[l], visible: e.target.checked } }))} />Show</label>
                  <label className="flex items-center gap-1"><input type="checkbox" checked={layers[l].locked} onChange={(e) => setLayers((s) => ({ ...s, [l]: { ...s[l], locked: e.target.checked } }))} />Lock</label>
                </span>
              </div>
            ))}
            {event && <label className="flex items-center gap-2 mt-2"><input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} />Show vendor names on sold tables</label>}
          </section>
          {event && <TierEditor eventId={event.id} tiers={tiers} setTiers={setTiers} canEdit={canEdit} />}
          <section>
            <h3 className="font-semibold mb-2">Versions & templates</h3>
            <div className="flex flex-wrap gap-2 mb-2"><Button size="sm" variant="secondary" disabled={!canEdit} onClick={() => setModal('version')}>Save named version</Button>{!plan.isTemplate && <Button size="sm" variant="secondary" disabled={!canEdit} onClick={() => setModal('template')}>Save as venue template</Button>}</div>
            <ul className="space-y-1 max-h-48 overflow-y-auto">
              {versions.map((v) => <li key={v.id} className="flex items-center justify-between gap-2"><span className="truncate">{v.name} <span className="text-muted">r{v.revision}</span></span>
                <button className="link text-xs" disabled={!canEdit} onClick={async () => { if (!confirm(`Restore “${v.name}”? Current layout stays in undo history until you reload.`)) return; try { await api(`admin/floor-plans/${plan.id}/versions/${v.id}/restore`, { method: 'POST', body: {} }); window.location.reload(); } catch (e) { setPanelMsg((e as Error).message); } }}>Restore</button></li>)}
              {!versions.length && <li className="text-muted">No named versions yet.</li>}
            </ul>
          </section>
          <p className="text-xs text-muted">Shortcuts: Del delete · ⌘/Ctrl+Z undo · ⌘/Ctrl+Shift+Z redo · ⌘/Ctrl+D duplicate · ⌘/Ctrl+G group · arrows nudge (Shift = 1 ft) · hold Space to pan · Shift-click or drag to multi-select.</p>
        </aside>
      </div>

      <RowsModal open={modal === 'rows'} onClose={() => setModal(null)} tiers={tiers} onAdd={(objs) => { const base = Math.max(0, ...doc.objects.map((x) => x.z)) + 1; setObjects((o) => [...o, ...objs.map((x, i) => ({ ...x, z: base + i }))]); setSel(objs.map((o) => o.id)); setModal(null); }} taken={tableLabels()} />
      <NameModal open={modal === 'version'} title="Save named version" label="Version name" placeholder="Before moving the stage" onClose={() => setModal(null)} onSubmit={async (name) => { const v = await api<{ id: string; name: string; revision: number; createdAt: string }>(`admin/floor-plans/${plan.id}/versions`, { body: { name } }); setVersions((vs) => [v, ...vs]); setPanelMsg(`Saved version “${name}”.`); }} />
      <NameModal open={modal === 'template'} title="Save as venue template" label="Template name" placeholder="Riverside Hall — 80 tables" onClose={() => setModal(null)} onSubmit={async (name) => { await api(`admin/floor-plans/${plan.id}/template`, { body: { name } }); setPanelMsg(`Template “${name}” saved. Use it when creating the next event at this venue.`); }} />
    </div>
  );
}

function useImageEl(url?: string | null) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => { if (!url) { setImg(null); return; } const i = new window.Image(); i.onload = () => setImg(i); i.src = url; }, [url]);
  return img;
}

function NumberField({ label, value, onCommit, step = 0.5, min, disabled, suffix }: { label: string; value: number; onCommit: (v: number) => void; step?: number; min?: number; disabled?: boolean; suffix?: string }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return <Field label={label}><div className="flex items-center gap-1"><input className="input tabular" type="number" step={step} min={min} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} onBlur={() => { const n = Number(v); if (Number.isFinite(n) && n !== value && (min === undefined || n >= min)) onCommit(n); else setV(String(value)); }} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />{suffix && <span className="text-muted">{suffix}</span>}</div></Field>;
}

function ObjectInspector({ o, tiers, canEdit, onChange }: { o: PlanObject; tiers: Tier[]; canEdit: boolean; onChange: (p: Partial<PlanObject>) => void }) {
  const tier = tiers.find((t) => t.key === o.tierKey);
  const [label, setLabel] = useState(o.label ?? '');
  useEffect(() => setLabel(o.label ?? ''), [o.label, o.id]);
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between"><h3 className="font-semibold text-base">{KIND_META[o.kind].label}{o.shape !== 'rect' && o.kind === 'table' ? ` · ${o.shape.replace('_', ' ')}` : ''}</h3><label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={!!o.locked} onChange={(e) => onChange({ locked: e.target.checked })} />Locked</label></div>
      <Field label={o.kind === 'table' ? 'Table number' : 'Label'}><input className="input" value={label} disabled={!canEdit} onChange={(e) => setLabel(e.target.value)} onBlur={() => label !== o.label && onChange({ label: label.slice(0, 60) })} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Width" suffix="ft" value={o.w} min={0.3} disabled={!canEdit} onCommit={(w) => onChange({ w, points: o.points?.map((p, i) => (i % 2 ? p : p * (w / o.w))) })} />
        <NumberField label="Depth" suffix="ft" value={o.h} min={0.3} disabled={!canEdit} onCommit={(h) => onChange({ h, points: o.points?.map((p, i) => (i % 2 ? p * (h / o.h) : p)) })} />
        <NumberField label="X (center)" suffix="ft" value={o.x} disabled={!canEdit} onCommit={(x) => onChange({ x })} />
        <NumberField label="Y (center)" suffix="ft" value={o.y} disabled={!canEdit} onCommit={(y) => onChange({ y })} />
        <NumberField label="Rotation" suffix="°" step={15} value={o.rotation} disabled={!canEdit} onCommit={(r) => onChange({ rotation: ((r % 360) + 360) % 360 })} />
        {['L', 'U', 'T'].includes(o.shape) && <NumberField label="Arm width" suffix="ft" value={o.armFt ?? 2.5} min={0.5} disabled={!canEdit} onCommit={(armFt) => onChange({ armFt })} />}
      </div>
      {o.kind === 'table' && <>
        <label className="flex items-center gap-2"><input type="checkbox" checked={o.sellable !== false} disabled={!canEdit} onChange={(e) => onChange({ sellable: e.target.checked })} />Sellable table</label>
        <Field label="Tier" hint={tier ? `Default ${money(tier.priceRegularCents)}${tier.priceEarlyCents != null ? ` · early ${money(tier.priceEarlyCents)}` : ''}` : undefined}>
          <select className="input" value={o.tierKey ?? 'standard'} disabled={!canEdit} onChange={(e) => onChange({ tierKey: e.target.value })}>{tiers.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select>
        </Field>
        <BulkPrice key={o.id} current={o.priceOverrideCents ?? null} onApply={(c) => onChange({ priceOverrideCents: c })} />
        <Field label="Status"><select className="input" value={o.staffStatus ?? 'available'} disabled={!canEdit} onChange={(e) => onChange({ staffStatus: e.target.value as PlanObject['staffStatus'] })}><option value="available">Available</option><option value="reserved">Reserved by staff</option><option value="blocked">Blocked</option><option value="not_for_sale">Not for sale</option></select></Field>
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="Chairs" step={1} min={0} value={o.chairs ?? 0} disabled={!canEdit} onCommit={(chairs) => onChange({ chairs: Math.round(chairs) })} />
          <Field label="Chair side"><select className="input" value={o.chairSide ?? 'back'} disabled={!canEdit} onChange={(e) => onChange({ chairSide: e.target.value as 'back' })}><option value="back">Back</option><option value="front">Front</option><option value="both">Both</option></select></Field>
        </div>
        <Field label="Customer side" hint="Where shoppers stand; wayfinding routes end here."><select className="input" value={o.customerSide ?? 'front'} disabled={!canEdit} onChange={(e) => onChange({ customerSide: e.target.value as 'front' })}>{['front', 'back', 'left', 'right'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</select></Field>
        <fieldset><legend className="label">Included</legend><div className="grid grid-cols-2 gap-1">{INCLUSION_OPTIONS.map((i) => <label key={i} className="flex items-center gap-1.5"><input type="checkbox" disabled={!canEdit} checked={(o.inclusions ?? []).includes(i)} onChange={(e) => onChange({ inclusions: e.target.checked ? [...(o.inclusions ?? []), i] : (o.inclusions ?? []).filter((x) => x !== i) })} />{INCLUSION_LABELS[i]}</label>)}</div></fieldset>
        {o.unitId && <p className="text-xs text-muted">Merged with other tables: sold together as one unit.</p>}
      </>}
    </section>
  );
}

function BulkPrice({ current, onApply }: { current?: number | null; onApply: (cents: number | null) => void }) {
  const [v, setV] = useState(current != null ? centsToDollars(current) : '');
  return <Field label="Price override" hint="Leave empty to use the tier price."><div className="flex gap-2"><div className="relative flex-1"><span className="absolute left-3 top-2 text-muted">$</span><input className="input pl-6 tabular" inputMode="decimal" value={v} placeholder="Tier price" onChange={(e) => setV(e.target.value)} /></div><Button size="sm" variant="secondary" onClick={() => onApply(v.trim() === '' ? null : dollarsToCents(v))}>Apply</Button></div></Field>;
}

function PlanSettings({ cur, canEdit, snap15, setSnap15, onDims, onSettings, onBg, onUpload, onCalibrate }: { cur: Snap; canEdit: boolean; snap15: boolean; setSnap15: (b: boolean) => void; onDims: (w: number, l: number) => void; onSettings: (s: Partial<PlanDocument['settings']>) => void; onBg: (bg: PlanBackground | null) => void; onUpload: (f: File) => void; onCalibrate: () => void }) {
  const s = cur.doc.settings;
  return (
    <section className="space-y-3">
      <h3 className="font-semibold text-base">Venue & canvas</h3>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Venue width" suffix="ft" step={1} min={10} value={cur.w} disabled={!canEdit} onCommit={(w) => onDims(w, cur.l)} />
        <NumberField label="Venue length" suffix="ft" step={1} min={10} value={cur.l} disabled={!canEdit} onCommit={(l) => onDims(cur.w, l)} />
        <NumberField label="Grid size" suffix="ft" step={0.5} min={0.25} value={s.gridFt} disabled={!canEdit} onCommit={(gridFt) => onSettings({ gridFt })} />
        <NumberField label="Min aisle" suffix="ft" step={0.5} min={1} value={s.minAisleFt} disabled={!canEdit} onCommit={(minAisleFt) => onSettings({ minAisleFt })} />
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={s.showGrid} onChange={(e) => onSettings({ showGrid: e.target.checked })} />Show grid</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={s.snap} onChange={(e) => onSettings({ snap: e.target.checked })} />Snap to grid</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={snap15} onChange={(e) => setSnap15(e.target.checked)} />Rotate in 15° steps</label>
      </div>
      <div className="border-t border-line pt-3 space-y-2">
        <h4 className="font-medium">Background to trace</h4>
        <label className={cx('block', !canEdit && 'opacity-50')}><span className="sr-only">Upload background</span><input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" disabled={!canEdit} onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} className="text-xs" /></label>
        <p className="hint">PNG, JPG or WebP. PDF pages must be exported as an image first.</p>
        {cur.bg && <>
          <Field label={`Opacity ${Math.round(cur.bg.opacity * 100)}%`}><input type="range" min={0.1} max={1} step={0.05} value={cur.bg.opacity} onChange={(e) => onBg({ ...cur.bg!, opacity: Number(e.target.value) })} className="w-full" /></Field>
          <div className="flex gap-2 flex-wrap"><Button size="sm" variant="secondary" onClick={onCalibrate}>Calibrate scale</Button><Button size="sm" variant="ghost" onClick={() => onBg(null)}>Remove</Button></div>
        </>}
      </div>
    </section>
  );
}

function TierEditor({ eventId, tiers, setTiers, canEdit }: { eventId: string; tiers: Tier[]; setTiers: (t: Tier[]) => void; canEdit: boolean }) {
  const [draft, setDraft] = useState(tiers.map((t) => ({ ...t, e: centsToDollars(t.priceEarlyCents), r: centsToDollars(t.priceRegularCents), l: centsToDollars(t.priceLateCents) })));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <section>
      <h3 className="font-semibold mb-1">Tier prices</h3>
      <p className="text-xs text-muted mb-2">Early · regular · late. Cut-off dates are set on the event.</p>
      <div className="space-y-2">{draft.map((t, i) => (
        <div key={t.key} className="grid grid-cols-[1fr_repeat(3,64px)] gap-1 items-center">
          <span className="flex items-center gap-1.5 truncate"><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: t.color }} />{t.name}</span>
          {(['e', 'r', 'l'] as const).map((k) => <input key={k} aria-label={`${t.name} ${k === 'e' ? 'early' : k === 'r' ? 'regular' : 'late'} price`} className="input px-1.5 py-1 text-xs tabular" value={t[k]} placeholder={k === 'r' ? '0' : '—'} disabled={!canEdit} onChange={(e) => setDraft((d) => d.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />)}
        </div>
      ))}</div>
      {msg && <p className="text-xs mt-2 text-muted">{msg}</p>}
      <Button size="sm" variant="secondary" className="mt-2" busy={busy} disabled={!canEdit} onClick={async () => {
        setBusy(true); setMsg(null);
        try {
          const body = draft.map((t) => ({ key: t.key, name: t.name, color: t.color, priceEarlyCents: t.e.trim() ? dollarsToCents(t.e) : null, priceRegularCents: dollarsToCents(t.r || '0'), priceLateCents: t.l.trim() ? dollarsToCents(t.l) : null }));
          const saved = await api<Tier[]>(`admin/events/${eventId}/tiers`, { method: 'PUT', body: { tiers: body } }); setTiers(saved); setMsg('Tier prices saved.');
        } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
      }}>Save tier prices</Button>
    </section>
  );
}

function RowsModal({ open, onClose, onAdd, tiers, taken }: { open: boolean; onClose: () => void; onAdd: (o: PlanObject[]) => void; tiers: Tier[]; taken: Set<string> }) {
  const [f, setF] = useState({ rows: 2, cols: 10, w: 8, h: 2.5, gapX: 0, gapY: 6, x: 10, y: 10, letter: 'A', start: 1, tier: 'standard', chairs: 2 });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((s) => ({ ...s, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value }));
  const labels = Array.from({ length: f.rows * f.cols }, (_, i) => gridLabel(Math.floor(i / f.cols), i % f.cols, f.letter, f.start));
  const clash = labels.filter((l) => taken.has(l));
  return (
    <Modal open={open} onClose={onClose} title="Add a row or grid of tables" wide>
      <div className="grid sm:grid-cols-4 gap-3 text-sm">
        {([['rows', 'Rows'], ['cols', 'Tables per row'], ['w', 'Table width (ft)'], ['h', 'Table depth (ft)'], ['gapX', 'Gap between tables (ft)'], ['gapY', 'Aisle between rows (ft)'], ['x', 'Start X (ft)'], ['y', 'Start Y (ft)'], ['start', 'First number'], ['chairs', 'Chairs per table']] as [keyof typeof f, string][]).map(([k, l]) => <Field key={k} label={l}><input className="input" type="number" step={k === 'h' || k === 'w' ? 0.5 : 1} min={k === 'rows' || k === 'cols' ? 1 : 0} value={f[k] as number} onChange={set(k)} /></Field>)}
        <Field label="First row letter"><input className="input" maxLength={1} value={f.letter} onChange={set('letter')} /></Field>
        <Field label="Tier"><select className="input" value={f.tier} onChange={set('tier')}>{tiers.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select></Field>
      </div>
      <p className="text-sm text-muted mt-3">Creates {f.rows * f.cols} tables numbered {labels[0]}–{labels[labels.length - 1]}.{clash.length > 0 && <span className="text-danger"> {clash.length} numbers already exist ({clash.slice(0, 4).join(', ')}…).</span>}</p>
      <div className="flex justify-end gap-2 mt-4"><Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button disabled={f.rows * f.cols > 400 || f.rows < 1 || f.cols < 1} onClick={() => onAdd(labels.map((label, i) => {
          const r = Math.floor(i / f.cols), c = i % f.cols;
          return { id: uid('table'), kind: 'table', shape: 'rect', x: f.x + c * (f.w + f.gapX) + f.w / 2, y: f.y + r * (f.h + f.gapY) + f.h / 2, w: f.w, h: f.h, rotation: 0, layer: 'tables', z: 0, label, sellable: true, tierKey: f.tier, chairs: f.chairs, chairSide: 'back', customerSide: 'front', inclusions: ['chairs'], staffStatus: 'available' } as PlanObject;
        }))}>Add {f.rows * f.cols} tables</Button></div>
    </Modal>
  );
}

function NameModal({ open, onClose, title, label, placeholder, onSubmit }: { open: boolean; onClose: () => void; title: string; label: string; placeholder: string; onSubmit: (name: string) => Promise<void> }) {
  const [name, setName] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { await onSubmit(name.trim()); setName(''); onClose(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } }} className="space-y-3">
        <Field label={label}><input className="input" required minLength={1} maxLength={80} value={name} placeholder={placeholder} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        {err && <p className="text-sm text-danger">{err}</p>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} type="submit">Save</Button></div>
      </form>
    </Modal>
  );
}
