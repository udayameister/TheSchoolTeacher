import type { NextRequest } from 'next/server';
import { fail, guard, isResponse, json, readJson } from '@/lib/server/http';
import { withDb } from '@/lib/server/db';
import { checkoutSignatureValid, completePayment, markFailed } from '@/lib/server/payments';
import { ROLES } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Called by the browser after Razorpay checkout: verifies the signature and activates what was bought. */
export async function POST(req: NextRequest) {
  const g = await guard(req, { roles: ROLES, limit: [30, 10 * 60_000] });
  if (isResponse(g)) return g;
  const b = await readJson<Record<string, unknown>>(req, 4_000);
  const orderId = String(b?.razorpay_order_id || '').slice(0, 60);
  const paymentId = String(b?.razorpay_payment_id || '').slice(0, 60);
  const signature = String(b?.razorpay_signature || '').slice(0, 200);
  const owner = await withDb(db => db.payments.find(p => p.razorpayOrderId === orderId)?.userId);
  if (!orderId || owner !== g.user!.id) return fail('This payment does not belong to your account.', 403);
  if (b?.failed) { await markFailed(orderId, typeof b.reason === 'string' ? b.reason : undefined); return json({ ok: true }); }
  if (!checkoutSignatureValid(orderId, paymentId, signature)) return fail('The payment could not be verified. If money was deducted, it will be confirmed automatically within an hour or refunded by Razorpay.');
  const r = await completePayment(orderId, paymentId);
  return r.ok ? json({ ok: true, paymentId: r.payment!.id, invoice: r.payment!.invoiceNumber }) : fail(r.error || 'Could not confirm the payment.');
}
