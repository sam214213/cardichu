import { test, expect } from '../support/fixtures';
import { BASE_URL, storageStatePath } from '../support/env';
import { bookViaApi, createOpenEvent, readyVendor, roleContext, uniq } from '../support/data';

test.describe('staff console', () => {
  test.use({ storageState: storageStatePath('admin') });

  test('the console home and main sections load', async ({ page }) => {
    for (const [path, heading] of [['/admin', 'Home'], ['/admin/events', 'Events'], ['/admin/orders', 'Orders'], ['/admin/vendors', 'Vendors']]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
      await expect(page.getByRole('heading', { name: heading, exact: true }), path).toBeVisible();
    }
  });

  test('creating an event through the form saves it as a draft with a floor plan', async ({ page, db }) => {
    await page.goto('/admin/events/new');
    const name = `E2E Console Show ${uniq('c')}`;
    await page.getByLabel('Show name').fill(name);
    await page.getByLabel('City', { exact: true }).fill('Austin');
    await page.getByLabel('State', { exact: true }).fill('TX');
    await page.getByLabel('Starts', { exact: true }).fill('2027-03-06T10:00');
    await page.getByLabel('Ends', { exact: true }).fill('2027-03-06T17:00');
    await page.getByRole('button', { name: 'Create event' }).click();
    await page.waitForURL(/\/admin\/events\/[0-9a-f-]{36}$/);

    const id = new URL(page.url()).pathname.split('/').pop();
    const ev = await db.one<{ name: string; city: string; state: string; status: string; floor_plan_id: string | null }>(
      'select name, city, state, status, floor_plan_id from events where id = $1', [id]);
    expect(ev).toMatchObject({ name, city: 'Austin', state: 'TX', status: 'draft' });
    expect(ev.floor_plan_id).toBeTruthy();
  });

  test('edits to an event persist', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const event = await createOpenEvent(staff);
    await page.goto(`/admin/events/${event.id}`);
    const hours = 'Sat 9:00 AM – 4:00 PM (E2E)';
    await page.getByLabel('Show hours (shown to guests)').fill(hours);
    // A textarea inside its <label> adds its current value to its accessible name, hence the prefix match.
    await page.getByLabel(/^Description/).fill('[E2E test data] updated');
    await page.getByRole('button', { name: 'Save event' }).click();
    await expect(page.getByText('Event saved')).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Show hours (shown to guests)')).toHaveValue(hours);
    expect(await db.one('select show_hours, description from events where id = $1', [event.id])).toEqual({ show_hours: hours, description: '[E2E test data] updated' });
    await staff.dispose();
  });

  test('staff can add a venue', async ({ page, db }) => {
    await page.goto('/admin/venues');
    const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Add venue' }) });
    const name = `E2E Hall ${uniq('v')}`;
    await form.getByLabel('Venue name').fill(name);
    await form.getByLabel('Street address').fill('1 Test Way');
    await form.getByLabel('City', { exact: true }).fill('Austin');
    await form.getByLabel('State', { exact: true }).fill('TX');
    await form.getByRole('button', { name: 'Add venue' }).click();
    await expect(page.getByText('Venue saved')).toBeVisible();
    expect(await db.one('select address, city, state from venues where name = $1', [name])).toEqual({ address: '1 Test Way', city: 'Austin', state: 'TX' });
  });

  test('staff can create a promo code and pause it', async ({ page, db }) => {
    await page.goto('/admin/promos');
    const codeInput = page.getByLabel('Code', { exact: true });
    // The browser enforces the code format (letters, digits, _ and -). Regression: the pattern used to be an
    // invalid v-flag regex, so browsers ignored it (and logged a console error).
    await codeInput.fill('bad code!');
    expect(await codeInput.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);

    const code = `E2E-PROMO_${Date.now().toString(36).toUpperCase()}`;
    await codeInput.fill(code);
    expect(await codeInput.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true);
    await page.getByLabel('Description', { exact: true }).fill('E2E promo');
    await page.getByRole('button', { name: 'Create code' }).click();
    await expect(page.getByText(`Code ${code} created`)).toBeVisible();
    const promo = await db.one<{ id: string; discount_type: string; amount: number; paused: boolean }>(
      'select id, discount_type, amount, paused from promo_codes where code = $1', [code]);
    expect(promo).toMatchObject({ discount_type: 'percent', amount: 10, paused: false });

    await page.reload();
    const row = page.getByRole('row').filter({ hasText: code });
    await row.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Paused' })).toBeVisible(); // toast
    await expect(row.getByText('Paused', { exact: true })).toBeVisible(); // status badge
    await expect.poll(async () => (await db.one<{ paused: boolean }>('select paused from promo_codes where id = $1', [promo.id])).paused).toBe(true);
  });

  test('the floor plan designer autosaves a new object and undo saves the original back', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const event = await createOpenEvent(staff);
    const count = async () => (await db.one<{ n: number }>("select jsonb_array_length(document->'objects') as n from floor_plans where id = $1", [event.floorPlanId])).n;
    const revision = async () => (await db.one<{ revision: number }>('select revision from floor_plans where id = $1', [event.floorPlanId])).revision;
    const before = { n: await count(), rev: await revision() };

    await page.goto(`/admin/floor-plans/${event.floorPlanId}`);
    await expect(page.locator('canvas').first()).toBeVisible();
    await page.getByRole('button', { name: 'Round', exact: true }).click();
    await expect.poll(count, { timeout: 15_000 }).toBe(before.n + 1);
    await expect(page.getByText(/Saved · revision/)).toBeVisible();
    expect(await revision()).toBeGreaterThan(before.rev);

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(count, { timeout: 15_000 }).toBe(before.n);
    await staff.dispose();
  });

  test('a refund releases the table, voids the pass and is recorded', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const vendorCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    const event = await createOpenEvent(staff);
    await readyVendor(vendorCtx, db);
    const { orderId, reservationId } = await bookViaApi(vendorCtx, event, 'T1');

    await page.goto(`/admin/orders/${orderId}`);
    await expect(page.getByText(/Policy: \d+ days before the show/)).toBeVisible(); // suggestion loaded
    await page.getByLabel('Reason', { exact: true }).fill('E2E: vendor cancelled');
    await page.getByRole('button', { name: /^Refund \$/ }).click();
    await expect(page.getByText('Refund issued')).toBeVisible();

    expect((await db.one<{ status: string }>('select status from reservations where id = $1', [reservationId])).status).not.toBe('active');
    expect(await db.query("select id from passes where reservation_id = $1 and status <> 'void'", [reservationId])).toHaveLength(0);
    expect(await db.query('select id from refunds where order_id = $1', [orderId])).toHaveLength(1);
    await staff.dispose();
    await vendorCtx.dispose();
  });
});
