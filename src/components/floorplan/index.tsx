'use client';
import dynamic from 'next/dynamic';
// Konva needs the browser; these wrappers load the canvas client-side only.
const Loading = () => <div className="h-[420px] rounded-card border border-line bg-white grid place-items-center text-muted text-sm">Loading floor plan…</div>;
export const FloorMapClient = dynamic(() => import('./FloorMap').then((m) => m.FloorMap), { ssr: false, loading: Loading });
export const DesignerClient = dynamic(() => import('./Designer'), { ssr: false, loading: Loading });
export { MapLegend } from './FloorMap';
