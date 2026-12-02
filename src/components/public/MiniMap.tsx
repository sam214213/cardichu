// Server-rendered SVG preview of a live floor (no canvas needed): the home page hero, and the vendor dashboard's
// "where your table is" map (highlightMine: your booked tables in blue with their numbers, everything else muted).
import { shapePoints, unitKeyOf, type PlanDocument } from '@/shared/floorplan';
import type { MapTable } from '@/server/services/booking';

const COLOR: Record<string, [string, string]> = { available: ['#FFFFFF', '#0E9F87'], on_hold: ['#FFF1D6', '#D98A06'], sold: ['#2B36D9', '#1E27A8'], reserved: ['#EFE8FC', '#7C4DDB'] };
export function MiniMap({ doc, widthFt, lengthFt, tables, highlightMine = false }: { doc: PlanDocument; widthFt: number; lengthFt: number; tables: MapTable[]; highlightMine?: boolean }) {
  const by = new Map(tables.map((t) => [t.unitKey, t]));
  const mineLabels = tables.filter((t) => t.mine === 'booked').map((t) => t.label);
  const label = highlightMine ? `Floor map with your table${mineLabels.length > 1 ? 's' : ''} ${mineLabels.join(', ')} highlighted in blue` : 'Live floor map: blue tables are booked, green-outlined tables are open';
  return (
    <svg viewBox={`-2 -2 ${widthFt + 4} ${lengthFt + 4}`} className="w-full h-auto" role="img" aria-label={label}>
      <rect x={0} y={0} width={widthFt} height={lengthFt} fill="#FFFFFF" stroke="#C6CBDA" strokeWidth={0.4} rx={1} />
      {doc.objects.filter((o) => !['zone', 'aisle', 'no_walk', 'label'].includes(o.kind)).sort((a, b) => a.z - b.z).map((o) => {
        const t = o.kind === 'table' ? by.get(unitKeyOf(o)) : undefined;
        const mine = highlightMine && t?.mine === 'booked';
        const [fill, stroke] = mine ? ['#2B36D9', '#1E27A8'] : t ? (highlightMine ? ['#FFFFFF', '#C6CBDA'] : COLOR[t.status] ?? ['#ECEEF4', '#B7BCCB']) : o.kind === 'wall' ? ['#2A2E4F', '#2A2E4F'] : ['#F1F2F7', '#B7BCCB'];
        const pts = shapePoints(o);
        const tf = `translate(${o.x} ${o.y}) rotate(${o.rotation}) translate(${-o.w / 2} ${-o.h / 2})`;
        return (
          <g key={o.id} transform={tf}>
            {o.shape === 'round' ? <ellipse cx={o.w / 2} cy={o.h / 2} rx={o.w / 2} ry={o.h / 2} fill={fill} stroke={stroke} strokeWidth={0.35} />
              : pts ? <polygon points={pts.join(' ')} fill={fill} stroke={stroke} strokeWidth={0.35} />
              : <rect width={o.w} height={o.h} rx={0.3} fill={fill} stroke={stroke} strokeWidth={t ? 0.5 : 0.3} />}
            {mine && <text x={o.w / 2} y={o.h / 2} fontSize={Math.max(1.4, Math.min(2.4, o.h * 0.7))} fontWeight={700} textAnchor="middle" dominantBaseline="middle" fill="#FFFFFF" fontFamily="system-ui">{t!.label}</text>}
            {/* Size labels by width too (~0.6 em per character), so "Restrooms" stays inside a small box. */}
            {!t && ['stage', 'entrance', 'food_court', 'restroom', 'staff_area'].includes(o.kind) && <text x={o.w / 2} y={o.h / 2} fontSize={Math.min(3, o.h * 0.4, (o.w * 0.9) / Math.max(1, (o.label ?? '').length * 0.6))} textAnchor="middle" dominantBaseline="middle" fill="#5F6684" fontFamily="system-ui">{o.label}</text>}
          </g>
        );
      })}
    </svg>
  );
}
