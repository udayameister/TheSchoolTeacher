import Link from 'next/link';
import { withDb } from '@/lib/server/db';
import { lookupOf } from '@/lib/server/catalog';
import { nameOf } from '@/lib/jobs/display';
import EventReview from '@/components/admin/EventReview';

export const metadata = { title: 'Event listings' };

const TABS = ['under_review', 'awaiting_payment', 'published', 'rejected', 'draft'] as const;

export default async function AdminEvents({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const status = (TABS as readonly string[]).includes(sp.status || '') ? sp.status! : 'under_review';
  const d = await withDb(db => ({
    lookup: lookupOf(db),
    counts: Object.fromEntries(TABS.map(s => [s, db.events.filter(e => e.status === s && !e.demo).length])),
    rows: db.events.filter(e => e.status === status && !e.demo).sort((a, b) => a.startDate.localeCompare(b.startDate)).map(e => ({ e, owner: db.users.find(u => u.id === e.createdBy) })),
  }));
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Event listings</h1>
      <nav className="flex flex-wrap gap-1 text-sm" aria-label="Status">
        {TABS.map(s => <Link key={s} href={`/admin/events?status=${s}`} aria-current={s === status ? 'true' : undefined} className={`rounded-lg px-3 py-1.5 no-underline ${s === status ? 'bg-brand-700 text-white' : 'text-brand-800 hover:bg-brand-50'}`}>{s.replace('_', ' ')} ({d.counts[s]})</Link>)}
      </nav>
      <p className="hint">Check that the organiser is real and the registration link is official before publishing. Paid listings that you reject can be refunded under Payments.</p>
      {!d.rows.length ? <p className="card text-ink-soft">Nothing here.</p> : (
        <ul className="space-y-4">
          {d.rows.map(({ e, owner }) => (
            <li key={e.id} className="card grid gap-4 lg:grid-cols-[1fr_300px]">
              <div className="space-y-1">
                <h2 className="text-lg font-bold">{e.title}</h2>
                <p className="text-sm">{e.kind} · {e.mode} · {e.startDate}{e.endDate !== e.startDate ? ` – ${e.endDate}` : ''}{e.startTime ? ` ${e.startTime}` : ''}</p>
                <p className="text-sm">Organiser: {e.organiser} · {[e.venue, e.city, nameOf(d.lookup, e.stateId)].filter(Boolean).join(', ')}</p>
                <p className="text-sm">By: {owner ? `${owner.name} <${owner.email}>` : '—'} · {e.paidAt ? `paid ${e.paidAt.slice(0, 10)}` : e.feeWaived ? 'free / waived' : 'not paid'}</p>
                {e.registrationUrl && <p className="text-sm">Link: <a href={e.registrationUrl} target="_blank" rel="noopener noreferrer nofollow">{e.registrationUrl}</a></p>}
                <p className="whitespace-pre-line text-sm text-ink-soft">{e.description}</p>
                {e.reviewNote && <p className="text-sm text-danger-700">Note: {e.reviewNote}</p>}
              </div>
              <EventReview id={e.id} status={e.status} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
