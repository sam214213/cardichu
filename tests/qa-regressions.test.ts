// Regressions for bugs found during the live QA pass (December 2026).
import { describe, expect, it } from 'vitest';
import * as reports from '@/server/services/reports';
import { listPublicEvents, salesState } from '@/server/services/events';
import { containsPattern, prefixPattern } from '@/server/lib/util';
import { safeNextPath } from '@/shared/paths';
import { eventWithTables, staff } from './helpers';

describe('reports', () => {
  it('runs every report query (refunds used a keyword alias without AS: a SQL syntax error, so /admin/reports was a 500)', async () => {
    for (const fn of [reports.revenueByEvent, () => reports.revenueByTier(), reports.revenueByPromo, reports.occupancy, reports.refundsAndCredits, reports.checkinRates, reports.emailPerformance]) {
      await expect(fn()).resolves.toBeInstanceOf(Array);
    }
  });
});

describe('sign-in redirect target', () => {
  it('keeps same-site paths and refuses anything that leaves the site', () => {
    expect(safeNextPath('/vendor/book/dallas-show', '/vendor')).toBe('/vendor/book/dallas-show');
    expect(safeNextPath('/invite?token=abc', '/vendor')).toBe('/invite?token=abc');
    for (const evil of ['//evil.example', '//evil.example/login', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '', null, undefined]) {
      expect(safeNextPath(evil, '/vendor')).toBe('/vendor');
    }
  });
});

describe('search patterns', () => {
  it('escapes LIKE wildcards so "%" and "_" match literally', () => {
    expect(containsPattern('100%')).toBe('%100\\%%');
    expect(containsPattern('a_b\\c')).toBe('%a\\_b\\\\c%');
    expect(prefixPattern('order.')).toBe('order.%');
  });

  it('a search for "%" no longer returns every show', async () => {
    const admin = await staff();
    await eventWithTables(admin, ['A1']);
    expect((await listPublicEvents()).length).toBeGreaterThan(0);
    expect(await listPublicEvents({ q: '%' })).toEqual([]);
    expect(await listPublicEvents({ q: '_' })).toEqual([]);
  });
});

describe('sales window message', () => {
  const later = new Date('2027-01-15T20:00:00Z');
  const now = new Date('2026-12-01T12:00:00Z');
  it('tells vendors when sales open, in the show time zone, before the show is opened', () => {
    expect(salesState({ status: 'published', salesOpenAt: later, salesCloseAt: null, timezone: 'America/Chicago' }, now).reason).toBe('Table sales open Jan 15, 2:00 PM.');
    expect(salesState({ status: 'sales_open', salesOpenAt: later, salesCloseAt: null, timezone: 'America/New_York' }, now).reason).toBe('Table sales open Jan 15, 3:00 PM.');
  });
  it('keeps the generic message when no opening date is ahead', () => {
    expect(salesState({ status: 'published', salesOpenAt: null, salesCloseAt: null }, now).reason).toBe('Table sales are not open yet.');
    expect(salesState({ status: 'published', salesOpenAt: new Date('2026-11-01T00:00:00Z'), salesCloseAt: null }, now).reason).toBe('Table sales are not open yet.');
    expect(salesState({ status: 'sales_open', salesOpenAt: null, salesCloseAt: null }, now)).toEqual({ open: true, reason: '' });
  });
});
