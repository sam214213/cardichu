'use client';
// Konva rendering of plan objects. Everything is drawn in FEET; the Stage scale converts to pixels.
import { Circle, Ellipse, Group, Line, Rect, Shape, Text } from 'react-konva';
import { KIND_META, shapePoints, type PlanObject } from '@/shared/floorplan';

export interface Paint { fill: string; stroke: string; strokeWidth?: number; text?: string; textColor?: string; subText?: string; dash?: number[]; opacity?: number }

function Chairs({ o, color }: { o: PlanObject; color: string }) {
  const n = o.chairs ?? 0;
  if (!n || !['rect', 'island', 'half_round'].includes(o.shape)) return null;
  const sides = o.shape === 'island' ? ['front', 'back'] : o.chairSide === 'both' ? ['front', 'back'] : [o.chairSide ?? 'back'];
  const per = Math.ceil(n / sides.length);
  return <>{sides.flatMap((side, si) => Array.from({ length: Math.min(per, n - si * per) }, (_, i) => (
    <Circle key={`${side}${i}`} x={(o.w / (per + 1)) * (i + 1)} y={side === 'front' ? o.h + 0.85 : -0.85} radius={0.6} fill="#fff" stroke={color} strokeWidth={1} strokeScaleEnabled={false} listening={false} />
  )))}</>;
}

export function PlanShape({ o, paint, id }: { o: PlanObject; paint: Paint; id?: string }) {
  const pts = shapePoints(o);
  const common = { fill: paint.fill, stroke: paint.stroke, strokeWidth: paint.strokeWidth ?? 1.2, strokeScaleEnabled: false, dash: paint.dash, opacity: paint.opacity ?? 1 };
  const isLabelOnly = o.kind === 'label';
  const fontSize = Math.max(0.9, Math.min(2.2, Math.min(o.w, o.h) * 0.55, o.w / Math.max(3, (paint.text ?? '').length * 0.62)));
  return (
    <>
      {o.kind === 'table' && <Chairs o={o} color={paint.stroke} />}
      {isLabelOnly ? null : o.shape === 'round' ? <Ellipse x={o.w / 2} y={o.h / 2} radiusX={o.w / 2} radiusY={o.h / 2} {...common} id={id} />
        : o.shape === 'half_round' ? <Shape {...common} id={id} sceneFunc={(ctx, s) => { ctx.beginPath(); ctx.moveTo(0, o.h); ctx.ellipse(o.w / 2, o.h, o.w / 2, o.h, 0, Math.PI, 2 * Math.PI); ctx.closePath(); ctx.fillStrokeShape(s); }} />
        : pts ? <Line points={pts} closed {...common} id={id} />
        : <Rect width={o.w} height={o.h} cornerRadius={o.kind === 'table' ? 0.25 : o.kind === 'pillar' ? 0.2 : 0} {...common} id={id} />}
      {o.shape === 'island' && <Rect x={0.5} y={0.5} width={Math.max(0.1, o.w - 1)} height={Math.max(0.1, o.h - 1)} stroke={paint.stroke} strokeWidth={0.8} strokeScaleEnabled={false} dash={[4, 3]} listening={false} />}
      {(paint.text || isLabelOnly) && (
        <Text text={paint.text ?? o.label ?? ''} width={o.w} height={paint.subText ? o.h * 0.62 : o.h} align="center" verticalAlign="middle" fontSize={isLabelOnly ? Math.max(1.2, o.h * 0.6) : fontSize}
          fontStyle="600" fill={paint.textColor ?? '#171A33'} listening={false} fontFamily="Schibsted Grotesk Variable, system-ui, sans-serif" wrap="none" ellipsis />
      )}
      {paint.subText && <Text text={paint.subText} y={o.h * 0.5} width={o.w} height={o.h * 0.5} align="center" verticalAlign="middle" fontSize={Math.max(0.6, fontSize * 0.62)} fill={paint.textColor ?? '#171A33'} listening={false} wrap="none" ellipsis />}
    </>
  );
}

export function staticPaint(o: PlanObject): Paint {
  const m = KIND_META[o.kind];
  return { fill: m.fill, stroke: m.stroke, text: o.kind === 'table' ? o.label : o.kind === 'wall' || o.kind === 'pillar' || o.kind === 'door' ? undefined : (o.label ?? m.label), textColor: o.kind === 'wall' ? '#fff' : '#2A2E4F', opacity: o.kind === 'zone' || o.kind === 'aisle' || o.kind === 'no_walk' ? 0.75 : 1 };
}

export function GridLines({ w, h, step, major = 10 }: { w: number; h: number; step: number; major?: number }) {
  return <Shape listening={false} sceneFunc={(ctx) => {
    const c = ctx._context;
    const scale = Math.abs(c.getTransform().a);
    const minor = step * scale >= 6;
    for (let x = 0; x <= w + 1e-6; x += step) { const isMajor = Math.abs(x / major - Math.round(x / major)) < 1e-6; if (!minor && !isMajor) continue; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.strokeStyle = isMajor ? 'rgba(23,26,51,.16)' : 'rgba(23,26,51,.06)'; c.lineWidth = 1 / scale; c.stroke(); }
    for (let y = 0; y <= h + 1e-6; y += step) { const isMajor = Math.abs(y / major - Math.round(y / major)) < 1e-6; if (!minor && !isMajor) continue; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.strokeStyle = isMajor ? 'rgba(23,26,51,.16)' : 'rgba(23,26,51,.06)'; c.lineWidth = 1 / scale; c.stroke(); }
  }} />;
}

export const objectGroupProps = (o: PlanObject) => ({ x: o.x, y: o.y, offsetX: o.w / 2, offsetY: o.h / 2, rotation: o.rotation });
export { Group };
