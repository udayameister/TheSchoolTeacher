import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/server/http';
import { withDb } from '@/lib/server/db';
import { billingSettings, productLabel } from '@/lib/server/billing';
import { lookupOf } from '@/lib/server/catalog';
import { money, rupeesInWords } from '@/lib/money';
import { Logo } from '@/components/Logo';
import PrintButton from '@/components/PrintButton';
import { ROLES } from '@/types';

export const metadata = { title: 'Invoice', robots: { index: false } };

/**
 * Tax invoice / receipt (English, as invoices are kept for accounts). Visible to the payer, the administrators
 * of the school it was paid for, and the platform administrator.
 */
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireRole(ROLES, `/invoice/${id}`);
  const d = await withDb(db => {
    const p = db.payments.find(x => x.id === id && x.status === 'paid');
    if (!p) return null;
    const mine = p.userId === user.id || user.role === 'platform_admin' || (user.role === 'school_admin' && !!p.schoolId && (user.schoolId === p.schoolId || (!!user.groupId && db.schools.find(s => s.id === p.schoolId)?.groupId === user.groupId)));
    if (!mine) return null;
    const s = billingSettings(db);
    return { p, s, sellerState: s.seller.stateId ? lookupOf(db).get(s.seller.stateId)?.name || '' : '' };
  });
  if (!d) notFound();
  const { p, s } = d;
  const donation = p.product === 'donation';
  const taxed = p.cgst + p.sgst + p.igst > 0;
  const title = donation ? 'Receipt — voluntary contribution' : taxed ? 'Tax invoice' : 'Invoice';
  const row = (label: string, value: string, strong = false) => <tr className={strong ? 'font-bold' : ''}><td className="py-1 pr-4">{label}</td><td className="py-1 text-right">{value}</td></tr>;
  return (
    <div className="container-page max-w-3xl space-y-4 py-6 print:max-w-none print:p-0">
      <div className="flex justify-end gap-2 print:hidden"><PrintButton label="Print / Save as PDF" /></div>
      <article className="card space-y-6 bg-white text-[15px] print:border-0 print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
          <div>
            <Logo size={40} />
            <p className="mt-3 font-bold">{s.seller.legalName}</p>
            {s.seller.address && <p className="whitespace-pre-line text-sm">{s.seller.address}{d.sellerState && !s.seller.address.includes(d.sellerState) ? `, ${d.sellerState}` : ''}</p>}
            {s.seller.gstin && <p className="text-sm">GSTIN: {s.seller.gstin}</p>}
            <p className="text-sm">{s.seller.email}</p>
          </div>
          <div className="text-right">
            <h1 className="text-2xl font-bold">{title}</h1>
            <p className="text-sm">No. <strong>{p.invoiceNumber}</strong></p>
            <p className="text-sm">Date: {(p.paidAt || p.createdAt).slice(0, 10)}</p>
            {p.testMode && <p className="mt-1 rounded bg-marigold-100 px-2 text-sm font-bold">TEST PAYMENT — not a real invoice</p>}
          </div>
        </header>

        <section className="grid gap-4 sm:grid-cols-2">
          <div>
            <h2 className="text-sm font-bold uppercase text-ink-muted">{donation ? 'Received from' : 'Bill to'}</h2>
            <p className="font-semibold">{p.buyer.name}</p>
            {p.buyer.address && <p className="text-sm">{p.buyer.address}</p>}
            {p.buyer.stateName && <p className="text-sm">State: {p.buyer.stateName}</p>}
            {p.buyer.gstin && <p className="text-sm">GSTIN: {p.buyer.gstin}</p>}
            <p className="text-sm">{p.userEmail}</p>
          </div>
          {taxed && <div className="sm:text-right"><h2 className="text-sm font-bold uppercase text-ink-muted">Place of supply</h2><p>{p.buyer.stateName || '—'}</p></div>}
        </section>

        <table className="w-full border-collapse text-sm">
          <thead><tr className="border-y border-line text-left"><th className="py-2 pr-2">Description</th>{!donation && <th className="py-2 pr-2">SAC</th>}<th className="py-2 text-right">Amount</th></tr></thead>
          <tbody>
            <tr className="border-b border-line align-top">
              <td className="py-2 pr-2">{productLabel(p)}{p.activeFrom && p.activeUntil && p.product === 'school_subscription' ? <span className="block text-ink-muted">Period: {p.activeFrom} to {p.activeUntil}</span> : null}</td>
              {!donation && <td className="py-2 pr-2">{s.seller.sac}</td>}
              <td className="py-2 text-right">{money(p.base)}</td>
            </tr>
          </tbody>
        </table>

        <div className="flex justify-end">
          <table className="text-sm">
            <tbody>
              {row(taxed ? 'Taxable value' : 'Amount', money(p.base))}
              {p.cgst > 0 && row(`CGST @ ${p.gstPercent / 2}%`, money(p.cgst))}
              {p.sgst > 0 && row(`SGST @ ${p.gstPercent / 2}%`, money(p.sgst))}
              {p.igst > 0 && row(`IGST @ ${p.gstPercent}%`, money(p.igst))}
              {row('Total', money(p.amount), true)}
              {(p.refundedAmount || 0) > 0 && row('Refunded', `− ${money(p.refundedAmount!)}`)}
            </tbody>
          </table>
        </div>
        <p className="text-sm"><strong>Amount in words:</strong> {rupeesInWords(p.amount)}</p>

        <section className="border-t border-line pt-3 text-sm">
          <p>Paid {p.source === 'offline' ? 'offline' : 'online'}{p.methodDetail ? ` · ${p.methodDetail}` : ''}{p.razorpayPaymentId ? ` · Razorpay ${p.razorpayPaymentId}` : ''}</p>
          {(p.refunds || []).map(r => <p key={r.id}>Refund {money(r.amount)} on {r.at.slice(0, 10)} ({r.status}){r.note ? ` — ${r.note}` : ''}</p>)}
          {donation && <p className="mt-2 text-ink-muted">A voluntary contribution to support the platform. It buys no service and is not eligible for an income-tax deduction.</p>}
          {!taxed && !donation && <p className="mt-2 text-ink-muted">No GST is charged on this invoice.</p>}
          <p className="mt-2 text-ink-muted">This is a computer-generated document and needs no signature.</p>
        </section>
      </article>
    </div>
  );
}
