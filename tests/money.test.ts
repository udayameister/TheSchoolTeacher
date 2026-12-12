import { createHmac } from 'crypto';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { describe, eq, it, ok } from './harness';
import { withDb } from '@/lib/server/db';
import { registerUser } from '@/lib/server/auth';
import { addDays, billingSettings, categoryOf, eventListingFree, financialYear, nextInvoiceNumber, quote, schoolAccess, todayIst } from '@/lib/server/billing';
import { cleanBillingSettings } from '@/lib/server/billingAdmin';
import { checkoutSignatureValid, completePayment, createOrder, prepareOrder, reconcilePayments, recordOfflinePayment, refundPayment, sendRenewalReminders, webhookSignatureValid } from '@/lib/server/payments';
import { reviewEvent, saveEvent, submitEvent } from '@/lib/server/events';
import { setJobStatus } from '@/lib/server/jobPosting';
import { searchTalent } from '@/lib/server/talent';
import { job as jobFx, plusDays, school as schoolFx } from './fixtures';
import type { UserAccount } from '@/types';

/*
 * Phase 5: categories, GST, access gating, Razorpay orders (against a local mock of the Razorpay API),
 * refunds, reconciliation, offline payments, renewal reminders and event listings.
 */

const consents = [{ purpose: 'terms' as const, version: 'v1' }, { purpose: 'privacy' as const, version: 'v1' }];
async function user(email: string, role: 'candidate' | 'school_admin'): Promise<UserAccount> {
  const r = await registerUser({ name: email.split('@')[0], email, password: 'Blue-sky teaching 9', role, consents });
  if (!r.ok) throw new Error(r.error);
  return r.user;
}
const cat = (code: string) => `schoolCategories:${code}`;

// ---- mock Razorpay
let server: Server;
let orderN = 0, refundN = 0;
const orderPayments = new Map<string, { id: string; status: string; method?: string; vpa?: string; error_description?: string }[]>();
const requests: string[] = [];
async function startMock() {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      requests.push(`${req.method} ${req.url}`);
      const send = (code: number, d: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
      const b = body ? JSON.parse(body) : {};
      const u = req.url || '';
      if (req.method === 'POST' && u === '/orders') return send(200, { id: `order_m${++orderN}`, amount: b.amount, currency: 'INR' });
      let m = u.match(/^\/orders\/([^/]+)\/payments/);
      if (m) return send(200, { items: orderPayments.get(m[1]) || [] });
      m = u.match(/^\/payments\/([^/?]+)\/refund/);
      if (m && req.method === 'POST') return send(200, { id: `rfnd_m${++refundN}`, amount: b.amount, status: 'processed' });
      m = u.match(/^\/payments\/([^/?]+)/);
      if (m) return send(200, { id: m[1], status: 'captured', method: 'upi', vpa: 'school@okaxis' });
      send(404, { error: { description: 'not found' } });
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  process.env.RAZORPAY_API_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.RAZORPAY_KEY_ID = 'rzp_test_mock';
  process.env.RAZORPAY_KEY_SECRET = 'mock-secret';
  process.env.RAZORPAY_WEBHOOK_SECRET = 'hook-secret';
}

let admin: UserAccount, owner: UserAccount, teacher: UserAccount;
let schoolId = '';
const today = todayIst();

describe('money: categories and GST', () => {
  it('sets up a priced category, a seller GSTIN and a verified private school', async () => {
    await startMock();
    owner = await user('owner@pay.example', 'school_admin');
    teacher = await user('teacher@pay.example', 'candidate');
    admin = await user('admin@pay.example', 'candidate');
    await withDb(db => {
      const a = db.users.find(u => u.id === admin.id)!; a.role = 'platform_admin';
      const s = schoolFx({ createdBy: owner.id });
      schoolId = s.id;
      db.schools.push(s);
      db.users.find(u => u.id === owner.id)!.schoolId = s.id;
      for (const c of db.master.schoolCategories || []) { c.verify = false; c.meta.annualPrice = c.code === 'GOVT_AIDED' ? 0 : c.code === 'PRIVATE_UPTO_XII' ? 12000 : 6000; }
      const r = cleanBillingSettings(db, { seller: { legalName: 'UKQAAI Technologies', gstin: '37ABCDE1234F1Z5', stateId: 'states:AP', address: 'Madanapalle' }, gstPercent: 18 });
      ok(r.settings, r.error);
      db.billing = r.settings!;
    });
  });
  it('derives the category from management type and classes, with an admin override', async () => {
    await withDb(db => {
      const s = db.schools.find(x => x.id === schoolId)!;
      eq(categoryOf(db, s)?.code, 'PRIVATE_UPTO_XII');
      eq(categoryOf(db, { ...s, managementTypeId: 'managementTypes:GOVT_AIDED' })?.code, 'GOVT_AIDED');
      eq(categoryOf(db, { ...s, planCategoryId: cat('PRIVATE_UPTO_VIII') })?.code, 'PRIVATE_UPTO_VIII');
    });
  });
  it('splits GST into CGST+SGST in the seller state and IGST elsewhere; none without a GSTIN', async () => {
    await withDb(db => {
      const s = billingSettings(db);
      const intra = quote(12000, s, 'states:AP');
      eq([intra.cgst, intra.sgst, intra.igst, intra.amount], [1080, 1080, 0, 14160]);
      const inter = quote(12000, s, 'states:TN');
      eq([inter.cgst, inter.igst, inter.amount], [0, 2160, 14160]);
      eq(quote(12000, { ...s, seller: { ...s.seller, gstin: '' } }, 'states:AP').amount, 12000);
      eq(quote(500, s, 'states:AP', false).amount, 500);
    });
  });
  it('validates billing settings', async () => {
    await withDb(db => {
      ok(cleanBillingSettings(db, { seller: { gstin: 'NOTAGSTIN' } }).error, 'bad GSTIN accepted');
      ok(cleanBillingSettings(db, { durationMonths: 0 }).error, 'zero months accepted');
      ok(cleanBillingSettings(db, { donations: { enabled: true, minInr: 500, maxInr: 100 } }).error, 'min > max accepted');
    });
  });
  it('numbers invoices per financial year, with a separate receipt series', async () => {
    eq(financialYear('2026-03-31'), '2025-26');
    eq(financialYear('2026-04-01'), '2026-27');
    await withDb(db => {
      ok(nextInvoiceNumber(db, 'school_subscription', '2026-12-01') === 'TST/2026-27/0001');
      ok(nextInvoiceNumber(db, 'donation', '2026-12-01') === 'TST-R/2026-27/0001');
    });
  });
});

describe('money: access gating', () => {
  it('lets every school post while subscriptions are not enforced', async () => {
    await withDb(db => { const a = schoolAccess(db, db.schools.find(x => x.id === schoolId)!); eq([a.allowed, a.reason], [true, 'not_enforced']); });
  });
  it('blocks publishing and talent search once enforced, and the launch offer opens it again', async () => {
    await withDb(db => { db.billing = { ...billingSettings(db), enforce: true }; });
    const r = await withDb(db => { const j = jobFx({ schoolId, status: 'draft' }); db.jobs.push(j); return setJobStatus(db, db.users.find(u => u.id === owner.id)!, j.id, 'published'); });
    eq(r.error, 'post.errSubscription');
    eq(await withDb(db => searchTalent(db, db.users.find(u => u.id === owner.id)!, {} as never)), null);
    await withDb(db => {
      db.billing = { ...billingSettings(db), launchOffer: { enabled: true, freeUntil: plusDays(30), categoryIds: [] } };
      const a = schoolAccess(db, db.schools.find(x => x.id === schoolId)!);
      eq([a.allowed, a.reason], [true, 'offer']);
      db.billing = { ...billingSettings(db), launchOffer: { enabled: true, freeUntil: plusDays(30), categoryIds: [cat('GOVT_AIDED')] } };
      eq(schoolAccess(db, db.schools.find(x => x.id === schoolId)!).allowed, false);
      db.billing = { ...billingSettings(db), launchOffer: { enabled: false, freeUntil: null, categoryIds: [] } };
    });
  });
  it('treats a confirmed free category as free', async () => {
    await withDb(db => {
      const s = { ...db.schools.find(x => x.id === schoolId)!, managementTypeId: 'managementTypes:GOVT_AIDED' };
      eq(schoolAccess(db, s).reason, 'free_category');
      eq(schoolAccess(db, { ...s, verification: 'pending' }).reason, 'not_verified');
    });
  });
});

describe('money: Razorpay orders', () => {
  let orderId = '', paymentId = '';
  it('only the school admin of a verified school can buy, at the server price', async () => {
    const no = await createOrder(teacher.id, { product: 'school_subscription' });
    ok(!no.ok);
    const r = await createOrder(owner.id, { product: 'school_subscription', amount: 1 });
    ok(r.ok, !r.ok ? r.error : '');
    eq(r.order.amount, 1416000);
    orderId = r.order.id; paymentId = r.payment.id;
  });
  it('checks the checkout and webhook signatures', () => {
    const sig = createHmac('sha256', 'mock-secret').update(`${orderId}|pay_m1`).digest('hex');
    ok(checkoutSignatureValid(orderId, 'pay_m1', sig));
    ok(!checkoutSignatureValid(orderId, 'pay_m2', sig));
    const body = '{"event":"payment.captured"}';
    ok(webhookSignatureValid(body, createHmac('sha256', 'hook-secret').update(body).digest('hex')));
    ok(!webhookSignatureValid(body, 'x'));
  });
  it('completes once, issues an invoice and activates a year', async () => {
    const r = await completePayment(orderId, 'pay_m1');
    ok(r.ok && r.payment);
    eq(r.payment!.invoiceNumber, `TST/${financialYear(today)}/0001`);
    eq(r.payment!.methodDetail?.includes('UPI'), true);
    const again = await completePayment(orderId, 'pay_m1');
    ok(again.already);
    await withDb(db => {
      const s = db.schools.find(x => x.id === schoolId)!;
      ok(s.subscription && s.subscription.activeUntil > plusDays(360));
      eq(schoolAccess(db, s).reason, 'paid');
      eq(db.payments.filter(p => p.status === 'paid').length, 1);
    });
  });
  it('refuses early renewal more than 60 days before the end', async () => {
    const r = await createOrder(owner.id, { product: 'school_subscription' });
    ok(!r.ok);
  });
  it('a full refund with "end access" ends the subscription without a grace period', async () => {
    const bad = await refundPayment(admin.id, { paymentId, amount: 99999 });
    ok(!bad.ok);
    const r = await refundPayment(admin.id, { paymentId, endAccess: true, note: 'Asked within 7 days' });
    ok(r.ok, r.error);
    eq(r.payment!.refundedAmount, 14160);
    await withDb(db => {
      const s = db.schools.find(x => x.id === schoolId)!;
      ok(s.subscription?.ended);
      eq(schoolAccess(db, s).allowed, false);
    });
    ok(requests.some(x => x.startsWith('POST /payments/pay_m1/refund')));
  });
  it('reconciles a paid order whose browser never came back, and fails abandoned ones', async () => {
    const r = await createOrder(owner.id, { product: 'school_subscription' });
    ok(r.ok, !r.ok ? r.error : '');
    const stale = await createOrder(owner.id, { product: 'school_subscription' });
    ok(stale.ok);
    orderPayments.set(r.order.id, [{ id: 'pay_m9', status: 'captured', method: 'upi', vpa: 'x@okaxis' }]);
    orderPayments.set(stale.order.id, [{ id: 'pay_m10', status: 'failed', error_description: 'Bank declined' }]);
    await withDb(db => { for (const p of db.payments) if (p.status === 'created') p.createdAt = new Date(Date.now() - 20 * 60_000).toISOString(); });
    const out = await reconcilePayments();
    eq([out.paid, out.failed], [1, 1]);
    await withDb(db => {
      eq(db.payments.find(p => p.razorpayOrderId === r.order.id)?.status, 'paid');
      eq(db.payments.find(p => p.razorpayOrderId === stale.order.id)?.failureReason, 'Bank declined');
      ok(!db.schools.find(x => x.id === schoolId)!.subscription?.ended);
    });
  });
  it('takes contributions only when open and within the limits, without GST', async () => {
    ok(!(await createOrder(teacher.id, { product: 'donation', amount: 500 })).ok);
    await withDb(db => { db.billing = { ...billingSettings(db), donations: { enabled: true, minInr: 100, maxInr: 1000 } }; });
    ok(!(await createOrder(teacher.id, { product: 'donation', amount: 5000 })).ok);
    ok(!(await createOrder(teacher.id, { product: 'donation', amount: 10.5 })).ok);
    const r = await createOrder(teacher.id, { product: 'donation', amount: 501 });
    ok(r.ok);
    eq([r.payment.amount, r.payment.igst + r.payment.cgst], [501, 0]);
    const done = await completePayment(r.order.id, 'pay_m20');
    eq(done.payment!.invoiceNumber, `TST-R/${financialYear(today)}/0001`);
  });
});

describe('money: offline payments and reminders', () => {
  it('records an offline payment and splits GST out of the total', async () => {
    ok(!(await recordOfflinePayment(admin.id, { email: 'nobody@x.example', product: 'donation', amount: 100 })).ok);
    const r = await recordOfflinePayment(admin.id, { email: owner.email, product: 'school_subscription', amount: 14160, method: 'bank_transfer', reference: 'UTR123', schoolId, months: 6 });
    ok(r.ok, r.error);
    eq([r.payment!.base, r.payment!.cgst, r.payment!.sgst, r.payment!.amount], [12000, 1080, 1080, 14160]);
    eq(r.payment!.source, 'offline');
    ok(r.payment!.methodDetail?.includes('UTR123'));
  });
  it('sends each renewal reminder once', async () => {
    await withDb(db => { const s = db.schools.find(x => x.id === schoolId)!; s.subscription = { ...s.subscription!, activeUntil: addDays(today, 7), ended: false }; });
    eq(await sendRenewalReminders(), 1);
    eq(await sendRenewalReminders(), 0);
  });
});

describe('money: event listings', () => {
  const fields = { kind: 'workshop', mode: 'in_person', title: 'NEP 2020 classroom workshop', organiser: 'District Resource Centre', description: 'A one-day hands-on workshop on competency-based assessment for teachers.', city: 'Madanapalle', stateId: 'states:AP', startDate: plusDays(20), endDate: plusDays(20), registrationUrl: 'https://example.org/register' };
  it('validates listings', async () => {
    await withDb(db => {
      const me = db.users.find(u => u.id === owner.id)!;
      eq(saveEvent(db, me, { ...fields, title: 'NEP' }).error, 'events.errTitle');
      eq(saveEvent(db, me, { ...fields, endDate: plusDays(19), startDate: plusDays(20) }).error, 'events.errDates');
      eq(saveEvent(db, me, { ...fields, registrationUrl: 'javascript:alert(1)' }).error, 'events.errUrl');
      eq(saveEvent(db, me, { ...fields, mode: 'in_person', city: '' }).error, 'events.errCity');
    });
  });
  it('goes straight to review while listing is free', async () => {
    await withDb(db => {
      ok(eventListingFree(billingSettings(db)));
      const me = db.users.find(u => u.id === owner.id)!;
      const ev = saveEvent(db, me, fields).event!;
      eq(submitEvent(db, me, ev.id).event?.status, 'under_review');
      eq(reviewEvent(db, db.users.find(u => u.id === admin.id)!, { id: ev.id, action: 'reject' }).error !== undefined, true);
      eq(reviewEvent(db, db.users.find(u => u.id === admin.id)!, { id: ev.id, action: 'publish' }).event?.status, 'published');
    });
  });
  it('waits for payment when priced, and payment sends it for review', async () => {
    const evId = await withDb(db => {
      db.billing = { ...billingSettings(db), events: { priceInr: 1500, freeUntil: null } };
      const me = db.users.find(u => u.id === owner.id)!;
      const ev = saveEvent(db, me, { ...fields, title: 'Science lab safety training' }).event!;
      const r = submitEvent(db, me, ev.id);
      ok(r.needsPayment);
      eq(r.event?.status, 'awaiting_payment');
      const prep = prepareOrder(db, db.users.find(u => u.id === teacher.id)!, { product: 'event_listing', eventId: ev.id });
      ok('error' in prep, 'someone else could pay');
      return ev.id;
    });
    const o = await createOrder(owner.id, { product: 'event_listing', eventId: evId });
    ok(o.ok, !o.ok ? o.error : '');
    eq(o.payment.amount, 1770);
    await completePayment(o.order.id, 'pay_m30');
    await withDb(db => {
      const ev = db.events.find(e => e.id === evId)!;
      eq(ev.status, 'under_review');
      ok(ev.paidAt);
    });
    server.close();
  });
});
