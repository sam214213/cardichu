import { createHash } from 'node:crypto';
import { test, expect, api } from '../support/fixtures';
import { ACCOUNTS, BASE_URL, SAMPLE_PASSWORD } from '../support/env';
import { TEST_PASSWORD, signUpVendor, testEmail, tokenFromOutbox } from '../support/data';

test.describe('vendor accounts', () => {
  test('sign-up creates an unverified vendor, emails a confirmation link and opens onboarding', async ({ page, db }) => {
    const email = testEmail('signup');
    await page.goto('/signup');
    await page.getByLabel('Your name').fill('Erin Endtoend');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/vendor/onboarding');
    await expect(page.getByRole('heading', { name: 'Set up your business' })).toBeVisible();
    await expect(page.getByText('Confirm your email to book tables.')).toBeVisible();

    const user = await db.one<{ id: string; kind: string; email_verified_at: Date | null; password_hash: string }>(
      'select id, kind, email_verified_at, password_hash from users where email = $1', [email]);
    expect(user.kind).toBe('vendor');
    expect(user.email_verified_at).toBeNull();
    expect(user.password_hash).toMatch(/^\$2[aby]\$\d+\$/); // bcrypt hash, never the password itself
    const roles = await db.query<{ role_key: string }>('select role_key from user_roles where user_id = $1', [user.id]);
    expect(roles.map((r) => r.role_key)).toContain('vendor_owner');
    expect(await db.query('select id from email_outbox where to_email = $1 and template_key = $2', [email, 'verify_email'])).toHaveLength(1);
  });

  test('sign-up rejects a duplicate email and a weak password', async ({ page, request }) => {
    await page.goto('/signup');
    await page.getByLabel('Your name').fill('Dee Duplicate');
    await page.getByLabel('Email').fill(ACCOUNTS.vendor1);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('An account with this email already exists. Sign in instead.')).toBeVisible();
    await expect(page).toHaveURL(/\/signup$/);

    // The form blocks short passwords in the browser; the API enforces the rule as well.
    const weak = await api(request, 'POST', 'auth/vendor/signup', { name: 'Wes Weak', email: testEmail('weak'), password: 'short' });
    expect(weak.status).toBe(400);
  });

  test('the emailed link confirms the address, once', async ({ page, db }) => {
    const v = await signUpVendor(page.request, 'Vera Verify');
    const token = await tokenFromOutbox(db, v.email, 'verify_email', '/verify-email');
    await page.goto(`/verify-email?token=${encodeURIComponent(token)}`);
    await expect(page.getByText('Your email is confirmed. You can book tables now.')).toBeVisible();
    const { email_verified_at } = await db.one<{ email_verified_at: Date | null }>('select email_verified_at from users where email = $1', [v.email]);
    expect(email_verified_at).not.toBeNull();
    expect((await api(page.request, 'POST', 'auth/verify-email', { token })).status).toBeGreaterThanOrEqual(400);
    expect((await api(page.request, 'POST', 'auth/verify-email', { token: 'forged-token-e2e' })).status).toBeGreaterThanOrEqual(400);
  });

  test('login rejects a wrong password; the session survives reloads and new tabs; sign-out ends it', async ({ page, context, db, browser }) => {
    const v = await signUpVendor(page.request, 'Lola Login');
    await api(page.request, 'POST', 'auth/logout', { scope: 'vendor' });

    await page.goto('/login');
    await page.getByLabel('Email').fill(v.email);
    await page.getByLabel('Password').fill('not-the-right-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Email or password is incorrect.')).toBeVisible();
    await page.getByLabel('Password').fill(v.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/vendor/onboarding'); // signed in; no business yet

    const cookie = (await context.cookies()).find((c) => c.name === 'cdc_vendor');
    expect(cookie, 'vendor session cookie').toBeTruthy();
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    const sessionId = createHash('sha256').update(cookie!.value).digest('hex'); // the database stores only the hash
    expect(await db.query('select id from sessions where id = $1', [sessionId])).toHaveLength(1);

    await page.reload();
    await expect(page).toHaveURL(/\/vendor\/onboarding/);
    const tab = await context.newPage();
    await tab.goto('/vendor');
    await expect(tab).toHaveURL(/\/vendor\/onboarding/);
    await tab.close();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => url.pathname === '/');
    await page.goto('/vendor');
    await expect(page).toHaveURL(/\/login$/);
    expect(await db.query('select id from sessions where id = $1', [sessionId])).toHaveLength(0);

    // The old cookie can't be replayed.
    const replay = await browser.newContext({ baseURL: BASE_URL });
    await replay.addCookies([cookie!]);
    expect((await api(replay.request, 'GET', 'auth/me')).status).toBe(401);
    await replay.close();
  });

  test('password reset sends a one-time link that sets a new password', async ({ page, db }) => {
    const v = await signUpVendor(page.request, 'Rhea Reset');
    await api(page.request, 'POST', 'auth/logout', { scope: 'vendor' });
    await page.goto('/forgot-password');
    await page.getByLabel('Email').fill(v.email);
    await page.getByRole('button', { name: 'Email me a reset link' }).click();
    await expect(page.getByText(`If an account exists for ${v.email}`)).toBeVisible();

    const token = await tokenFromOutbox(db, v.email, 'reset_password', '/reset-password');
    const newPassword = 'e2e-New-password-2';
    await page.goto(`/reset-password?token=${encodeURIComponent(token)}`);
    await page.getByLabel('New password').fill(newPassword);
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText('Password changed.')).toBeVisible();

    expect((await api(page.request, 'POST', 'auth/vendor/login', { email: v.email, password: v.password })).status).toBe(401);
    expect((await api(page.request, 'POST', 'auth/vendor/login', { email: v.email, password: newPassword })).status).toBe(200);
    expect((await api(page.request, 'POST', 'auth/reset-password', { token, password: 'e2e-Another-pass-3' })).status).toBeGreaterThanOrEqual(400);
  });
});

test.describe('staff accounts', () => {
  test('staff sign in to the console and sign out', async ({ page }) => {
    await page.goto('/staff/login');
    await page.getByLabel('Work email').fill(ACCOUNTS.admin);
    await page.getByLabel('Password').fill(SAMPLE_PASSWORD);
    await page.getByRole('button', { name: 'Sign in to the console' }).click();
    await page.waitForURL('**/admin');
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL('**/staff/login');
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/staff\/login$/);
  });
});
