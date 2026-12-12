import { NextResponse, type NextRequest } from 'next/server';
import { fail, guard, isResponse, json, readJson } from '@/lib/server/http';
import { audit, withDb } from '@/lib/server/db';
import { productLabel } from '@/lib/server/billing';
import { reconcilePayments, recordOfflinePayment, refundPayment } from '@/lib/server/payments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const csvCell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]|^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };

/** CSV of the payments ledger (?from=YYYY-MM-DD&to=YYYY-MM-DD, by payment date). */
export async function GET(req: NextRequest) {
  const g = await guard(req, { roles: ['platform_admin'] });
  if (isResponse(g)) return g;
  const q = req.nextUrl.searchParams;
  const from = q.get('from') || '0000', to = q.get('to') || '9999';
  const rows = await withDb(db => {
    audit(db, { actorId: g.user!.id, action: 'payments.export', detail: `${from}..${to}` });
    return db.payments.filter(p => p.status === 'paid' && (p.paidAt || '').slice(0, 10) >= from && (p.paidAt || '').slice(0, 10) <= to);
  });
  const head = ['Invoice', 'Paid on', 'Product', 'Bill to', 'Buyer GSTIN', 'Buyer state', 'Email', 'Taxable value', 'GST %', 'CGST', 'SGST', 'IGST', 'Total', 'Refunded', 'Method', 'Source', 'Razorpay payment', 'Active until'];
  const lines = rows.map(p => [p.invoiceNumber, (p.paidAt || '').slice(0, 10), productLabel(p), p.buyer.name, p.buyer.gstin, p.buyer.stateName, p.userEmail, p.base, p.gstPercent, p.cgst, p.sgst, p.igst, p.amount, p.refundedAmount || 0, p.methodDetail, p.source, p.razorpayPaymentId, p.activeUntil].map(csvCell).join(','));
  return new NextResponse([head.join(','), ...lines].join('\r\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="payments-${from}-${to}.csv"`, 'Cache-Control': 'no-store' } });
}

/** { action: "offline" (+ fields) | "refund" (+ paymentId, amount?, note?, endAccess?, manual?) | "reconcile" }. */
export async function POST(req: NextRequest) {
  const g = await guard(req, { roles: ['platform_admin'] });
  if (isResponse(g)) return g;
  const b = await readJson<Record<string, unknown>>(req, 10_000);
  if (!b) return fail('Invalid request.');
  if (b.action === 'reconcile') return json({ ok: true, ...(await reconcilePayments()) });
  if (b.action === 'refund') {
    const r = await refundPayment(g.user!.id, { paymentId: String(b.paymentId || ''), amount: b.amount === '' || b.amount === undefined || b.amount === null ? null : Number(b.amount), note: String(b.note || ''), endAccess: b.endAccess === true, manual: b.manual === true });
    return r.ok ? json({ ok: true }) : fail(r.error || 'Refund failed.');
  }
  if (b.action === 'offline') {
    const r = await recordOfflinePayment(g.user!.id, { email: String(b.email || ''), product: String(b.product || ''), amount: Number(b.amount), method: String(b.method || ''), reference: String(b.reference || ''), paidOn: String(b.paidOn || ''), schoolId: String(b.schoolId || ''), eventId: String(b.eventId || ''), months: Number(b.months) || undefined, note: String(b.note || '') });
    return r.ok ? json({ ok: true, invoice: r.payment!.invoiceNumber }) : fail(r.error || 'Could not record the payment.');
  }
  return fail('Unknown action.');
}
