import type { NextRequest } from 'next/server';
import { fail, guard, isResponse, json, readJson } from '@/lib/server/http';
import { createOrder, type OrderInput } from '@/lib/server/payments';
import { ROLES } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Creates a Razorpay order: { product: "school_subscription" | "event_listing" | "donation", eventId?, amount? (donations) }. */
export async function POST(req: NextRequest) {
  const g = await guard(req, { roles: ROLES, limit: [20, 10 * 60_000] });
  if (isResponse(g)) return g;
  const b = await readJson<OrderInput>(req, 2_000);
  if (!b || !['school_subscription', 'event_listing', 'donation'].includes(String(b.product))) return fail('Invalid request.');
  const r = await createOrder(g.user!.id, { product: b.product, eventId: typeof b.eventId === 'string' ? b.eventId : undefined, amount: Number(b.amount) || undefined, schoolId: typeof b.schoolId === 'string' ? b.schoolId : undefined });
  if (!r.ok) return fail(r.error, r.status);
  return json({ ok: true, keyId: r.keyId, order: r.order, paymentId: r.payment.id, name: g.user!.name, email: g.user!.email, description: r.payment.product, testMode: !!r.payment.testMode });
}
