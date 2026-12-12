import Link from 'next/link';
import { withDb } from '@/lib/server/db';
import { billingSettings, categoryPrice, effectiveGst } from '@/lib/server/billing';
import { listMaster } from '@/lib/server/masterData';
import { razorpayPublic } from '@/lib/server/payments';
import BillingSettingsForm from '@/components/admin/BillingSettingsForm';

export const metadata = { title: 'Billing settings' };

export default async function AdminBilling() {
  const d = await withDb(db => ({
    s: billingSettings(db),
    gst: effectiveGst(billingSettings(db)),
    categories: listMaster(db, 'schoolCategories').map(c => ({ id: c.id, name: c.name, price: categoryPrice(c), verify: !!c.verify })),
    states: listMaster(db, 'states').map(s => ({ id: s.id, name: s.name })),
  }));
  const rz = razorpayPublic();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Billing settings</h1>
        <p className="text-ink-soft">Every price, period and offer here is yours to set. Category prices are in <Link href="/admin/master/schoolCategories">Master data → School subscription categories</Link>.</p>
      </div>
      <section className="card space-y-2">
        <h2 className="text-lg font-bold">Razorpay</h2>
        <p>{rz.configured ? <>Connected{rz.testMode ? <strong> in TEST mode</strong> : ' (live keys)'}. Webhook: {rz.webhook ? 'secret set' : <strong>RAZORPAY_WEBHOOK_SECRET not set</strong>}.</> : <strong>Not connected: set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in the hosting secrets. Until then schools can only pay offline (record it under Payments).</strong>}</p>
        <p className="hint">Webhook URL for the Razorpay dashboard: https://www.theschoolteacher.in/api/payments/webhook — events payment.captured, order.paid, payment.failed, refund.created, refund.processed, refund.failed.</p>
      </section>
      <section className="card space-y-2">
        <h2 className="text-lg font-bold">School categories and prices</h2>
        <div className="relative overflow-x-auto"><table className="table"><thead><tr><th scope="col">Category</th><th scope="col">Price / year (before GST)</th></tr></thead>
          <tbody>{d.categories.map(c => <tr key={c.id}><td>{c.name}</td><td>{c.price > 0 ? `₹${c.price.toLocaleString('en-IN')}` : <strong>not set</strong>}{c.verify ? ' · placeholder (VERIFY)' : ''}</td></tr>)}</tbody></table></div>
        <p className="hint">A category with price 0 that you have confirmed (VERIFY cleared) is free. Until a price is set, schools in that category cannot pay online.</p>
      </section>
      <BillingSettingsForm initial={d.s} categories={d.categories} states={d.states} />
      <p className="hint">GST on invoices now: {d.gst > 0 ? `${d.gst}%` : 'none (enter your GSTIN to charge GST)'}.</p>
    </div>
  );
}
