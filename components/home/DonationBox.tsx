'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from '@/lib/i18n/client';
import PayButton from '@/components/PayButton';

export default function DonationBox({ min, max, signedIn }: { min: number; max: number; signedIn: boolean }) {
  const { t } = useI18n();
  const presets = [101, 251, 501, 1001].filter(n => n >= min && n <= max);
  const [amt, setAmt] = useState(String(presets[1] || presets[0] || min));
  const n = Number(amt);
  const valid = Number.isFinite(n) && n >= min && n <= max;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('home.donateAmount')}>
        {presets.map(p => <button key={p} type="button" aria-pressed={amt === String(p)} onClick={() => setAmt(String(p))} className={`rounded-lg border px-3 py-1.5 font-semibold ${amt === String(p) ? 'border-maroon-700 bg-maroon-700 text-white' : 'border-maroon-200 bg-white text-maroon-800 hover:bg-maroon-50'}`}>₹{p}</button>)}
      </div>
      <label className="block max-w-xs"><span className="label">{t('home.donateOther')}</span><input type="number" className="input" min={min} max={max} step="1" value={amt} onChange={e => setAmt(e.target.value)} /></label>
      {!valid && <p className="text-sm text-danger-700">{t('home.donateRange', { min: String(min), max: String(max) })}</p>}
      {signedIn
        ? <PayButton product="donation" amount={Math.round(n)} disabled={!valid} label={t('home.donateBtn', { amount: valid ? String(Math.round(n)) : '' })} onPaid={() => undefined} />
        : <Link href="/login?next=/" className="btn-primary">{t('home.donateLogin')}</Link>}
      <p className="hint">{t('home.donateNote')}</p>
    </div>
  );
}
