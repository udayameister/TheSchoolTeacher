import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CalendarDays, ExternalLink, Mail, MapPin, Ticket, Users } from 'lucide-react';
import { getT } from '@/lib/i18n/server';
import { withDb } from '@/lib/server/db';
import { liveEvents } from '@/lib/server/billing';
import { lookupOf } from '@/lib/server/catalog';
import { nameOf } from '@/lib/jobs/display';
import { eventWhen } from '@/lib/eventFormat';
import { SITE_URL } from '@/lib/site';

async function load(id: string) {
  return withDb(db => {
    const e = liveEvents(db).find(x => x.id === id);
    return e ? { e, stateName: e.stateId ? lookupOf(db).get(e.stateId)?.name || '' : '', lookup: lookupOf(db) } : null;
  });
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const d = await load((await params).id);
  if (!d) return { title: 'Event not found', robots: { index: false } };
  return { title: d.e.title, description: d.e.description.slice(0, 160), alternates: { canonical: `/events/${d.e.id}` } };
}

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const d = await load((await params).id);
  if (!d) notFound();
  const { t, locale } = await getT();
  const { e } = d;
  const ld = {
    '@context': 'https://schema.org', '@type': 'Event', name: e.title, description: e.description.slice(0, 500),
    startDate: e.startTime ? `${e.startDate}T${e.startTime}:00+05:30` : e.startDate, endDate: e.endDate,
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: `https://schema.org/${e.mode === 'online' ? 'OnlineEventAttendanceMode' : e.mode === 'hybrid' ? 'MixedEventAttendanceMode' : 'OfflineEventAttendanceMode'}`,
    location: e.mode === 'online' ? { '@type': 'VirtualLocation', url: e.registrationUrl || `${SITE_URL}/events/${e.id}` } : { '@type': 'Place', name: e.venue || e.city, address: { '@type': 'PostalAddress', addressLocality: e.city, addressRegion: d.stateName, addressCountry: 'IN' } },
    organizer: { '@type': 'Organization', name: e.organiser },
    ...(e.registrationUrl ? { url: e.registrationUrl } : {}),
  };
  const fact = (Icon: typeof CalendarDays, label: string, value: React.ReactNode) => <div className="flex gap-3"><Icon size={20} className="mt-0.5 shrink-0 text-maroon-700" aria-hidden="true" /><div><dt className="text-sm text-ink-muted">{label}</dt><dd className="font-semibold">{value}</dd></div></div>;
  return (
    <div className="container-page max-w-4xl space-y-6 py-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
      <p className="text-sm"><Link href="/events">← {t('events.title')}</Link></p>
      <header>
        <p className="text-sm font-bold uppercase tracking-wide text-maroon-700">{t(`events.kind_${e.kind}`)} · {t(`events.mode_${e.mode}`)}</p>
        <h1 className="mt-1 text-3xl font-bold">{e.title}</h1>
        <p className="text-lg text-ink-soft">{e.organiser}</p>
      </header>
      <dl className="card grid gap-4 sm:grid-cols-2">
        {fact(CalendarDays, t('events.when'), eventWhen(e, locale))}
        {fact(MapPin, t('events.where'), e.mode === 'online' ? t('events.mode_online') : [e.venue, e.city, nameOf(d.lookup, e.stateId, locale)].filter(Boolean).join(', '))}
        {e.feeText && fact(Ticket, t('events.fee'), e.feeText)}
        {e.audience && fact(Users, t('events.audience'), e.audience)}
        {e.contactEmail && fact(Mail, t('events.contact'), <a href={`mailto:${e.contactEmail}`}>{e.contactEmail}</a>)}
      </dl>
      <section className="card"><h2 className="text-lg font-bold">{t('events.about')}</h2><p className="mt-2 whitespace-pre-line leading-relaxed">{e.description}</p></section>
      {e.registrationUrl && <a href={e.registrationUrl} target="_blank" rel="noopener noreferrer nofollow" className="btn-primary">{t('events.register')}<ExternalLink size={18} aria-hidden="true" /></a>}
      <p className="hint">{t('events.disclaimer')}</p>
    </div>
  );
}
