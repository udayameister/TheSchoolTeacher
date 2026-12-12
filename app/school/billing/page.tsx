import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getT } from '@/lib/i18n/server';
import { requireRole } from '@/lib/server/http';
import { withDb } from '@/lib/server/db';
import { currentSchool } from '@/lib/server/schools';
import { billingSettings, effectiveGst, quote, schoolAccess, todayIst, daysBetween } from '@/lib/server/billing';
import { razorpayConfigured } from '@/lib/server/payments';
import { itemName } from '@/lib/i18n/translate';
import { money as inr } from '@/lib/money';
import PayButton from '@/components/PayButton';
import BillingDetailsForm from '@/components/school/BillingDetailsForm';

export const metadata = { title: 'Subscription and billing' };

export default async function SchoolBilling() {
  const user = await requireRole(['school_admin'], '/school/billing');
  const { t, locale } = await getT();
  const d = await withDb(db => {
    const school = currentSchool(db, user);
    if (!school) return null;
    const s = billingSettings(db);
    const access = schoolAccess(db, school);
    const today = todayIst();
    return {
      school, s, access, today,
      q: access.price > 0 ? quote(access.price, s, school.stateId) : null,
      gst: effectiveGst(s),
      payments: db.payments.filter(p => p.schoolId === school.id && p.status === 'paid').map(p => ({ id: p.id, invoice: p.invoiceNumber, paidAt: (p.paidAt || '').slice(0, 10), amount: p.amount, product: p.product, until: p.activeUntil, refunded: p.refundedAmount || 0 })),
      online: razorpayConfigured(),
      daysLeft: school.subscription?.activeUntil && !school.subscription.ended ? daysBetween(today, school.subscription.activeUntil) : null,
    };
  });
  if (!d) redirect('/school/register');
  const { school, access, q } = d;
  const status = {
    paid: t('billing.st_paid', { d: access.until || '' }), grace: t('billing.st_grace', { d: access.until || '' }), offer: t('billing.st_offer', { d: access.offerUntil || '' }),
    not_enforced: t('billing.st_notEnforced'), free_category: t('billing.st_free'), not_verified: t('billing.st_notVerified'), none: t('billing.st_none'), expired: t('billing.st_expired', { d: access.until || '' }),
  }[access.reason];
  const canPay = school.verification === 'verified' && !!q && (d.daysLeft === null || d.daysLeft <= 60);
  return (
    <div className="container-page max-w-4xl space-y-6 py-6">
      <div>
        <h1 className="text-2xl font-bold">{t('billing.title')}</h1>
        <p className="text-ink-soft">{t('billing.intro')}</p>
      </div>

      <section className="card space-y-3" aria-labelledby="b-status">
        <h2 id="b-status" className="text-lg font-bold">{t('billing.status')}</h2>
        <p className={`rounded-lg p-3 font-semibold ${access.allowed ? 'bg-success-50 text-success-700' : 'bg-marigold-50 text-marigold-800'}`}>{status}</p>
        <dl className="grid gap-2 sm:grid-cols-2">
          <div><dt className="text-sm text-ink-muted">{t('billing.category')}</dt><dd className="font-semibold">{access.category ? itemName(access.category, locale) : '—'}</dd></div>
          <div><dt className="text-sm text-ink-muted">{t('billing.price', { n: d.s.durationMonths })}</dt>
            <dd className="font-semibold">{q ? <>{inr(q.base)}{d.gst > 0 && <span className="font-normal text-ink-soft"> + {t('billing.gst', { n: d.gst })} = {inr(q.amount)}</span>}</> : t('billing.priceNotSet')}</dd></div>
          {access.offerUntil && <div className="sm:col-span-2"><dt className="text-sm text-ink-muted">{t('billing.launchOffer')}</dt><dd className="font-semibold text-success-700">{t('billing.offerText', { d: access.offerUntil })}</dd></div>}
        </dl>
        <p className="hint">{t('billing.categoryHint')}</p>
        {canPay && (d.online
          ? <PayButton product="school_subscription" label={school.subscription?.activeUntil ? t('billing.renew', { amount: inr(q!.amount) }) : t('billing.subscribe', { amount: inr(q!.amount) })} />
          : <p className="rounded-lg border border-line p-3 text-sm">{t('billing.offlineOnly')} <Link href="/contact">{t('footer.contact')}</Link></p>)}
        {school.verification !== 'verified' && <p className="hint">{t('billing.afterVerification')}</p>}
        {d.daysLeft !== null && d.daysLeft > 60 && <p className="hint">{t('billing.renewLater')}</p>}
      </section>

      <section className="card space-y-3" aria-labelledby="b-details">
        <h2 id="b-details" className="text-lg font-bold">{t('billing.details')}</h2>
        <p className="hint">{t('billing.detailsHint')}</p>
        <BillingDetailsForm initial={{ legalName: school.billing?.legalName || school.name, gstin: school.billing?.gstin || '', address: school.billing?.address || [school.address, school.city].filter(Boolean).join(', '), pincode: school.billing?.pincode || school.pincode || '' }} />
      </section>

      <section className="card space-y-3" aria-labelledby="b-inv">
        <h2 id="b-inv" className="text-lg font-bold">{t('billing.invoices')}</h2>
        {d.payments.length ? (
          <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
            <thead><tr className="border-b border-line text-left"><th className="py-2 pr-3">{t('billing.invoiceNo')}</th><th className="py-2 pr-3">{t('billing.paidOn')}</th><th className="py-2 pr-3 text-right">{t('billing.amount')}</th><th className="py-2">{t('billing.validUntil')}</th></tr></thead>
            <tbody>{d.payments.map(p => <tr key={p.id} className="border-b border-line"><td className="py-2 pr-3"><Link href={`/invoice/${p.id}`}>{p.invoice}</Link></td><td className="py-2 pr-3">{p.paidAt}</td><td className="py-2 pr-3 text-right">{inr(p.amount)}{p.refunded > 0 && <span className="block text-xs text-danger-700">{t('billing.refunded', { amount: inr(p.refunded) })}</span>}</td><td className="py-2">{p.until || '—'}</td></tr>)}</tbody>
          </table></div>
        ) : <p className="text-ink-soft">{t('billing.noInvoices')}</p>}
        <p className="hint"><Link href="/refund-policy">{t('footer.refund')}</Link></p>
      </section>
    </div>
  );
}
