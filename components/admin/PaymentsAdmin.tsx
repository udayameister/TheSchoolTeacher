'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/clientApi';

type Row = { id: string; invoice: string; status: string; source: string; what: string; who: string; amount: number; refunded: number; date: string; until: string; method: string; failure: string; test: boolean };
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const METHODS = { bank_transfer: 'Bank transfer', upi: 'UPI', cheque: 'Cheque / DD', cash: 'Cash', other: 'Other' };

export default function PaymentsAdmin({ rows, schools, events }: { rows: Row[]; schools: { id: string; name: string }[]; events: { id: string; title: string }[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refund, setRefund] = useState<Row | null>(null);
  const [rf, setRf] = useState({ amount: '', note: '', endAccess: false, manual: false });
  const [off, setOff] = useState({ product: 'school_subscription', email: '', schoolId: '', eventId: '', amount: '', method: 'bank_transfer', reference: '', paidOn: new Date().toISOString().slice(0, 10), months: '', note: '' });
  const done = (ok: boolean, text: string) => { setMsg({ ok, text }); setBusy(false); if (ok) router.refresh(); };

  async function reconcile() {
    setBusy(true);
    const r = await api<{ checked: number; paid: number; failed: number }>('/api/admin/payments', { action: 'reconcile' });
    done(r.ok, r.ok ? `Checked ${r.checked} open orders with Razorpay: ${r.paid} paid, ${r.failed} failed.` : r.error || 'Failed.');
  }
  async function doRefund(e: React.FormEvent) {
    e.preventDefault(); if (!refund) return;
    if (!confirm(`Refund ${rf.amount ? inr(Number(rf.amount)) : 'the full remaining amount'} on ${refund.invoice}?${rf.manual ? '' : ' Razorpay will send the money back.'}`)) return;
    setBusy(true);
    const r = await api('/api/admin/payments', { action: 'refund', paymentId: refund.id, ...rf });
    done(r.ok, r.ok ? 'Refund recorded.' : r.error || 'Refund failed.');
    if (r.ok) setRefund(null);
  }
  async function recordOffline(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const r = await api<{ invoice: string }>('/api/admin/payments', { action: 'offline', ...off });
    done(r.ok, r.ok ? `Recorded. Invoice ${r.invoice}; the buyer has been emailed a receipt.` : r.error || 'Failed.');
  }
  const set = (k: keyof typeof off, v: string) => setOff(p => ({ ...p, [k]: v }));

  return (
    <div className="space-y-6">
      <p aria-live="polite" className={msg ? (msg.ok ? 'alert-ok' : 'alert-error') : 'sr-only'}>{msg?.text}</p>
      <button type="button" className="btn-ghost" disabled={busy} onClick={reconcile}>Check open orders with Razorpay</button>
      {rows.length ? (
        <div className="relative overflow-x-auto"><table className="table">
          <thead><tr><th scope="col">Date</th><th scope="col">Invoice</th><th scope="col">For</th><th scope="col">Buyer</th><th scope="col">Amount</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.id}>
              <td className="whitespace-nowrap">{r.date}</td>
              <td className="whitespace-nowrap">{r.invoice ? <Link href={`/invoice/${r.id}`}>{r.invoice}</Link> : '—'}{r.test && <span className="ml-1 badge border-line">test</span>}</td>
              <td>{r.what}{r.until && <span className="hint block">until {r.until}</span>}</td>
              <td className="text-sm">{r.who}</td>
              <td className="whitespace-nowrap">{inr(r.amount)}{r.refunded > 0 && <span className="block text-sm text-danger-700">−{inr(r.refunded)} refunded</span>}</td>
              <td>{r.status}{r.source === 'offline' ? ' (offline)' : ''}{r.method && <span className="hint block">{r.method}</span>}{r.failure && <span className="hint block">{r.failure}</span>}</td>
              <td>{r.status === 'paid' && r.refunded < r.amount && <button type="button" className="btn-ghost" onClick={() => { setRefund(r); setRf({ amount: '', note: '', endAccess: false, manual: r.source === 'offline' }); setMsg(null); }}>Refund</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <p className="card text-ink-soft">No payments match.</p>}

      {refund && (
        <form onSubmit={doRefund} className="card space-y-3">
          <h2 className="text-lg font-bold">Refund {refund.invoice}</h2>
          <p className="text-sm">Paid {inr(refund.amount)}{refund.refunded ? `, already refunded ${inr(refund.refunded)}` : ''}.</p>
          <label className="block"><span className="label">Amount (empty = all that remains)</span><input type="number" min={1} step="0.01" className="input max-w-xs" value={rf.amount} onChange={e => setRf({ ...rf, amount: e.target.value })} /></label>
          <label className="block"><span className="label">Reason (shown to the buyer)</span><input className="input" maxLength={200} value={rf.note} onChange={e => setRf({ ...rf, note: e.target.value })} /></label>
          <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={rf.endAccess} onChange={e => setRf({ ...rf, endAccess: e.target.checked })} />End the subscription / unpublish the event now</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={rf.manual} onChange={e => setRf({ ...rf, manual: e.target.checked })} />I returned the money myself (do not call Razorpay)</label>
          <div className="flex gap-2"><button className="btn-danger" disabled={busy}>Refund</button><button type="button" className="btn-ghost" onClick={() => setRefund(null)}>Cancel</button></div>
        </form>
      )}

      <form onSubmit={recordOffline} className="card grid gap-4 sm:grid-cols-2" aria-labelledby="off-h">
        <h2 id="off-h" className="text-lg font-bold sm:col-span-2">Record an offline payment</h2>
        <p className="hint sm:col-span-2">For bank transfers, UPI or cheques received outside Razorpay. Enter the total received including GST; the invoice splits it.</p>
        <label><span className="label">For</span><select className="input" value={off.product} onChange={e => set('product', e.target.value)}><option value="school_subscription">School subscription</option><option value="event_listing">Event listing</option><option value="donation">Contribution</option></select></label>
        <label><span className="label">Buyer account email</span><input type="email" required className="input" value={off.email} onChange={e => set('email', e.target.value)} /></label>
        {off.product === 'school_subscription' && <>
          <label><span className="label">School</span><select required className="input" value={off.schoolId} onChange={e => set('schoolId', e.target.value)}><option value="">Choose…</option>{schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label><span className="label">Months (empty = standard)</span><input type="number" min={1} max={60} className="input" value={off.months} onChange={e => set('months', e.target.value)} /></label>
        </>}
        {off.product === 'event_listing' && <label className="sm:col-span-2"><span className="label">Event</span><select required className="input" value={off.eventId} onChange={e => set('eventId', e.target.value)}><option value="">Choose…</option>{events.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</select></label>}
        <label><span className="label">Total received (₹)</span><input type="number" required min={1} step="0.01" className="input" value={off.amount} onChange={e => set('amount', e.target.value)} /></label>
        <label><span className="label">Received on</span><input type="date" required className="input" value={off.paidOn} onChange={e => set('paidOn', e.target.value)} /></label>
        <label><span className="label">Method</span><select className="input" value={off.method} onChange={e => set('method', e.target.value)}>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label><span className="label">Reference (UTR / cheque no.)</span><input className="input" maxLength={80} value={off.reference} onChange={e => set('reference', e.target.value)} /></label>
        <label className="sm:col-span-2"><span className="label">Internal note</span><input className="input" maxLength={200} value={off.note} onChange={e => set('note', e.target.value)} /></label>
        <div className="sm:col-span-2"><button className="btn-primary" disabled={busy}>Record payment</button></div>
      </form>
    </div>
  );
}
