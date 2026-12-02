// Test data builders. Everything a test creates is new and uniquely named, so tests never depend on each other
// and never change the shared sample accounts' bookings.
import { expect, type APIRequestContext, type Page, type PlaywrightWorkerArgs } from '@playwright/test';
import { api, type Db } from './fixtures';
import { BASE_URL, storageStatePath, type Role } from './env';

let counter = 0;
export const uniq = (prefix = 'e2e') => `${prefix}-${Date.now().toString(36)}${process.pid.toString(36)}${(counter++).toString(36)}`;
export const testEmail = (prefix = 'vendor') => `${uniq(prefix)}@example.test`;
/** Password for accounts the suite creates itself (never a real credential). */
export const TEST_PASSWORD = 'e2e-Strong-password-1';

/** 1×1 transparent PNG: a real image the browser can display. */
export const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** An API client signed in as one of the seeded roles (sessions saved by auth.setup.ts). */
export function roleContext(playwright: PlaywrightWorkerArgs['playwright'], role: Role) {
  return playwright.request.newContext({ baseURL: BASE_URL, storageState: storageStatePath(role) });
}

/** Creates a vendor account through the sign-up API; `ctx` (e.g. page.request) ends up signed in as it. */
export async function signUpVendor(ctx: APIRequestContext, name = 'E2E Vendor') {
  const email = testEmail();
  const r = await api(ctx, 'POST', 'auth/vendor/signup', { name, email, password: TEST_PASSWORD });
  expect(r.status, `sign-up failed: ${JSON.stringify(r.body)}`).toBe(200);
  return { email, name, password: TEST_PASSWORD };
}

/** Pulls the token out of the newest email of a template in the dev outbox (Admin › Email outbox). */
export async function tokenFromOutbox(db: Db, email: string, templateKey: string, path: string) {
  const rows = await db.query<{ text: string; html: string }>(
    'select text, html from email_outbox where to_email = $1 and template_key = $2 order by created_at desc limit 1', [email, templateKey]);
  expect(rows, `no ${templateKey} email for ${email}`).toHaveLength(1);
  const m = `${rows[0].text}\n${rows[0].html}`.match(new RegExp(`${path}\\?token=([^\\s"'<&]+)`));
  if (!m) throw new Error(`no ${path}?token= link in the ${templateKey} email`);
  return decodeURIComponent(m[1]);
}

/** A vendor who signed up, confirmed their email and created a business: ready to book. */
export async function readyVendor(ctx: APIRequestContext, db: Db, businessName = `E2E Cards ${uniq('biz')}`) {
  const v = await signUpVendor(ctx);
  const token = await tokenFromOutbox(db, v.email, 'verify_email', '/verify-email');
  expect((await api(ctx, 'POST', 'auth/verify-email', { token })).status).toBe(200);
  const b = await api(ctx, 'POST', 'vendor/business', { businessName, specialties: ['Singles'] });
  expect(b.status, `create business failed: ${JSON.stringify(b.body)}`).toBe(200);
  const { id: vendorId } = await db.one<{ id: string }>('select id from vendors where business_name = $1', [businessName]);
  return { ...v, businessName, vendorId };
}

// Isolated show: a 60 × 40 ft floor with three standard tables at known positions (x, y are table centres in feet),
// so a test can click a table on the canvas without depending on the sample layout.
export const FLOOR = { widthFt: 60, lengthFt: 40 };
export const TABLES = { T1: { x: 15, y: 20 }, T2: { x: 30, y: 20 }, T3: { x: 45, y: 20 } } as const;
export type TableLabel = keyof typeof TABLES;
export interface TestEvent { id: string; slug: string; name: string; floorPlanId: string; tables: Record<TableLabel, string> }

export async function createOpenEvent(staff: APIRequestContext, opts: { maxTablesPerVendor?: number } = {}): Promise<TestEvent> {
  const start = new Date(Date.now() + 45 * 86_400_000);
  start.setUTCHours(16, 0, 0, 0);
  const name = `E2E Show ${uniq('show')}`;
  const created = await api(staff, 'POST', 'admin/events', {
    name, city: 'Austin', state: 'TX', timezone: 'America/Chicago', startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 7 * 3600_000).toISOString(), showHours: '', description: '[E2E test data]',
    maxTablesPerVendor: opts.maxTablesPerVendor ?? 2, purchaseMode: 'instant', taxRateBps: 0,
    cancellationPolicy: 'E2E policy: full refund until the show.', transferPolicy: 'E2E policy: free moves.',
    widthFt: FLOOR.widthFt, lengthFt: FLOOR.lengthFt,
  });
  expect(created.status, `create event failed: ${JSON.stringify(created.body)}`).toBe(200);
  const { id, slug, floorPlanId } = created.body.data;

  const fp = await api(staff, 'GET', `admin/floor-plans/${floorPlanId}`);
  const plan = fp.body.data.plan;
  const objects = Object.entries(TABLES).map(([label, t], i) => ({
    id: `e2e-${label}`, kind: 'table', shape: 'rect', x: t.x, y: t.y, w: 8, h: 2.5, rotation: 0, layer: 'tables', z: i,
    label, sellable: true, tierKey: 'standard', chairs: 2, staffStatus: 'available',
  }));
  const saved = await api(staff, 'PUT', `admin/floor-plans/${floorPlanId}`, {
    document: { version: 1, settings: plan.document.settings, objects }, widthFt: FLOOR.widthFt, lengthFt: FLOOR.lengthFt, expectedRevision: plan.revision,
  });
  expect(saved.status, `save floor plan failed: ${JSON.stringify(saved.body)}`).toBe(200);
  expect((await api(staff, 'POST', `admin/events/${id}/status`, { status: 'sales_open' })).status).toBe(200);

  const map = await api(staff, 'GET', `events/${slug}/map`);
  const tables = Object.fromEntries(map.body.data.tables.map((t: { label: string; id: string }) => [t.label, t.id])) as Record<TableLabel, string>;
  expect(Object.keys(tables).sort()).toEqual(['T1', 'T2', 'T3']);
  return { id, slug, name, floorPlanId, tables };
}

/** Clicks a table on the Konva floor map. Mirrors FloorMap's fit-to-view maths (2 ft margin, centred). */
export async function clickTable(page: Page, label: TableLabel) {
  const canvas = page.locator('canvas').first();
  await canvas.scrollIntoViewIfNeeded();
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(500); // the stage is resized to its container right after it mounts
  const box = (await canvas.boundingBox())!;
  const s = Math.min(box.width / (FLOOR.widthFt + 4), box.height / (FLOOR.lengthFt + 4));
  const ox = (box.width - FLOOR.widthFt * s) / 2;
  const oy = (box.height - FLOOR.lengthFt * s) / 2;
  await page.mouse.click(box.x + ox + TABLES[label].x * s, box.y + oy + TABLES[label].y * s);
}

/** Holds and pays for a table through the API, returning the order and the reservation's QR pass token. */
export async function bookViaApi(vendorCtx: APIRequestContext, event: TestEvent, label: TableLabel) {
  expect((await api(vendorCtx, 'POST', `vendor/events/${event.id}/holds`, { tableIds: [event.tables[label]] })).status).toBe(200);
  const order = await api(vendorCtx, 'POST', `vendor/events/${event.id}/checkout`, { addons: [], acceptTerms: true, paymentSourceToken: 'dev-ok' });
  expect(order.status, `checkout failed: ${JSON.stringify(order.body)}`).toBe(200);
  const detail = await api(vendorCtx, 'GET', `vendor/orders/${order.body.data.orderId}`);
  const reservation = detail.body.data.reservations.find((r: { label: string }) => r.label === label);
  const pass = await api(vendorCtx, 'GET', `vendor/passes/${reservation.id}`);
  return { orderId: order.body.data.orderId as string, reservationId: reservation.id as string, token: pass.body.data.token as string };
}
