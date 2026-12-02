import { test, expect } from '../support/fixtures';
import { PNG_1PX, readyVendor, signUpVendor, uniq } from '../support/data';

test.describe('vendor business profile', () => {
  test('onboarding creates the business with its specialties', async ({ page, db }) => {
    const v = await signUpVendor(page.request, 'Omar Onboard');
    await page.goto('/vendor/onboarding');
    const business = `E2E Onboarding Cards ${uniq('b')}`;
    await page.getByLabel('Business name').fill(business);
    await page.getByRole('button', { name: 'Japanese' }).click();
    await page.getByRole('button', { name: 'Vintage' }).click();
    await page.getByRole('button', { name: 'Create business profile' }).click();
    await page.waitForURL('**/events');

    const row = await db.one<{ id: string; specialties: string[] }>('select id, specialties from vendors where business_name = $1', [business]);
    expect(row.specialties).toEqual(expect.arrayContaining(['Japanese', 'Vintage']));
    const member = await db.one<{ role: string; status: string }>(
      'select m.role, m.status from vendor_members m join users u on u.id = m.user_id where u.email = $1', [v.email]);
    expect(member).toEqual({ role: 'owner', status: 'active' });
  });

  test('a logo upload is stored, served back byte for byte, and saved on the profile', async ({ page, db }) => {
    const v = await readyVendor(page.request, db);
    await page.goto('/vendor/profile');
    await page.getByLabel('Logo').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG_1PX });
    const img = page.getByRole('img', { name: 'Logo' });
    await expect(img).toBeVisible();
    const src = (await img.getAttribute('src'))!;
    expect(src).toMatch(/^\/api\/v1\/files\/public\/logo\/\d{4}-\d{2}\/[\w-]+\.png$/); // random server-side key

    const file = await page.request.get(src);
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toBe('image/png');
    expect((await file.body()).equals(PNG_1PX)).toBe(true);

    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText('Profile saved')).toBeVisible();
    const key = src.replace('/api/v1/files/', '');
    expect((await db.one<{ logo_key: string }>('select logo_key from vendors where id = $1', [v.vendorId])).logo_key).toBe(key);
    const upload = await db.one<{ mime_type: string; purpose: string; visibility: string; size_bytes: number }>(
      'select mime_type, purpose, visibility, size_bytes from uploads where key = $1', [key]);
    expect(upload).toMatchObject({ mime_type: 'image/png', purpose: 'logo', visibility: 'public', size_bytes: PNG_1PX.length });
  });

  test('a file that only pretends to be an image is rejected and not stored', async ({ page, db }) => {
    const v = await readyVendor(page.request, db);
    await page.goto('/vendor/profile');
    await page.getByLabel('Logo').setInputFiles({ name: 'evil.png', mimeType: 'image/png', buffer: Buffer.from('<svg onload="alert(1)"></svg>') });
    await expect(page.getByText('Upload a PNG, JPG, WEBP file.')).toBeVisible();
    expect(await db.query('select u.id from uploads u join users x on x.id = u.owner_user_id where x.email = $1', [v.email])).toHaveLength(0);
  });

  test('profile edits are saved and survive a reload', async ({ page, db }) => {
    const v = await readyVendor(page.request, db);
    await page.goto('/vendor/profile');
    const bio = `E2E bio ${uniq('bio')}`;
    await page.getByLabel('About your business').fill(bio);
    await page.getByLabel('Phone').fill('(512) 555-0199');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText('Profile saved')).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('About your business')).toHaveValue(bio);
    await expect(page.getByLabel('Phone')).toHaveValue('(512) 555-0199');
    expect(await db.one('select bio, phone from vendors where id = $1', [v.vendorId])).toEqual({ bio, phone: '(512) 555-0199' });
  });
});
