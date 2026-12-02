// Tiny typed router: one catch-all Next route per API domain, with every endpoint declared in one table.
// Each endpoint still goes through handler() for auth scope, permission, CSRF and validation.
import { NextRequest, NextResponse } from 'next/server';
import type { ZodTypeAny, z } from 'zod';
import type { StaffActor, VendorActor } from './auth/actors';
import { handler } from './http';
import type { Permission } from '@/shared/permissions';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface RouteDef { method: Method; path: string; auth: 'none' | 'staff' | 'vendor' | 'any'; permission?: Permission; body?: ZodTypeAny; allowWithout2fa?: boolean; summary?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fn: (ctx: any) => Promise<unknown> }

type AuthMode = RouteDef['auth'];
type CtxFor<A extends AuthMode, B> = {
  req: NextRequest; params: Record<string, string>; body: B; query: URLSearchParams; ip: string | null;
  staff: A extends 'staff' ? StaffActor : StaffActor | null;
  vendor: A extends 'vendor' ? VendorActor : VendorActor | null;
};
/** Declares an endpoint; the context is narrowed by auth mode (auth: 'staff' guarantees a staff actor). */
export const route = <A extends AuthMode, S extends ZodTypeAny | undefined = undefined>(d: {
  method: Method; path: string; auth: A; permission?: Permission; body?: S; allowWithout2fa?: boolean; summary?: string;
  fn: (ctx: CtxFor<A, S extends ZodTypeAny ? z.infer<S> : undefined>) => Promise<unknown>;
}) => d as unknown as RouteDef;

export function router(defs: RouteDef[]) {
  const compiled = defs.map((d) => ({ ...d, re: new RegExp('^' + d.path.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h: handler(d as never, d.fn as never) }));
  const dispatch = async (req: NextRequest, ctx: { params: { path?: string[] } }) => {
    const p = (ctx.params.path ?? []).map(decodeURIComponent).join('/');
    let methodMismatch = false;
    for (const r of compiled) {
      const m = r.re.exec(p);
      if (!m) continue;
      if (r.method !== req.method) { methodMismatch = true; continue; }
      return r.h(req, { params: { ...(m.groups ?? {}) } });
    }
    return NextResponse.json({ error: { code: methodMismatch ? 'method_not_allowed' : 'not_found', message: methodMismatch ? 'Method not allowed.' : 'No such endpoint.' } }, { status: methodMismatch ? 405 : 404 });
  };
  return { GET: dispatch, POST: dispatch, PUT: dispatch, PATCH: dispatch, DELETE: dispatch };
}
