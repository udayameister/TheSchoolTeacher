'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/clientApi';
import type { BillingSettings } from '@/types';

export default function BillingSettingsForm({ initial, categories, states }: { initial: BillingSettings; categories: { id: string; name: string }[]; states: { id: string; name: string }[] }) {
  const router = useRouter();
  const [s, setS] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const up = <K extends keyof BillingSettings>(k: K, v: BillingSettings[K]) => setS(p => ({ ...p, [k]: v }));
  const field = (label: string, input: React.ReactNode, hint?: string) => <label className="block"><span className="label">{label}</span>{input}{hint && <span className="hint block">{hint}</span>}</label>;
  async function save(e: React.FormEvent) {
    e.preventDefault(); setMsg(null);
    const r = await api('/api/admin/billing', s, 'PUT');
    setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: r.error || 'Failed.' });
    if (r.ok) router.refresh();
  }
  return (
    <form onSubmit={save} className="space-y-6">
      <section className="card space-y-3">
        <h2 className="text-lg font-bold">Subscription</h2>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 h-5 w-5" checked={s.enforce} onChange={e => up('enforce', e.target.checked)} /><span><strong>Require a subscription</strong> to publish new vacancies and use talent search. <span className="hint block">Off: every verified school can post for free. Vacancies already published stay up either way.</span></span></label>
        <div className="grid gap-4 sm:grid-cols-3">
          {field('Subscription length (months)', <input type="number" className="input" min={1} max={60} value={s.durationMonths} onChange={e => up('durationMonths', Number(e.target.value))} />)}
          {field('Grace period after the end (days)', <input type="number" className="input" min={0} max={60} value={s.graceDays} onChange={e => up('graceDays', Number(e.target.value))} />)}
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="text-lg font-bold">Launch offer</h2>
        <p className="hint">Free access for verified schools until the date you set. It applies only after you verify and approve a school.</p>
        <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={s.launchOffer.enabled} onChange={e => up('launchOffer', { ...s.launchOffer, enabled: e.target.checked })} /><strong>Launch offer on</strong></label>
        {field('Free until (inclusive)', <input type="date" className="input max-w-xs" value={s.launchOffer.freeUntil || ''} onChange={e => up('launchOffer', { ...s.launchOffer, freeUntil: e.target.value || null })} />)}
        <fieldset><legend className="label">Categories covered (none ticked = all)</legend>
          {categories.map(c => <label key={c.id} className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={s.launchOffer.categoryIds.includes(c.id)} onChange={e => up('launchOffer', { ...s.launchOffer, categoryIds: e.target.checked ? [...s.launchOffer.categoryIds, c.id] : s.launchOffer.categoryIds.filter(x => x !== c.id) })} />{c.name}</label>)}
        </fieldset>
      </section>

      <section className="card space-y-3">
        <h2 className="text-lg font-bold">Event listings</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {field('Price per listing (₹, before GST)', <input type="number" className="input" min={0} step="1" value={s.events.priceInr} onChange={e => up('events', { ...s.events, priceInr: Number(e.target.value) })} />, '0 = listings are free.')}
          {field('Free until (inclusive)', <input type="date" className="input" value={s.events.freeUntil || ''} onChange={e => up('events', { ...s.events, freeUntil: e.target.value || null })} />, 'Listings are free up to this date even if a price is set.')}
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="text-lg font-bold">Voluntary contributions (home page)</h2>
        <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={s.donations.enabled} onChange={e => up('donations', { ...s.donations, enabled: e.target.checked })} /><strong>Show the contribution box</strong></label>
        <div className="grid gap-4 sm:grid-cols-2">
          {field('Smallest amount (₹)', <input type="number" className="input" min={1} value={s.donations.minInr} onChange={e => up('donations', { ...s.donations, minInr: Number(e.target.value) })} />)}
          {field('Largest amount (₹)', <input type="number" className="input" min={1} value={s.donations.maxInr} onChange={e => up('donations', { ...s.donations, maxInr: Number(e.target.value) })} />)}
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="text-lg font-bold">Invoices and GST</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {field('Legal name (seller)', <input className="input" maxLength={150} value={s.seller.legalName} onChange={e => up('seller', { ...s.seller, legalName: e.target.value })} />)}
          {field('GSTIN', <input className="input uppercase" maxLength={15} value={s.seller.gstin} onChange={e => up('seller', { ...s.seller, gstin: e.target.value })} />, 'Leave empty if not registered: no GST is charged then.')}
          <div className="sm:col-span-2">{field('Address', <textarea className="input min-h-[60px]" maxLength={300} value={s.seller.address} onChange={e => up('seller', { ...s.seller, address: e.target.value })} />)}</div>
          {field('State of registration', <select className="input" value={s.seller.stateId || ''} onChange={e => up('seller', { ...s.seller, stateId: e.target.value || null })}><option value="">—</option>{states.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>, 'Buyers in this state pay CGST + SGST; others pay IGST.')}
          {field('GST rate (%)', <input type="number" className="input" min={0} max={40} step="0.01" value={s.gstPercent} onChange={e => up('gstPercent', Number(e.target.value))} />)}
          {field('SAC code', <input className="input" maxLength={10} value={s.seller.sac} onChange={e => up('seller', { ...s.seller, sac: e.target.value })} />)}
          {field('Invoice prefix', <input className="input" maxLength={8} value={s.invoicePrefix} onChange={e => up('invoicePrefix', e.target.value)} />, 'Invoices: PREFIX/2026-27/0001; contribution receipts: PREFIX-R/2026-27/0001.')}
          {field('Billing email', <input type="email" className="input" maxLength={120} value={s.seller.email} onChange={e => up('seller', { ...s.seller, email: e.target.value })} />)}
        </div>
      </section>

      <div className="flex items-center gap-3"><button className="btn-primary">Save settings</button><p aria-live="polite" className={msg?.ok ? 'text-success-700' : 'text-danger-700'}>{msg?.text}</p></div>
    </form>
  );
}
