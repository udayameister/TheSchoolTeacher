import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarDays, MapPin, Plus } from 'lucide-react';
import { getT } from '@/lib/i18n/server';
import { withDb } from '@/lib/server/db';
import { liveEvents } from '@/lib/server/billing';
import { listMaster } from '@/lib/server/masterData';
import { itemName } from '@/lib/i18n/translate';
import { EVENT_KINDS } from '@/types';
import { eventWhen } from '@/lib/eventFormat';

export const metadata: Metadata = {
  title: 'Teacher training, workshops and education events',
  description: 'Upcoming teacher-training programmes, workshops, CBSE and board capacity-building sessions, webinars and education fairs in India.',
  alternates: { canonical: '/events' },
};

export default async function EventsPage({ searchParams }: { searchParams: Promise<{ kind?: string; state?: string }> }) {
  const q = await searchParams;
  const { t, locale } = await getT();
  const d = await withDb(db => {
    const states = listMaster(db, 'states');
    const names = new Map(states.map(s => [s.id, itemName(s, locale)]));
    return { states: states.map(s => ({ id: s.id, name: itemName(s, locale) })), events: liveEvents(db).filter(e => (!q.kind || e.kind === q.kind) && (!q.state || e.stateId === q.state || e.mode === 'online')).map(e => ({ ...e, stateName: e.stateId ? names.get(e.stateId) || '' : '' })) };
  });
  return (
    <div className="container-page max-w-5xl space-y-6 py-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-3xl font-bold">{t('events.title')}</h1><p className="text-ink-soft">{t('events.intro')}</p></div>
        <Link href="/events/mine" className="btn-primary"><Plus size={18} aria-hidden="true" />{t('events.listYours')}</Link>
      </header>
      <form method="get" className="card flex flex-wrap items-end gap-3">
        <div><label htmlFor="ev-kind" className="label">{t('events.kind')}</label><select id="ev-kind" name="kind" className="input" defaultValue={q.kind || ''}><option value="">{t('events.allKinds')}</option>{EVENT_KINDS.map(k => <option key={k} value={k}>{t(`events.kind_${k}`)}</option>)}</select></div>
        <div><label htmlFor="ev-state" className="label">{t('jobs.state')}</label><select id="ev-state" name="state" className="input" defaultValue={q.state || ''}><option value="">{t('career.allIndia')}</option>{d.states.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <button className="btn-ghost">{t('career.show')}</button>
      </form>
      {d.events.length ? (
        <ul className="grid gap-4 md:grid-cols-2">
          {d.events.map(e => (
            <li key={e.id} className="card flex flex-col gap-2">
              <p className="text-xs font-bold uppercase tracking-wide text-maroon-700">{t(`events.kind_${e.kind}`)} · {t(`events.mode_${e.mode}`)}</p>
              <h2 className="text-lg font-bold"><Link href={`/events/${e.id}`}>{e.title}</Link></h2>
              <p className="text-sm text-ink-soft">{e.organiser}</p>
              <p className="flex items-center gap-2 text-sm"><CalendarDays size={16} aria-hidden="true" />{eventWhen(e, locale)}</p>
              {e.mode !== 'online' && <p className="flex items-center gap-2 text-sm"><MapPin size={16} aria-hidden="true" />{[e.city, e.stateName].filter(Boolean).join(', ')}</p>}
            </li>
          ))}
        </ul>
      ) : <p className="card text-ink-soft">{t('events.none')}</p>}
    </div>
  );
}
