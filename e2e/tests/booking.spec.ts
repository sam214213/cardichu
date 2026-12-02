import { test, expect, api } from '../support/fixtures';
import { BASE_URL } from '../support/env';
import { clickTable, createOpenEvent, readyVendor, roleContext } from '../support/data';

type MapTable = { label: string; status: string; vendor?: { name: string } | null };
const table = (map: { body: { data: { tables: MapTable[] } } }, label: string) => map.body.data.tables.find((t) => t.label === label)!;

test.describe('booking a table', () => {
  test('a verified vendor holds a table on the live map, a rival is refused, and checkout books it', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const rival = await playwright.request.newContext({ baseURL: BASE_URL });
    const event = await createOpenEvent(staff);
    const vendor = await readyVendor(page.request, db);
    await readyVendor(rival, db);

    await test.step('click the table on the canvas and hold it', async () => {
      await page.goto(`/vendor/book/${event.slug}`);
      await clickTable(page, 'T1');
      await page.getByRole('button', { name: 'Hold 1 table' }).click();
      await expect(page.getByText('Your hold')).toBeVisible();
      await expect(page.getByText('Expires in')).toBeVisible();
      const hold = await db.one<{ vendor_id: string; expires_at: Date }>('select vendor_id, expires_at from table_holds where event_table_id = $1', [event.tables.T1]);
      expect(hold.vendor_id).toBe(vendor.vendorId);
      expect(hold.expires_at.getTime()).toBeGreaterThan(Date.now());
    });

    await test.step('another vendor sees it on hold and cannot take it (409)', async () => {
      expect(table(await api(rival, 'GET', `events/${event.slug}/map?as=vendor`), 'T1').status).toBe('on_hold');
      const taken = await api(rival, 'POST', `vendor/events/${event.id}/holds`, { tableIds: [event.tables.T1] });
      expect(taken.status).toBe(409);
    });

    await test.step('paying requires accepting the terms, then books the table', async () => {
      const pay = page.getByRole('button', { name: /^Pay \$/ });
      await expect(pay).toBeDisabled();
      await page.getByLabel('I agree to the cancellation and transfer policy.').check();
      await pay.click();
      await page.waitForURL('**/vendor/orders/**');
      await expect(page.getByText('You’re booked')).toBeVisible();
    });

    const orderId = new URL(page.url()).pathname.split('/').pop()!;
    await test.step('order, reservation and QR pass are persisted; the hold is gone', async () => {
      const order = await db.one<{ status: string; vendor_id: string; total_cents: number; terms_accepted_at: Date | null; payment_provider: string }>(
        'select status, vendor_id, total_cents, terms_accepted_at, payment_provider from orders where id = $1', [orderId]);
      expect(order).toMatchObject({ status: 'paid', vendor_id: vendor.vendorId, payment_provider: 'dev' });
      expect(order.total_cents).toBeGreaterThan(0);
      expect(order.terms_accepted_at).not.toBeNull();
      const reservation = await db.one<{ id: string; status: string }>('select id, status from reservations where order_id = $1 and event_table_id = $2', [orderId, event.tables.T1]);
      expect(reservation.status).toBe('active');
      expect(await db.query("select id from passes where reservation_id = $1 and status <> 'void'", [reservation.id])).toHaveLength(1);
      expect(await db.query('select id from table_holds where event_table_id = $1', [event.tables.T1])).toHaveLength(0);
      const pass = await api(page.request, 'GET', `vendor/passes/${reservation.id}`);
      expect(pass.body.data.token).toMatch(/^CDC1\./);
    });

    await test.step('everyone now sees the table as sold to this vendor', async () => {
      const t1 = table(await api(rival, 'GET', `events/${event.slug}/map`), 'T1');
      expect(t1.status).toBe('sold');
      expect(t1.vendor?.name).toBe(vendor.businessName);
    });

    await test.step('the vendor dashboard lists the booking', async () => {
      await page.goto('/vendor');
      await expect(page.getByText(event.name).first()).toBeVisible();
      await expect(page.getByText('T1', { exact: true }).first()).toBeVisible();
    });
    await staff.dispose();
    await rival.dispose();
  });

  test('a declined payment fails the order and releases the table', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const event = await createOpenEvent(staff);
    await readyVendor(page.request, db);

    await page.goto(`/vendor/book/${event.slug}`);
    await clickTable(page, 'T2');
    await page.getByRole('button', { name: 'Hold 1 table' }).click();
    await expect(page.getByText('Your hold')).toBeVisible();
    await page.getByLabel('Simulate decline').check();
    await page.getByLabel('I agree to the cancellation and transfer policy.').check();
    await page.getByRole('button', { name: /^Pay \$/ }).click();
    await expect(page.getByText('Payment failed: Card declined (simulated). Your tables were released.')).toBeVisible();

    expect((await db.one<{ status: string }>('select status from orders where event_id = $1', [event.id])).status).toBe('failed');
    expect(await db.query("select id from reservations where event_table_id = $1 and status = 'active'", [event.tables.T2])).toHaveLength(0);
    expect(await db.query('select id from table_holds where event_table_id = $1', [event.tables.T2])).toHaveLength(0);
    expect(table(await api(staff, 'GET', `events/${event.slug}/map`), 'T2').status).toBe('available');
    await staff.dispose();
  });

  test('promo codes: an unknown code is refused, a valid one discounts the order', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const event = await createOpenEvent(staff);
    const code = `E2E${Date.now().toString(36).toUpperCase()}`;
    const promo = await api(staff, 'POST', 'admin/promos', {
      code, description: 'E2E 20% off', discountType: 'percent', amount: 20, usageLimit: null, perVendorLimit: 1, eventIds: [event.id],
      tierKeys: [], tableIds: [], eligibility: 'anyone', vendorIds: [], startsAt: null, endsAt: null, minSpendCents: null, minTables: null,
      stackable: true, restoreOnRefund: true,
    });
    expect(promo.status, JSON.stringify(promo.body)).toBe(200);
    await readyVendor(page.request, db);

    await page.goto(`/vendor/book/${event.slug}`);
    await clickTable(page, 'T3');
    await page.getByRole('button', { name: 'Hold 1 table' }).click();
    await expect(page.getByText('Your hold')).toBeVisible();

    await page.getByLabel('Promo code').fill('NOPE-NOT-REAL');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText("NOPE-NOT-REAL: We couldn't find that code.")).toBeVisible();

    await page.getByLabel('Promo code').fill(code.toLowerCase()); // codes are case-insensitive
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('Discount', { exact: true })).toBeVisible();
    await page.getByLabel('I agree to the cancellation and transfer policy.').check();
    await page.getByRole('button', { name: /^Pay \$/ }).click();
    await page.waitForURL('**/vendor/orders/**');

    const orderId = new URL(page.url()).pathname.split('/').pop()!;
    const order = await db.one<{ subtotal_cents: number; discount_cents: number; total_cents: number; status: string }>(
      'select subtotal_cents, discount_cents, total_cents, status from orders where id = $1', [orderId]);
    expect(order.status).toBe('paid');
    expect(order.discount_cents).toBe(Math.round(order.subtotal_cents * 0.2));
    expect(order.total_cents).toBe(order.subtotal_cents - order.discount_cents);
    expect((await db.one<{ uses_count: number }>('select uses_count from promo_codes where code = $1', [code])).uses_count).toBe(1);
    await staff.dispose();
  });
});
