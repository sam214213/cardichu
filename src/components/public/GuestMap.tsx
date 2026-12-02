'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { FloorMapClient, MapLegend } from '@/components/floorplan';
import type { MapTableState } from '@/components/floorplan/FloorMap';
import type { PlanDocument, PlanBackground } from '@/shared/floorplan';

export function GuestMap({ plan, tables }: { plan: { document: PlanDocument; widthFt: number; lengthFt: number; background: PlanBackground | null }; tables: MapTableState[] }) {
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState<MapTableState | null>(null);
  const vendors = useMemo(() => tables.filter((t) => t.vendor).sort((a, b) => a.vendor!.name.localeCompare(b.vendor!.name)), [tables]);
  const hits = q.trim() ? vendors.filter((t) => `${t.vendor!.name} ${t.label}`.toLowerCase().includes(q.toLowerCase())) : [];
  return (
    <div className="grid lg:grid-cols-[1fr_300px] gap-4">
      <div>
        <FloorMapClient document={plan.document} widthFt={plan.widthFt} lengthFt={plan.lengthFt} background={plan.background} tables={tables} mode="guest" highlightIds={[...hits.map((h) => h.id), ...(focus ? [focus.id] : [])]} onTableClick={setFocus} onTableHover={(t) => t && setFocus(t)} />
        <div className="mt-2"><MapLegend mode="guest" /></div>
      </div>
      <div className="card p-4 h-fit">
        <label className="label" htmlFor="vq">Find a vendor or table</label>
        <input id="vq" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Holo Haven or B12" />
        {focus?.vendor && <div className="mt-3 rounded-[10px] bg-cobalt-tint p-3"><p className="font-semibold">{focus.vendor.name}</p><p className="text-sm text-muted">Table {focus.label}</p><Link className="link text-sm" href={`/v/${focus.vendor.slug}`}>View vendor page</Link></div>}
        <ul className="mt-3 divide-y divide-line max-h-80 overflow-y-auto">
          {(q ? hits : vendors).map((t) => <li key={t.id}><button onClick={() => setFocus(t)} className="w-full text-left py-2 flex justify-between gap-2 hover:text-cobalt"><span className="truncate">{t.vendor!.name}</span><span className="text-muted tabular shrink-0">{t.label}</span></button></li>)}
          {!vendors.length && <li className="py-2 text-sm text-muted">Vendors appear here as they book.</li>}
          {q && !hits.length && vendors.length > 0 && <li className="py-2 text-sm text-muted">No vendor matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}
