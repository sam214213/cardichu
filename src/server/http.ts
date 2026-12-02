import { NextRequest, NextResponse } from 'next/server';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { AppError, forbidden, unauthorized } from '@/server/lib/errors';
import { clientIpFrom } from '@/server/lib/util';
import { currentStaff, currentVendor } from '@/server/auth/session';
import type { StaffActor, VendorActor } from '@/server/auth/actors';
import type { Permission } from '@/shared/permissions';

type AuthMode = 'none' | 'staff' | 'vendor' | 'any';

interface Ctx<B> {
  req: NextRequest;
  params: Record<string, string>;
  body: B;
  query: URLSearchParams;
  staff: StaffActor | null;
  vendor: VendorActor | null;
  ip: string | null;
}

interface Options<S extends ZodTypeAny | undefined> {
  auth: AuthMode;
  permission?: Permission;
  body?: S;
  /** Staff 2FA gate: when STAFF_REQUIRE_2FA=true, staff without TOTP can only reach 2FA setup. */
  allowWithout2fa?: boolean;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function sameOrigin(req: NextRequest) {
  // CSRF defence in depth on top of SameSite=Lax cookies: mutating requests must come from our origin.
  const origin = req.headers.get('origin');
  if (!origin) return req.headers.get('x-cardichu-client') === '1'; // non-browser clients (mobile, tests) send this header
  try { return new URL(origin).host === (req.headers.get('x-forwarded-host') ?? req.headers.get('host')); } catch { return false; }
}

export function handler<S extends ZodTypeAny | undefined = undefined>(
  opts: Options<S>,
  fn: (ctx: Ctx<S extends ZodTypeAny ? z.infer<S> : undefined>) => Promise<unknown>,
) {
  return async (req: NextRequest, route: { params?: Record<string, string> }) => {
    try {
      if (MUTATING.has(req.method) && !sameOrigin(req)) throw forbidden('Cross-site request blocked.');

      let staff: StaffActor | null = null, vendor: VendorActor | null = null;
      if (opts.auth === 'staff' || opts.auth === 'any') staff = await currentStaff();
      if (opts.auth === 'vendor' || opts.auth === 'any') vendor = await currentVendor();
      if (opts.auth === 'staff' && !staff) throw unauthorized('Sign in with a staff account.');
      if (opts.auth === 'vendor' && !vendor) throw unauthorized('Sign in to your vendor account.');
      if (opts.auth === 'any' && !staff && !vendor) throw unauthorized();
      if (staff && process.env.STAFF_REQUIRE_2FA === 'true' && !staff.totpEnabled && !opts.allowWithout2fa) {
        throw new AppError(403, 'mfa_enrollment_required', 'Set up two-factor authentication to continue.');
      }
      if (opts.permission) {
        if (!staff) throw forbidden();
        if (!staff.permissions.has(opts.permission)) throw forbidden();
      }

      let body: unknown = undefined;
      if (opts.body) {
        const raw = await req.json().catch(() => { throw new AppError(400, 'bad_json', 'Request body must be JSON.'); });
        body = opts.body.parse(raw);
      }
      const ip = clientIpFrom(req.headers);
      const result = await fn({ req, params: route.params ?? {}, body: body as never, query: req.nextUrl.searchParams, staff, vendor, ip });
      if (result instanceof Response) return result;
      return NextResponse.json({ data: result ?? null });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function errorResponse(e: unknown) {
  if (e instanceof AppError) return NextResponse.json({ error: { code: e.code, message: e.message, details: e.details ?? null } }, { status: e.status });
  if (e instanceof ZodError) {
    const issues = e.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return NextResponse.json({ error: { code: 'validation', message: issues[0] ? `${issues[0].path || 'input'}: ${issues[0].message}` : 'Invalid input', details: issues } }, { status: 400 });
  }
  const pg = e as { code?: string; constraint?: string };
  if (pg?.code === '23505') return NextResponse.json({ error: { code: 'conflict', message: 'That record already exists or the table was just taken.', details: { constraint: pg.constraint } } }, { status: 409 });
  console.error('[api] unhandled error', e);
  return NextResponse.json({ error: { code: 'internal', message: 'Something failed on our side. The error was logged.' } }, { status: 500 });
}
