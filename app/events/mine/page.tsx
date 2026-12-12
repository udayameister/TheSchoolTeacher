import Link from 'next/link';
import { getT } from '@/lib/i18n/server';
import { requireRole } from '@/lib/server/http';
import { withDb } from '@/lib/server/db';
import { billingSettings, eventListingFree, quote, todayIst } from '@/lib/server/billing';
import { razorpayConfigured } from '@/lib/server/payments';
import { listMaster } from '@/lib/server/masterData';
import { itemName } from '@/lib/i18n/translate';
import { money } from '@/lib/money';
import { ROLES } from '@/types';
import EventManager from '@/components/events/EventManager';

export const metadata = { title: 'My event listings', robots: { index: false } };

export default async function MyEvents() {
  const user = await requireRole(ROLES, '/events/mine');
  const { t, locale } = await getT();
  const d = await withDb(db => {
    const s = billingSettings(db);
    const free = eventListingFree(s);
    const school = user.schoolId ? db.schools.find(x => x.id === user.schoolId) : undefined;
    return {
      events: db.events.filter(e => e.createdBy === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      states: listMaster(db, 'states').map(x => ({ id: x.id, name: itemName(x, locale) })),
      free, freeUntil: s.events.freeUntil && todayIst() <= s.events.freeUntil ? s.events.freeUntil : null,
      price: free ? null : money(quote(s.events.priceInr, s, school?.stateId || null).amount),
      online: razorpayConfigured(),
    };
  });
  return (
    <div className="container-page max-w-4xl space-y-6 py-6">
      <div>
        <h1 className="text-2xl font-bold">{t('events.mineTitle')}</h1>
        <p className="text-ink-soft">{t('events.mineIntro')}</p>
        <p className="mt-2 rounded-lg border border-line bg-paper p-3 text-sm">{d.free ? (d.freeUntil ? t('events.freeUntil', { d: d.freeUntil }) : t('events.freeNow')) : t('events.priced', { price: d.price || '' })} <Link href="/events">{t('events.seeAll')}</Link></p>
      </div>
      <EventManager events={d.events} states={d.states} free={d.free} price={d.price} online={d.online} />
    </div>
  );
}
