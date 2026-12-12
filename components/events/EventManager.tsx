'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { useI18n } from '@/lib/i18n/client';
import { api } from '@/lib/clientApi';
import { EVENT_KINDS, type SchoolEvent } from '@/types';
import PayButton from '@/components/PayButton';

type Form = { id?: string; kind: string; title: string; organiser: string; description: string; mode: string; venue: string; city: string; stateId: string; startDate: string; endDate: string; startTime: string; registrationUrl: string; feeText: string; audience: string; contactEmail: string };
const blank: Form = { kind: 'workshop', title: '', organiser: '', description: '', mode: 'in_person', venue: '', city: '', stateId: '', startDate: '', endDate: '', startTime: '', registrationUrl: '', feeText: '', audience: '', contactEmail: '' };
const toForm = (e: SchoolEvent): Form => ({ id: e.id, kind: e.kind, title: e.title, organiser: e.organiser, description: e.description, mode: e.mode, venue: e.venue || '', city: e.city || '', stateId: e.stateId || '', startDate: e.startDate, endDate: e.endDate, startTime: e.startTime || '', registrationUrl: e.registrationUrl || '', feeText: e.feeText || '', audience: e.audience || '', contactEmail: e.contactEmail || '' });

export default function EventManager({ events, states, free, price, online }: { events: SchoolEvent[]; states: { id: string; name: string }[]; free: boolean; price: string | null; online: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [f, setF] = useState<Form | null>(events.length ? null : blank);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof Form, v: string) => setF(p => (p ? { ...p, [k]: v } : p));
  const err = (e?: string) => (e && /^events\.\w+$/.test(e) ? t(e) : e || t('common.somethingWrong'));

  async function save(submit: boolean) {
    if (!f) return;
    setBusy(true); setMsg(null);
    const r = await api<{ id: string; status: string; needsPayment: boolean }>('/api/events', { action: 'save', ...f, submit });
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: err(r.error) }); return; }
    setMsg({ ok: true, text: !submit ? t('events.savedDraft') : r.needsPayment ? t('events.nowPay') : t('events.submitted') });
    setF(null); router.refresh();
  }
  async function act(action: 'submit' | 'delete', id: string) {
    if (action === 'delete' && !confirm(t('events.confirmDelete'))) return;
    setBusy(true);
    const r = await api<{ needsPayment: boolean }>('/api/events', { action, id });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: action === 'delete' ? t('events.deleted') : r.needsPayment ? t('events.nowPay') : t('events.submitted') } : { ok: false, text: err(r.error) });
    router.refresh();
  }
  const field = (id: string, label: string, input: React.ReactNode, hint?: string, wide = false) => <div className={wide ? 'sm:col-span-2' : ''}><label htmlFor={id} className="label">{label}</label>{input}{hint && <p className="hint">{hint}</p>}</div>;

  return (
    <div className="space-y-6">
      <p aria-live="polite" className={msg ? `rounded-lg p-3 ${msg.ok ? 'bg-success-50 text-success-700' : 'bg-danger-50 text-danger-700'}` : 'sr-only'}>{msg?.text}</p>
      {events.length > 0 && (
        <ul className="space-y-3">
          {events.map(e => (
            <li key={e.id} className="card flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-bold">{e.title}</p>
                <p className="text-sm text-ink-soft">{t(`events.kind_${e.kind}`)} · {e.startDate}{e.endDate !== e.startDate ? ` – ${e.endDate}` : ''}</p>
                <p className="mt-1"><span className="badge border-line">{t(`events.st_${e.status}`)}</span>{e.status === 'rejected' && e.reviewNote && <span className="ml-2 text-sm text-danger-700">{e.reviewNote}</span>}</p>
                {e.status === 'published' && <Link href={`/events/${e.id}`} className="text-sm">{t('events.view')}</Link>}
              </div>
              <div className="flex flex-wrap items-start gap-2">
                <button type="button" className="btn-ghost" onClick={() => { setF(toForm(e)); setMsg(null); }}><Pencil size={16} aria-hidden="true" />{t('events.edit')}</button>
                {e.status === 'draft' && <button type="button" className="btn-ghost" disabled={busy} onClick={() => act('submit', e.id)}><Send size={16} aria-hidden="true" />{t('events.submit')}</button>}
                {e.status === 'awaiting_payment' && (online ? <PayButton product="event_listing" eventId={e.id} label={t('events.pay', { price: price || '' })} onPaid={() => { setMsg({ ok: true, text: t('events.paidThanks') }); router.refresh(); }} /> : <p className="text-sm">{t('events.payOffline')}</p>)}
                {!e.paidAt && e.status !== 'published' && <button type="button" className="btn-ghost text-danger-700" disabled={busy} onClick={() => act('delete', e.id)}><Trash2 size={16} aria-hidden="true" />{t('events.delete')}</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!f && <button type="button" className="btn-primary" onClick={() => { setF(blank); setMsg(null); }}><Plus size={18} aria-hidden="true" />{t('events.new')}</button>}
      {f && (
        <form className="card grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); save(true); }}>
          <h2 className="text-lg font-bold sm:col-span-2">{f.id ? t('events.editTitle') : t('events.newTitle')}</h2>
          {field('ef-kind', t('events.kind'), <select id="ef-kind" className="input" value={f.kind} onChange={e => set('kind', e.target.value)}>{EVENT_KINDS.map(k => <option key={k} value={k}>{t(`events.kind_${k}`)}</option>)}</select>)}
          {field('ef-mode', t('events.mode'), <select id="ef-mode" className="input" value={f.mode} onChange={e => set('mode', e.target.value)}>{['in_person', 'online', 'hybrid'].map(k => <option key={k} value={k}>{t(`events.mode_${k}`)}</option>)}</select>)}
          {field('ef-title', t('events.fTitle'), <input id="ef-title" className="input" required minLength={5} maxLength={150} value={f.title} onChange={e => set('title', e.target.value)} />, undefined, true)}
          {field('ef-org', t('events.organiser'), <input id="ef-org" className="input" required maxLength={150} value={f.organiser} onChange={e => set('organiser', e.target.value)} />, undefined, true)}
          {field('ef-start', t('events.startDate'), <input id="ef-start" type="date" className="input" required value={f.startDate} onChange={e => { set('startDate', e.target.value); if (!f.endDate || f.endDate < e.target.value) set('endDate', e.target.value); }} />)}
          {field('ef-end', t('events.endDate'), <input id="ef-end" type="date" className="input" required min={f.startDate} value={f.endDate} onChange={e => set('endDate', e.target.value)} />)}
          {field('ef-time', t('events.startTime'), <input id="ef-time" type="time" className="input" value={f.startTime} onChange={e => set('startTime', e.target.value)} />)}
          {field('ef-fee', t('events.fee'), <input id="ef-fee" className="input" maxLength={80} placeholder={t('events.feePlaceholder')} value={f.feeText} onChange={e => set('feeText', e.target.value)} />)}
          {f.mode !== 'online' && <>
            {field('ef-venue', t('events.venue'), <input id="ef-venue" className="input" maxLength={200} value={f.venue} onChange={e => set('venue', e.target.value)} />, undefined, true)}
            {field('ef-city', t('events.city'), <input id="ef-city" className="input" required maxLength={80} value={f.city} onChange={e => set('city', e.target.value)} />)}
          </>}
          {field('ef-state', t('jobs.state'), <select id="ef-state" className="input" value={f.stateId} onChange={e => set('stateId', e.target.value)}><option value="">{t('events.anyState')}</option>{states.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>)}
          {field('ef-desc', t('events.description'), <textarea id="ef-desc" className="input min-h-[140px]" required minLength={30} maxLength={4000} value={f.description} onChange={e => set('description', e.target.value)} />, t('events.descriptionHint'), true)}
          {field('ef-aud', t('events.audience'), <input id="ef-aud" className="input" maxLength={160} placeholder={t('events.audiencePlaceholder')} value={f.audience} onChange={e => set('audience', e.target.value)} />, undefined, true)}
          {field('ef-url', t('events.registrationUrl'), <input id="ef-url" className="input" inputMode="url" maxLength={300} placeholder="https://" value={f.registrationUrl} onChange={e => set('registrationUrl', e.target.value)} />)}
          {field('ef-mail', t('events.contact'), <input id="ef-mail" type="email" className="input" maxLength={120} value={f.contactEmail} onChange={e => set('contactEmail', e.target.value)} />)}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button className="btn-primary" disabled={busy}><Send size={18} aria-hidden="true" />{free ? t('events.saveSubmit') : t('events.saveContinue')}</button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => save(false)}>{t('events.saveDraft')}</button>
            <button type="button" className="btn-ghost" onClick={() => setF(null)}>{t('common.cancel')}</button>
          </div>
          <p className="hint sm:col-span-2">{free ? t('events.reviewNote') : t('events.payNote', { price: price || '' })}</p>
        </form>
      )}
    </div>
  );
}
