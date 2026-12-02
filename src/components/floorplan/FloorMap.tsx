'use client';
// Read-only interactive map used for vendor booking, the guest map and staff table pickers.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Group, Image as KImage, Layer, Rect, Stage } from 'react-konva';
import type Konva from 'konva';
import { unitKeyOf, type PlanBackground, type PlanDocument, type PlanObject } from '@/shared/floorplan';
import { PlanShape, staticPaint, objectGroupProps, type Paint } from './shapes';

export interface MapTableState { id: string; unitKey: string; label: string; status: string; mine: 'held' | 'booked' | null; tierColor: string; tierName: string; priceCents: number; vendor: { name: string; slug: string; logoUrl: string | null } | null; widthFt: number; depthFt: number; chairs: number; inclusions: string[] }
export type MapMode = 'vendor' | 'guest' | 'staff' | 'pick';
export interface FloorMapHandle { exportPng: (pixelRatio?: number) => string | null }

function useImage(url?: string | null) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => { if (!url) { setImg(null); return; } const i = new window.Image(); i.onload = () => setImg(i); i.src = url; }, [url]);
  return img;
}

function paintFor(o: PlanObject, t: MapTableState | undefined, mode: MapMode, selected: boolean, highlighted: boolean): Paint {
  if (o.kind !== 'table' || !t) return staticPaint(o);
  if (selected) return { fill: '#2B36D9', stroke: '#1E27A8', strokeWidth: 2, text: t.label, textColor: '#fff' };
  if (t.mine === 'held') return { fill: '#C9CDFB', stroke: '#2B36D9', strokeWidth: 2, text: t.label, subText: 'Your hold' };
  if (t.mine === 'booked') return { fill: '#2B36D9', stroke: '#1E27A8', strokeWidth: 2, text: t.label, subText: 'Yours', textColor: '#fff' };
  switch (t.status) {
    case 'available': return { fill: highlighted ? '#E3F6F1' : '#FFFFFF', stroke: t.tierColor, strokeWidth: 2.2, text: t.label };
    case 'on_hold': return { fill: '#FFF1D6', stroke: '#D98A06', dash: [4, 3], text: t.label, subText: 'On hold' };
    case 'sold': return mode === 'guest' || mode === 'staff'
      ? { fill: highlighted ? '#2B36D9' : '#E9EAF6', stroke: highlighted ? '#1E27A8' : '#5B6378', text: t.vendor?.name ?? t.label, subText: t.label, textColor: highlighted ? '#fff' : '#171A33' }
      : { fill: '#5B6378', stroke: '#5B6378', text: t.label, subText: 'Sold', textColor: '#fff' };
    case 'reserved': return { fill: '#EFE8FC', stroke: '#7C4DDB', text: t.label, subText: 'Reserved' };
    // Blocked (staff closed it) and not for sale used to share one unlabeled grey, so vendors couldn't tell them apart.
    case 'blocked': return { fill: '#F6E3E1', stroke: '#B4473D', dash: [2, 2], text: t.label, subText: 'Blocked', textColor: '#8A2F27' };
    case 'not_for_sale': return { fill: '#ECEEF4', stroke: '#B7BCCB', text: t.label, subText: 'Not for sale', textColor: '#8A90A8' };
    default: return { fill: '#ECEEF4', stroke: '#B7BCCB', text: t.label, textColor: '#8A90A8' };
  }
}

export const FloorMap = forwardRef<FloorMapHandle, {
  document: PlanDocument; widthFt: number; lengthFt: number; background?: PlanBackground | null; tables: MapTableState[]; mode: MapMode;
  selectedIds?: string[]; highlightIds?: string[]; onTableClick?: (t: MapTableState) => void; onTableHover?: (t: MapTableState | null) => void; height?: number;
}>(function FloorMap(p, ref) {
  const wrap = useRef<HTMLDivElement>(null);
  const stage = useRef<Konva.Stage>(null);
  const [size, setSize] = useState({ w: 600, h: p.height ?? 520 });
  const [view, setView] = useState<{ scale: number; x: number; y: number } | null>(null);
  const bg = useImage(p.background?.url);
  const byUnit = useMemo(() => new Map(p.tables.map((t) => [t.unitKey, t])), [p.tables]);
  const fit = useCallback((w: number, h: number) => { const s = Math.min(w / (p.widthFt + 4), h / (p.lengthFt + 4)); return { scale: s, x: (w - p.widthFt * s) / 2, y: (h - p.lengthFt * s) / 2 }; }, [p.widthFt, p.lengthFt]);

  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => { const w = el.clientWidth, h = p.height ?? Math.max(320, Math.min(640, w * (p.lengthFt / p.widthFt) + 20)); setSize({ w, h }); setView(fit(w, h)); });
    ro.observe(el); return () => ro.disconnect();
  }, [fit, p.height, p.lengthFt, p.widthFt]);

  useImperativeHandle(ref, () => ({
    exportPng: (pixelRatio = 2) => {
      const st = stage.current; if (!st) return null;
      const prev = { s: st.scaleX(), x: st.x(), y: st.y() };
      const s = 12; st.scale({ x: s, y: s }); st.position({ x: 0, y: 0 });
      const url = st.toDataURL({ x: 0, y: 0, width: p.widthFt * s, height: p.lengthFt * s, pixelRatio: pixelRatio / 2 * 2 });
      st.scale({ x: prev.s, y: prev.s }); st.position({ x: prev.x, y: prev.y });
      return url;
    },
  }), [p.widthFt, p.lengthFt]);

  const zoom = (factor: number, center?: { x: number; y: number }) => setView((v) => {
    if (!v) return v; const c = center ?? { x: size.w / 2, y: size.h / 2 };
    const s = Math.max(0.5, Math.min(60, v.scale * factor));
    return { scale: s, x: c.x - ((c.x - v.x) / v.scale) * s, y: c.y - ((c.y - v.y) / v.scale) * s };
  });
  const lastPinch = useRef<number | null>(null);
  // The map sits inside scrolling pages: a plain wheel scrolls the page (it used to zoom and trap the scroll);
  // Ctrl/⌘ + wheel or a trackpad pinch (sent as ctrl + wheel) zooms. A short hint explains this.
  const [wheelHint, setWheelHint] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(hintTimer.current), []);
  const zoomKey = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  // Touch: while the whole floor is in view a vertical swipe scrolls the page; once zoomed in, swipes pan the map.
  const zoomedIn = !!view && view.scale > Math.min(size.w / (p.widthFt + 4), size.h / (p.lengthFt + 4)) * 1.02;
  const objs = useMemo(() => [...p.document.objects].sort((a, b) => a.z - b.z), [p.document.objects]);
  const selected = new Set(p.selectedIds ?? []), highlight = new Set(p.highlightIds ?? []);
  const clickable = (t?: MapTableState) => !!t && (p.mode === 'guest' ? !!t.vendor : p.mode === 'staff' ? true : t.status === 'available' || t.mine === 'held' || p.mode === 'pick');

  return (
    <div ref={wrap} className={`relative w-full select-none ${zoomedIn ? 'touch-none' : 'touch-pan-y'} rounded-card overflow-hidden bg-[#FBFBFD] border border-line`} style={{ height: size.h }}>
      {view && <Stage ref={stage} width={size.w} height={size.h} scaleX={view.scale} scaleY={view.scale} x={view.x} y={view.y} draggable
        onDragEnd={(e) => { if (e.target === stage.current) setView((v) => v && { ...v, x: e.target.x(), y: e.target.y() }); }}
        onWheel={(e) => {
          if (!e.evt.ctrlKey && !e.evt.metaKey) {
            setWheelHint(true); clearTimeout(hintTimer.current); hintTimer.current = setTimeout(() => setWheelHint(false), 1500);
            return; // let the page scroll
          }
          e.evt.preventDefault(); const ptr = stage.current!.getPointerPosition()!; zoom(e.evt.deltaY > 0 ? 1 / 1.12 : 1.12, ptr);
        }}
        onTouchMove={(e) => { const t = e.evt.touches; if (t.length !== 2) return; e.evt.preventDefault(); stage.current!.stopDrag(); const d = Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); if (lastPinch.current) zoom(d / lastPinch.current); lastPinch.current = d; }}
        onTouchEnd={() => { lastPinch.current = null; }}>
        <Layer>
          <Rect width={p.widthFt} height={p.lengthFt} fill="#FFFFFF" stroke="#C6CBDA" strokeWidth={1} strokeScaleEnabled={false} />
          {bg && p.background && <KImage image={bg} x={p.background.xFt} y={p.background.yFt} width={p.background.widthFt} height={p.background.heightFt} opacity={Math.min(p.background.opacity, 0.35)} listening={false} />}
          {objs.map((o) => {
            const t = o.kind === 'table' ? byUnit.get(unitKeyOf(o)) : undefined;
            const isSel = !!t && selected.has(t.id), isHi = !!t && highlight.has(t.id);
            const canClick = clickable(t);
            return (
              <Group key={o.id} {...objectGroupProps(o)} listening={o.kind === 'table'}
                onMouseEnter={(e) => { if (t) { p.onTableHover?.(t); e.target.getStage()!.container().style.cursor = canClick ? 'pointer' : 'default'; } }}
                onMouseLeave={(e) => { p.onTableHover?.(null); e.target.getStage()!.container().style.cursor = 'grab'; }}
                onClick={() => t && canClick && p.onTableClick?.(t)} onTap={() => t && (canClick ? p.onTableClick?.(t) : p.onTableHover?.(t))}>
                <PlanShape o={o} paint={paintFor(o, t, p.mode, isSel, isHi)} />
              </Group>
            );
          })}
        </Layer>
      </Stage>}
      {wheelHint && <div className="absolute inset-x-0 bottom-3 flex justify-center pointer-events-none" aria-hidden><span className="rounded-full bg-ink/80 text-white text-xs px-3 py-1.5">Hold {zoomKey} and scroll to zoom the map</span></div>}
      <div className="absolute right-3 top-3 flex flex-col gap-1">
        {[['+', () => zoom(1.25)], ['−', () => zoom(0.8)], ['⤢', () => setView(fit(size.w, size.h))]].map(([l, f]) => (
          <button key={l as string} onClick={f as () => void} className="w-9 h-9 rounded-[8px] bg-white border border-line shadow-sm text-lg hover:border-ink/30" aria-label={l === '+' ? 'Zoom in' : l === '−' ? 'Zoom out' : 'Fit to screen'}>{l as string}</button>
        ))}
      </div>
    </div>
  );
});

export function MapLegend({ mode }: { mode: MapMode }) {
  const items = mode === 'guest' ? [['#E9EAF6', '#5B6378', 'Vendor'], ['#FFFFFF', '#0E9F87', 'Open table']] : [['#FFFFFF', '#0E9F87', 'Available (border = tier)'], ['#2B36D9', '#1E27A8', 'Selected / yours'], ['#FFF1D6', '#D98A06', 'On hold'], ['#5B6378', '#5B6378', 'Sold'], ['#EFE8FC', '#7C4DDB', 'Reserved by staff'], ['#F6E3E1', '#B4473D', 'Blocked'], ['#ECEEF4', '#B7BCCB', 'Not for sale']];
  return <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">{items.map(([f, s, l]) => <span key={l} className="inline-flex items-center gap-1.5"><span className="w-4 h-3 rounded-[3px] border-2" style={{ background: f, borderColor: s }} />{l}</span>)}</div>;
}
