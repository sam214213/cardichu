import { test, expect } from '../support/fixtures';
import { BASE_URL, storageStatePath } from '../support/env';
import { bookViaApi, createOpenEvent, readyVendor, roleContext } from '../support/data';

test.describe('door check-in', () => {
  test.use({ storageState: storageStatePath('door'), viewport: { width: 390, height: 844 }, hasTouch: true });

  test('door staff check a vendor in by pass code; repeats and forgeries are caught', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const vendorCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    const event = await createOpenEvent(staff);
    const vendor = await readyVendor(vendorCtx, db);
    const { reservationId, token } = await bookViaApi(vendorCtx, event, 'T2');

    await page.goto(`/checkin?event=${event.id}`);
    const result = page.locator('div.rounded-card[role=alert]');

    await test.step('first scan checks the vendor in', async () => {
      await page.getByLabel('Pass code').fill(token);
      await page.getByRole('button', { name: 'Check', exact: true }).click();
      await expect(result).toContainText('Checked in');
      await expect(result).toContainText('T2');
      await expect(result).toContainText(vendor.businessName);
      expect(await db.query('select id from checkins where reservation_id = $1 and undone_at is null', [reservationId])).toHaveLength(1);
    });

    await test.step('scanning the same pass again says already checked in', async () => {
      await page.getByRole('button', { name: 'Next scan' }).click();
      await page.getByLabel('Pass code').fill(token);
      await page.getByRole('button', { name: 'Check', exact: true }).click();
      await expect(result).toContainText('Already checked in');
      expect(await db.query('select id from checkins where reservation_id = $1 and undone_at is null', [reservationId])).toHaveLength(1);
    });

    await test.step('a tampered code is rejected', async () => {
      await page.getByRole('button', { name: 'Next scan' }).click();
      await page.getByLabel('Pass code').fill(token.slice(0, -3) + 'abc');
      await page.getByRole('button', { name: 'Check', exact: true }).click();
      await expect(result).toContainText('Invalid code');
    });

    await test.step('the arrivals board counts the table as in', async () => {
      await page.getByRole('tab', { name: 'Arrivals' }).click();
      await expect(page.getByText('tables in')).toBeVisible();
    });
    await staff.dispose();
    await vendorCtx.dispose();
  });
});
