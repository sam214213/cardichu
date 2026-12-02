// Signs in once per seeded role and saves the session, so specs don't hit the login rate limit
// (30 attempts/minute per IP) by logging in for every test.
import { test as setup, expect } from '@playwright/test';
import { ACCOUNTS, SAMPLE_PASSWORD, storageStatePath, type Role } from './support/env';

const scope: Record<Role, 'staff' | 'vendor'> = { admin: 'staff', door: 'staff', vendor1: 'vendor', vendor2: 'vendor' };

for (const role of Object.keys(ACCOUNTS) as Role[]) {
  setup(`sign in as ${role}`, async ({ request }) => {
    const res = await request.post(`/api/v1/auth/${scope[role]}/login`, {
      data: { email: ACCOUNTS[role], password: SAMPLE_PASSWORD },
      headers: { 'x-cardichu-client': '1' },
    });
    expect(res.status(), await res.text()).toBe(200);
    await request.storageState({ path: storageStatePath(role) });
  });
}
