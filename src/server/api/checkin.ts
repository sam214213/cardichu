import { z } from 'zod';
import { route } from '@/server/router';
import * as ci from '@/server/services/checkin';

const P = 'checkin.scan' as const;
export const checkinRoutes = [
  route({ method: 'GET', path: 'events', auth: 'staff', permission: P, fn: async () => ci.checkinEvents() }),
  route({ method: 'POST', path: ':eventId/scan', auth: 'staff', permission: P, body: z.object({ token: z.string().min(1).max(500) }), fn: async ({ staff, params, body }) => ci.scanPass(staff, params.eventId, body.token) }),
  route({ method: 'POST', path: ':eventId/manual', auth: 'staff', permission: P, body: z.object({ reservationId: z.string().uuid(), note: z.string().max(300).default('') }), fn: async ({ staff, params, body }) => ci.manualCheckin(staff, params.eventId, body.reservationId, body.note) }),
  route({ method: 'GET', path: ':eventId/search', auth: 'staff', permission: P, fn: async ({ params, query }) => ci.searchReservations(params.eventId, query.get('q') ?? '') }),
  route({ method: 'GET', path: ':eventId/bundle', auth: 'staff', permission: P, fn: async ({ params }) => ci.offlineBundle(params.eventId) }),
  route({ method: 'POST', path: ':eventId/sync', auth: 'staff', permission: P, body: z.object({ scans: z.array(z.object({ clientScanId: z.string().min(4).max(80), token: z.string().max(500).optional(), reservationId: z.string().uuid().optional(), scannedAt: z.string(), note: z.string().max(300).optional() })).max(1000) }), fn: async ({ staff, params, body }) => ci.syncOffline(staff, params.eventId, body.scans) }),
  route({ method: 'GET', path: ':eventId/arrivals', auth: 'staff', permission: P, fn: async ({ params }) => ci.arrivals(params.eventId) }),
  route({ method: 'DELETE', path: 'records/:id', auth: 'staff', permission: P, fn: async ({ staff, params }) => ci.undoCheckin(staff, params.id) }),
  route({ method: 'PATCH', path: 'records/:id', auth: 'staff', permission: P, body: z.object({ note: z.string().max(300) }), fn: async ({ staff, params, body }) => ci.noteCheckin(staff, params.id, body.note) }),
];
