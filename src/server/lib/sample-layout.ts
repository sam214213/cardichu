// Generates the SAMPLE venue layout used by seed data and tests (fictional hall, 150 ft × 100 ft).
import type { PlanDocument, PlanObject } from '@/shared/floorplan';
import { DEFAULT_SETTINGS } from '@/shared/floorplan';

let n = 0;
const oid = (p: string) => `${p}_${(++n).toString(36)}`;
const base = (o: Partial<PlanObject> & Pick<PlanObject, 'kind' | 'x' | 'y' | 'w' | 'h' | 'layer'>): PlanObject => ({ id: oid(o.kind), shape: 'rect', rotation: 0, z: 0, ...o });

export function sampleLayout(): { widthFt: number; lengthFt: number; document: PlanDocument } {
  n = 0;
  const W = 150, L = 100, objects: PlanObject[] = [];
  objects.push(base({ kind: 'wall', x: W / 2, y: 0.5, w: W, h: 1, layer: 'structure' }), base({ kind: 'wall', x: W / 2, y: L - 0.5, w: W, h: 1, layer: 'structure' }),
    base({ kind: 'wall', x: 0.5, y: L / 2, w: 1, h: L, layer: 'structure' }), base({ kind: 'wall', x: W - 0.5, y: L / 2, w: 1, h: L, layer: 'structure' }));
  objects.push(base({ kind: 'entrance', x: 75, y: 98.5, w: 14, h: 2, label: 'Main entrance', layer: 'structure' }));
  objects.push(base({ kind: 'door', x: 0.8, y: 40, w: 0.6, h: 6, label: 'Load-in', layer: 'structure' }));
  objects.push(base({ kind: 'stage', x: 75, y: 9, w: 30, h: 12, label: 'Stage', layer: 'structure' }));
  objects.push(base({ kind: 'restroom', x: 10, y: 9, w: 12, h: 10, label: 'Restrooms', layer: 'structure' }));
  objects.push(base({ kind: 'staff_area', x: 12, y: 92, w: 14, h: 10, label: 'Cardichu booth', layer: 'zones' }));
  objects.push(base({ kind: 'food_court', x: 128, y: 88, w: 30, h: 16, label: 'Food court', layer: 'zones' }));
  objects.push(base({ kind: 'pillar', x: 75, y: 37, w: 2, h: 2, layer: 'structure' }), base({ kind: 'pillar', x: 75, y: 55, w: 2, h: 2, layer: 'structure' }));
  objects.push(base({ kind: 'aisle', x: 75, y: 76, w: 120, h: 6, label: 'Main aisle', layer: 'zones' }));

  const rows = [{ y: 24, letter: 'A', side: 'back' as const }, { y: 26.5, letter: 'B', side: 'front' as const }, { y: 42, letter: 'C', side: 'back' as const }, { y: 44.5, letter: 'D', side: 'front' as const }, { y: 60, letter: 'E', side: 'back' as const }, { y: 62.5, letter: 'F', side: 'front' as const }];
  for (const r of rows) {
    let num = 1;
    for (const run of [25, 85]) {
      for (let i = 0; i < 6; i++) {
        const isEnd = i === 0 || i === 5;
        const tier = r.letter === 'A' && (num === 6 || num === 7) ? 'featured' : r.letter === 'A' && isEnd && (num === 1 || num === 12) ? 'corner' : isEnd ? 'endcap' : ['A', 'B'].includes(r.letter) ? 'premium' : 'standard';
        objects.push(base({ kind: 'table', x: run + i * 8 + 4, y: r.y, w: 8, h: 2.5, layer: 'tables', label: `${r.letter}${num}`, sellable: true, tierKey: tier, chairs: 2, chairSide: r.side === 'back' ? 'front' : 'back', customerSide: r.side, inclusions: ['chairs', 'vendor_badges'], staffStatus: 'available' }));
        num++;
      }
    }
  }
  objects.push(base({ kind: 'table', shape: 'L', x: 30, y: 85, w: 12, h: 10, armFt: 3, label: 'L1', layer: 'tables', sellable: true, tierKey: 'featured', chairs: 3, customerSide: 'front', inclusions: ['chairs', 'power', 'vendor_badges'], staffStatus: 'available' }));
  objects.push(base({ kind: 'table', shape: 'island', x: 100, y: 85, w: 10, h: 6, label: 'I1', layer: 'tables', sellable: true, tierKey: 'featured', chairs: 4, customerSide: 'front', inclusions: ['chairs', 'power', 'wifi', 'vendor_badges'], staffStatus: 'available' }));
  objects.forEach((o, i) => (o.z = i));
  return { widthFt: W, lengthFt: L, document: { version: 1, objects, settings: { ...DEFAULT_SETTINGS } } };
}
