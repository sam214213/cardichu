// Floor plan document model. Coordinates are in FEET. (x, y) is the object's CENTER,
// rotation is in degrees about that center. The same model drives the designer,
// the vendor booking map, the guest map and future wayfinding.

export type LayerKey = 'zones' | 'structure' | 'tables' | 'labels';
export type ObjectKind =
  | 'table' | 'wall' | 'door' | 'entrance' | 'stage' | 'pillar' | 'restroom'
  | 'staff_area' | 'food_court' | 'trade_area' | 'zone' | 'no_walk' | 'aisle' | 'label';
export type ShapeKind = 'rect' | 'round' | 'half_round' | 'L' | 'U' | 'T' | 'island' | 'polygon';
export type StaffTableStatus = 'available' | 'blocked' | 'reserved' | 'not_for_sale';
export type Side = 'front' | 'back' | 'left' | 'right';

export interface PlanObject {
  id: string;
  kind: ObjectKind;
  shape: ShapeKind;
  x: number; y: number; w: number; h: number; rotation: number;
  points?: number[];          // polygon vertices in local feet, relative to the box's top-left (0..w, 0..h)
  armFt?: number;             // arm thickness for L / U / T shapes
  label?: string;
  groupId?: string | null;    // moves together
  unitId?: string | null;     // merged tables sold as one unit
  locked?: boolean;
  layer: LayerKey;
  z: number;
  // sellable table properties
  sellable?: boolean;
  tierKey?: string;
  priceOverrideCents?: number | null;
  chairs?: number;
  chairSide?: 'front' | 'back' | 'both';
  customerSide?: Side;
  inclusions?: string[];
  staffStatus?: StaffTableStatus;
}

export interface PlanSettings { gridFt: number; snap: boolean; minAisleFt: number; showGrid: boolean }
export interface PlanBackground { fileKey: string; url: string; xFt: number; yFt: number; widthFt: number; heightFt: number; opacity: number; locked: boolean }
export interface PlanDocument { version: 1; objects: PlanObject[]; settings: PlanSettings }

export const DEFAULT_SETTINGS: PlanSettings = { gridFt: 1, snap: true, minAisleFt: 3, showGrid: true };
export const emptyPlan = (): PlanDocument => ({ version: 1, objects: [], settings: { ...DEFAULT_SETTINGS } });

export const INCLUSION_OPTIONS = ['chairs', 'power', 'wifi', 'vendor_badges', 'table_cover'] as const;
export const INCLUSION_LABELS: Record<string, string> = { chairs: 'Chairs', power: 'Power outlet', wifi: 'Wi-Fi', vendor_badges: 'Vendor badges', table_cover: 'Table cover' };

export const DEFAULT_TIERS = [
  { key: 'standard', name: 'Standard', color: '#0E9F87' },
  { key: 'premium', name: 'Premium', color: '#2B36D9' },
  { key: 'corner', name: 'Corner', color: '#C2410C' },
  { key: 'endcap', name: 'Endcap', color: '#7C4DDB' },
  { key: 'featured', name: 'Featured', color: '#B45309' },
] as const;

export const KIND_META: Record<ObjectKind, { label: string; layer: LayerKey; fill: string; stroke: string; sellable: boolean; defaultW: number; defaultH: number }> = {
  table: { label: 'Table', layer: 'tables', fill: '#FFFFFF', stroke: '#2A2E4F', sellable: true, defaultW: 8, defaultH: 2.5 },
  wall: { label: 'Wall', layer: 'structure', fill: '#2A2E4F', stroke: '#2A2E4F', sellable: false, defaultW: 20, defaultH: 0.5 },
  door: { label: 'Door', layer: 'structure', fill: '#F6E7C8', stroke: '#A86A00', sellable: false, defaultW: 4, defaultH: 0.6 },
  entrance: { label: 'Entrance', layer: 'structure', fill: '#D7F2EA', stroke: '#0B7F6C', sellable: false, defaultW: 10, defaultH: 1.5 },
  stage: { label: 'Stage', layer: 'structure', fill: '#E4E1F6', stroke: '#5B3FB0', sellable: false, defaultW: 24, defaultH: 12 },
  pillar: { label: 'Pillar', layer: 'structure', fill: '#9AA0B5', stroke: '#5F6684', sellable: false, defaultW: 2, defaultH: 2 },
  restroom: { label: 'Restrooms', layer: 'structure', fill: '#E3EEFB', stroke: '#2B5BA8', sellable: false, defaultW: 12, defaultH: 10 },
  staff_area: { label: 'Staff area', layer: 'zones', fill: '#ECEEF4', stroke: '#5F6684', sellable: false, defaultW: 14, defaultH: 10 },
  food_court: { label: 'Food court', layer: 'zones', fill: '#FDEBDD', stroke: '#C2410C', sellable: false, defaultW: 24, defaultH: 16 },
  trade_area: { label: 'Trade night area', layer: 'zones', fill: '#E7F0FF', stroke: '#2B36D9', sellable: false, defaultW: 20, defaultH: 16 },
  zone: { label: 'Zone', layer: 'zones', fill: '#F1F2F7', stroke: '#8A90A8', sellable: false, defaultW: 30, defaultH: 20 },
  no_walk: { label: 'No-walk zone', layer: 'zones', fill: '#FBE3E7', stroke: '#C8243F', sellable: false, defaultW: 12, defaultH: 8 },
  aisle: { label: 'Preferred aisle', layer: 'zones', fill: '#E3F6F1', stroke: '#0B7F6C', sellable: false, defaultW: 60, defaultH: 6 },
  label: { label: 'Text label', layer: 'labels', fill: 'transparent', stroke: 'transparent', sellable: false, defaultW: 12, defaultH: 3 },
};

/** Local outline (feet, relative to top-left) for polygonal shapes; null for rect/round. */
export function shapePoints(o: Pick<PlanObject, 'shape' | 'w' | 'h' | 'armFt' | 'points'>): number[] | null {
  const { w, h } = o;
  const a = Math.min(o.armFt ?? Math.min(w, h) / 3, Math.min(w, h));
  switch (o.shape) {
    case 'L': return [0, 0, a, 0, a, h - a, w, h - a, w, h, 0, h];
    case 'U': return [0, 0, a, 0, a, h - a, w - a, h - a, w - a, 0, w, 0, w, h, 0, h];
    case 'T': return [0, 0, w, 0, w, a, (w + a) / 2, a, (w + a) / 2, h, (w - a) / 2, h, (w - a) / 2, a, 0, a];
    case 'polygon': return o.points && o.points.length >= 6 ? o.points : [0, 0, w, 0, w, h, 0, h];
    default: return null;
  }
}

/** Axis-aligned bounds (feet) of a rotated object, for marquee selection, export and routing. */
export function objectBounds(o: PlanObject) {
  const r = (o.rotation * Math.PI) / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  const bw = o.w * c + o.h * s, bh = o.w * s + o.h * c;
  return { minX: o.x - bw / 2, minY: o.y - bh / 2, maxX: o.x + bw / 2, maxY: o.y + bh / 2 };
}

/** Sellable unit key: merged tables share a unitId, otherwise the object id. */
export const unitKeyOf = (o: PlanObject) => o.unitId ?? o.id;

/** Next free label with the same prefix, e.g. A3 -> A4 (skipping taken labels). */
export function nextLabel(label: string | undefined, taken: Set<string>): string {
  const m = /^(.*?)(\d+)$/.exec(label ?? '');
  const prefix = m ? m[1] : (label ? `${label}-` : 'T');
  let n = m ? parseInt(m[2], 10) + 1 : 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** Row/column label generator for the bulk grid tool: A1..A20, B1..B20 */
export function gridLabel(row: number, col: number, startLetter = 'A', startNumber = 1) {
  const code = startLetter.toUpperCase().charCodeAt(0) + row;
  const letter = code <= 90 ? String.fromCharCode(code) : `R${row + 1}`;
  return `${letter}${startNumber + col}`;
}

export function sanitizePlan(doc: unknown): PlanDocument {
  // Defensive normalisation of untrusted input; detailed validation lives in the zod schema on the server.
  const d = (doc ?? {}) as Partial<PlanDocument>;
  return { version: 1, objects: Array.isArray(d.objects) ? d.objects : [], settings: { ...DEFAULT_SETTINGS, ...(d.settings ?? {}) } };
}
