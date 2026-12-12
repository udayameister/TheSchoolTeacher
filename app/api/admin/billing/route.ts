import type { NextRequest } from 'next/server';
import { fail, guard, isResponse, json, readJson } from '@/lib/server/http';
import { audit, withDb } from '@/lib/server/db';
import { billingSettings } from '@/lib/server/billing';
import { cleanBillingSettings } from '@/lib/server/billingAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await guard(req, { roles: ['platform_admin'] });
  if (isResponse(g)) return g;
  return json({ ok: true, settings: await withDb(db => billingSettings(db)) });
}

/** Saves the billing settings (prices live in Master data → School subscription categories). */
export async function PUT(req: NextRequest) {
  const g = await guard(req, { roles: ['platform_admin'] });
  if (isResponse(g)) return g;
  const b = await readJson<Record<string, unknown>>(req, 20_000);
  if (!b) return fail('Invalid request.');
  const r = await withDb(db => {
    const { settings, error } = cleanBillingSettings(db, b);
    if (!settings) return { error };
    db.billing = settings;
    audit(db, { actorId: g.user!.id, action: 'billing.settings', detail: `enforce=${settings.enforce} offer=${settings.launchOffer.enabled ? settings.launchOffer.freeUntil : 'off'} events=₹${settings.events.priceInr}` });
    return { settings };
  });
  return r.error ? fail(r.error) : json({ ok: true, settings: r.settings });
}
