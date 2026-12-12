import Link from 'next/link';
import { withDb } from '@/lib/server/db';
import { productLabel } from '@/lib/server/billing';
import { money } from '@/lib/money';
import PaymentsAdmin from '@/components/admin/PaymentsAdmin';

export const metadata = { title: 'Payments & invoices' };

const STATUSES = ['paid', 'created', 'failed', 'all'] as const;

export default async function AdminPayments({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const sp = await searchParams;
  const status = (STATUSES as readonly string[]).includes(sp.status || '') ? sp.status! : 'paid';
  const q = (sp.q || '').trim().toLowerCase();
  const d = await withDb(db => {
    const paid = db.payments.filter(p => p.status === 'paid');
    const fy = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;
    const since = `${fy}-04-01`;
    return {
      totals: { count: paid.length, gross: paid.reduce((a, p) => a + p.amount, 0), refunded: paid.reduce((a, p) => a + (p.refundedAmount || 0), 0), fy: paid.filter(p => (p.paidAt || '') >= since).reduce((a, p) => a + p.amount - (p.refundedAmount || 0), 0), since },
      rows: db.payments.filter(p => (status === 'all' || p.status === status) && (!q || [p.userEmail, p.invoiceNumber, p.schoolName, p.razorpayPaymentId, p.razorpayOrderId, p.buyer.name].some(v => (v || '').toLowerCase().includes(q)))).slice(0, 300),
      schools: db.schools.filter(s => !s.demo).map(s => ({ id: s.id, name: s.name })),
      events: db.events.filter(e => !e.paidAt && !e.demo).map(e => ({ id: e.id, title: e.title })),
    };
  });
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Payments & invoices</h1>
        <p className="text-ink-soft">Every order, online or recorded by you. Open an invoice to print it. <Link href="/admin/billing">Billing settings</Link></p>
      </div>
      <dl className="grid gap-3 sm:grid-cols-4">
        {[['Paid orders', String(d.totals.count)], ['Received (all time)', money(d.totals.gross)], ['Refunded', money(d.totals.refunded)], [`Net since ${d.totals.since}`, money(d.totals.fy)]].map(([k, v]) => <div key={k} className="card"><dt className="text-sm text-ink-muted">{k}</dt><dd className="text-xl font-bold">{v}</dd></div>)}
      </dl>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label><span className="label">Status</span><select name="status" className="input" defaultValue={status}>{STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="grow"><span className="label">Search</span><input name="q" className="input" defaultValue={sp.q || ''} placeholder="Email, invoice, school, Razorpay id" /></label>
        <button className="btn-ghost">Filter</button>
        <a className="btn-ghost" href="/api/admin/payments">Download CSV (all paid)</a>
      </form>
      <PaymentsAdmin rows={d.rows.map(p => ({ id: p.id, invoice: p.invoiceNumber || '', status: p.status, source: p.source, what: productLabel(p), who: `${p.buyer.name} · ${p.userEmail}`, amount: p.amount, refunded: p.refundedAmount || 0, date: (p.paidAt || p.createdAt).slice(0, 10), until: p.activeUntil || '', method: p.methodDetail || '', failure: p.failureReason || '', test: !!p.testMode }))} schools={d.schools} events={d.events} />
    </div>
  );
}
