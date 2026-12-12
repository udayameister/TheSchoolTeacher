import type { NextRequest } from 'next/server';
import { fail, guard, isResponse, json, readJson } from '@/lib/server/http';
import { audit, withDb } from '@/lib/server/db';
import { currentSchool } from '@/lib/server/schools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Billing details printed on the school's invoices (legal name, GSTIN, address). School administrators only. */
export async function PUT(req: NextRequest) {
  const g = await guard(req, { roles: ['school_admin'], limit: [30, 60 * 60_000] });
  if (isResponse(g)) return g;
  const b = await readJson<Record<string, unknown>>(req, 4_000);
  const s = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '');
  const legalName = s(b?.legalName, 150);
  const gstin = s(b?.gstin, 15).toUpperCase();
  const pincode = s(b?.pincode, 6);
  if (legalName.length < 3) return fail('billing.errLegalName');
  if (gstin && !GSTIN.test(gstin)) return fail('billing.errGstin');
  if (pincode && !/^[1-9]\d{5}$/.test(pincode)) return fail('billing.errPincode');
  const r = await withDb(db => {
    const school = currentSchool(db, g.user!);
    if (!school) return false;
    school.billing = { legalName, gstin: gstin || null, address: s(b?.address, 300) || null, pincode: pincode || null };
    audit(db, { actorId: g.user!.id, action: 'school.billing', target: school.id });
    return true;
  });
  return r ? json({ ok: true }) : fail('Not found.', 404);
}
