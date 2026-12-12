'use client';
import { useState } from 'react';
import { useI18n } from '@/lib/i18n/client';
import { api } from '@/lib/clientApi';

export default function BillingDetailsForm({ initial }: { initial: { legalName: string; gstin: string; address: string; pincode: string } }) {
  const { t } = useI18n();
  const [f, setF] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF(p => ({ ...p, [k]: v }));
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    const r = await api('/api/school/billing', f, 'PUT');
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: t('billing.saved') } : { ok: false, text: r.error?.includes('.') ? t(r.error) : r.error || t('common.somethingWrong') });
  }
  return (
    <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
      <div className="sm:col-span-2"><label htmlFor="bd-name" className="label">{t('billing.legalName')}</label><input id="bd-name" className="input" required maxLength={150} value={f.legalName} onChange={e => set('legalName', e.target.value)} /></div>
      <div><label htmlFor="bd-gstin" className="label">{t('billing.gstin')}</label><input id="bd-gstin" className="input uppercase" maxLength={15} placeholder="37ABCDE1234F1Z5" value={f.gstin} onChange={e => set('gstin', e.target.value)} /><p className="hint">{t('billing.gstinHint')}</p></div>
      <div><label htmlFor="bd-pin" className="label">{t('billing.pincode')}</label><input id="bd-pin" className="input" inputMode="numeric" maxLength={6} value={f.pincode} onChange={e => set('pincode', e.target.value)} /></div>
      <div className="sm:col-span-2"><label htmlFor="bd-addr" className="label">{t('billing.address')}</label><textarea id="bd-addr" className="input min-h-[70px]" maxLength={300} value={f.address} onChange={e => set('address', e.target.value)} /></div>
      <div className="sm:col-span-2 flex items-center gap-3"><button className="btn-primary" disabled={busy}>{busy ? t('common.loading') : t('common.save')}</button><p aria-live="polite" className={msg?.ok ? 'text-success-700' : 'text-danger-700'}>{msg?.text}</p></div>
    </form>
  );
}
