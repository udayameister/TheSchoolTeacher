import { createHmac, timingSafeEqual } from 'crypto';
import type { Payment, PaymentEvent, PaymentProduct, PaymentRefund, UserAccount } from '@/types';
import { audit, newId, withDb, type Store } from './db';
import { appUrl, emailLayout, sendMail } from './mailer';
import { activate, addDays, billingSettings, categoryOf, categoryPrice, daysBetween, effectiveGst, eventListingFree, nextInvoiceNumber, productLabel, quote, revoke, todayIst } from './billing';
import { lookupOf } from './catalog';

/*
 * Razorpay payments (adapted from AcadeXMatch lib/server/payments.ts). Keys come from the environment
 * (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET; RAZORPAY_WEBHOOK_SECRET for the webhook). Orders are created and
 * payments verified on the server: the browser only opens Razorpay's checkout and never sends an amount
 * that is trusted. A verified payment activates what it bought and gets an invoice number.
 */

const API = () => (process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1').replace(/\/$/, '');

export function razorpayConfigured(): boolean {
  return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}
export function razorpayPublic() {
  const key = process.env.RAZORPAY_KEY_ID || '';
  return { configured: razorpayConfigured(), keyId: razorpayConfigured() ? key : null, testMode: key.startsWith('rzp_test_'), webhook: !!process.env.RAZORPAY_WEBHOOK_SECRET };
}

const evt = (type: PaymentEvent['type'], note?: string): PaymentEvent => ({ at: new Date().toISOString(), type, ...(note ? { note } : {}) });

async function rzp<T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ ok: boolean; status: number; data: T & { error?: { description?: string } } }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetch(`${API()}${path}`, {
      method: init.method || 'GET', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64')}` },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  } finally { clearTimeout(timer); }
}

// ------------------------------------------------------------------ orders

export interface OrderInput { product: PaymentProduct; eventId?: string; amount?: number; schoolId?: string }
type Prep = { error: string; status?: number } | { payment: Payment };

/** Works out what is being bought and its price, from the store only. */
export function prepareOrder(db: Store, me: UserAccount, input: OrderInput, today = todayIst()): Prep {
  const s = billingSettings(db);
  const lookup = lookupOf(db);
  const base = { id: newId('pay'), userId: me.id, userName: me.name, userEmail: me.email, currency: 'INR' as const, status: 'created' as const, source: 'razorpay' as const, createdAt: new Date().toISOString(), refunds: [], refundedAmount: 0 };
  if (input.product === 'donation') {
    if (!s.donations.enabled) return { error: 'Contributions are not open right now.' };
    const amount = Number(input.amount);
    if (!Number.isInteger(amount) || amount < s.donations.minInr || amount > s.donations.maxInr) return { error: `Choose a whole amount between ₹${s.donations.minInr.toLocaleString('en-IN')} and ₹${s.donations.maxInr.toLocaleString('en-IN')}.` };
    return { payment: { ...base, product: 'donation', ...quote(amount, s, null, false), buyer: { name: me.name } } };
  }
  if (input.product === 'event_listing') {
    const ev = db.events.find(e => e.id === input.eventId);
    if (!ev || ev.createdBy !== me.id) return { error: 'Listing not found.', status: 404 };
    if (ev.paidAt || ev.feeWaived) return { error: 'This listing is already paid for.' };
    if (ev.status !== 'awaiting_payment') return { error: 'Submit the listing first.' };
    if (ev.endDate < today) return { error: 'This event has already ended.' };
    if (eventListingFree(s, today)) return { error: 'Listing is free right now: submit it for review instead.' };
    const school = ev.schoolId ? db.schools.find(x => x.id === ev.schoolId) : undefined;
    const stateId = school?.stateId || ev.stateId || null;
    return { payment: { ...base, product: 'event_listing', eventId: ev.id, eventTitle: ev.title, schoolId: school?.id || null, schoolName: school?.name || null, ...quote(s.events.priceInr, s, stateId), buyer: buyerOf(school, me, stateId, lookup) } };
  }
  // School subscription: the school's own admin (or the group owner) pays for one school.
  const schoolId = input.schoolId || me.schoolId;
  const school = db.schools.find(x => x.id === schoolId);
  if (!school || me.role !== 'school_admin' || !(me.schoolId === school.id || (!!school.groupId && me.groupId === school.groupId))) return { error: 'Only the school administrator can pay for the subscription.', status: 403 };
  if (school.verification !== 'verified') return { error: 'The subscription can be bought after your school is verified.' };
  const cat = categoryOf(db, school);
  const price = categoryPrice(cat);
  if (!cat || !(price > 0)) return { error: 'The price for your school category has not been set yet. Please contact us.' };
  const left = school.subscription?.activeUntil && !school.subscription.ended ? daysBetween(today, school.subscription.activeUntil) : -1;
  if (left > 60) return { error: `Your subscription runs until ${school.subscription!.activeUntil}. You can renew in the last 60 days.` };
  return { payment: { ...base, product: 'school_subscription', schoolId: school.id, schoolName: school.name, categoryId: cat.id, categoryName: cat.name, months: s.durationMonths, ...quote(price, s, school.stateId), buyer: buyerOf(school, me, school.stateId, lookup) } };
}

function buyerOf(school: Store['schools'][number] | undefined, me: UserAccount, stateId: string | null, lookup: ReturnType<typeof lookupOf>): Payment['buyer'] {
  const b = school?.billing;
  return {
    name: b?.legalName || school?.name || me.name, gstin: b?.gstin || null,
    address: b?.address || (school ? [school.address, school.city, school.pincode].filter(Boolean).join(', ') : null) || null,
    stateId, stateName: stateId ? lookup.get(stateId)?.name || null : null,
  };
}

/** Creates a Razorpay order for the signed-in user. */
export async function createOrder(userId: string, input: OrderInput): Promise<{ ok: true; order: { id: string; amount: number; currency: string }; payment: Payment; keyId: string } | { ok: false; error: string; status: number }> {
  if (!razorpayConfigured()) return { ok: false, error: 'Online payment is not set up yet. Please contact us to pay by bank transfer.', status: 400 };
  const prep = await withDb(db => {
    const me = db.users.find(u => u.id === userId && u.status === 'active');
    return me ? prepareOrder(db, me, input) : { error: 'Please sign in.', status: 401 };
  });
  if ('error' in prep) return { ok: false, error: prep.error, status: prep.status || 400 };
  const p = prep.payment;
  const r = await rzp<{ id: string; amount: number; currency: string }>('/orders', {
    method: 'POST',
    body: { amount: Math.round(p.amount * 100), currency: 'INR', receipt: p.id.slice(0, 40), notes: { userId, product: p.product, schoolId: p.schoolId || '', eventId: p.eventId || '' } },
  }).catch(() => null);
  if (!r) return { ok: false, error: 'Could not reach Razorpay. Please try again.', status: 502 };
  if (!r.ok || !r.data.id) return { ok: false, error: r.data?.error?.description || 'Razorpay could not create the order.', status: 502 };
  p.razorpayOrderId = r.data.id;
  p.testMode = (process.env.RAZORPAY_KEY_ID || '').startsWith('rzp_test_');
  p.events = [evt('created', `Order ${r.data.id}`)];
  await withDb(db => { db.payments.unshift(p); });
  return { ok: true, order: { id: r.data.id, amount: r.data.amount, currency: r.data.currency || 'INR' }, payment: p, keyId: process.env.RAZORPAY_KEY_ID! };
}

// ------------------------------------------------------------------ signatures

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8'), y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}
/** The signature Razorpay returns to the browser after a successful payment. */
export function checkoutSignatureValid(orderId: string, paymentId: string, signature: string): boolean {
  if (!process.env.RAZORPAY_KEY_SECRET) return false;
  return safeEqualHex(createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex'), signature || '');
}
export function webhookSignatureValid(rawBody: string, signature: string): boolean {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) return false;
  return safeEqualHex(createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest('hex'), signature || '');
}

// ------------------------------------------------------------------ completing

interface RzpPayment { id: string; order_id?: string; status?: string; method?: string; bank?: string; wallet?: string; vpa?: string; fee?: number; tax?: number; error_description?: string; card?: { network?: string; last4?: string; type?: string } }

function methodFields(d: RzpPayment): Partial<Payment> {
  const m = d.method || '';
  const detail = m === 'card' && d.card ? `${d.card.network || 'Card'} ${d.card.type || ''} card${d.card.last4 ? ` ····${d.card.last4}` : ''}`.replace(/\s+/g, ' ')
    : m === 'netbanking' ? `${d.bank || ''} net banking`.trim() : m === 'wallet' ? `${d.wallet || ''} wallet`.trim() : m === 'upi' ? 'UPI' : m === 'emi' ? 'EMI' : m;
  return { ...(m ? { method: m, methodDetail: detail } : {}), ...(typeof d.fee === 'number' ? { gatewayFee: d.fee / 100 } : {}), ...(typeof d.tax === 'number' ? { gatewayTax: d.tax / 100 } : {}) };
}

async function paymentDetails(paymentId: string): Promise<Partial<Payment>> {
  if (!razorpayConfigured()) return {};
  try { const r = await rzp<RzpPayment>(`/payments/${encodeURIComponent(paymentId)}?expand[]=card`); return r.ok ? methodFields(r.data) : {}; } catch { return {}; }
}

/** Marks the order paid and activates it. Safe to call twice (checkout callback and webhook): only the first activates. */
export async function completePayment(orderId: string, paymentId: string, known?: RzpPayment): Promise<{ ok: boolean; payment?: Payment; error?: string; already?: boolean }> {
  const details = known ? methodFields(known) : await paymentDetails(paymentId);
  const res = await withDb(db => {
    const p = db.payments.find(x => x.razorpayOrderId === orderId);
    if (!p) return { ok: false, error: 'Unknown order.' };
    if (p.status === 'paid') { if (!p.method && details.method) Object.assign(p, details); return { ok: true, payment: { ...p }, already: true }; }
    Object.assign(p, details);
    p.status = 'paid'; p.razorpayPaymentId = paymentId; p.paidAt = new Date().toISOString(); p.failureReason = null;
    p.invoiceNumber = nextInvoiceNumber(db, p.product);
    activate(db, p);
    p.events = [...(p.events || []), evt('paid', `${details.methodDetail || 'Online'} · ${paymentId}`)];
    audit(db, { actorId: p.userId, action: 'payment.paid', target: p.id, detail: `₹${p.amount} for ${productLabel(p)}${p.activeUntil ? `, until ${p.activeUntil}` : ''}` });
    return { ok: true, payment: { ...p } };
  });
  if (res.ok && res.payment && !res.already) sendReceipt(res.payment).catch(() => undefined);
  return res;
}

export async function markFailed(orderId: string, reason?: string): Promise<void> {
  await withDb(db => {
    const p = db.payments.find(x => x.razorpayOrderId === orderId && x.status === 'created');
    if (!p) return;
    p.status = 'failed'; p.failureReason = reason?.slice(0, 300) || p.failureReason || null;
    p.events = [...(p.events || []), evt('failed', reason?.slice(0, 300))];
  });
}

// ------------------------------------------------------------------ refunds

async function saveRefund(match: (p: Payment) => boolean, refund: PaymentRefund, endAccess: boolean, actorId: string | null): Promise<Payment | null> {
  return withDb(db => {
    const p = db.payments.find(match);
    if (!p) return null;
    const refunds = [...(p.refunds || [])];
    const j = refunds.findIndex(r => r.id === refund.id);
    if (j === -1) { refunds.push(refund); p.events = [...(p.events || []), evt('refund', `₹${refund.amount} ${refund.status}${refund.note ? ` — ${refund.note}` : ''}`)]; }
    else if (refunds[j].status !== refund.status) { refunds[j] = { ...refunds[j], status: refund.status }; p.events = [...(p.events || []), evt('refund', `Refund ${refund.id} ${refund.status}`)]; }
    else return { ...p };
    p.refunds = refunds;
    p.refundedAmount = Math.round(refunds.filter(r => r.status !== 'failed').reduce((a, r) => a + r.amount, 0) * 100) / 100;
    if (endAccess) p.events = [...p.events!, evt('access_ended', revoke(db, p))];
    audit(db, { actorId, action: 'payment.refund', target: p.id, detail: `₹${refund.amount} (${refund.status}) on ${p.invoiceNumber}` });
    return { ...p };
  });
}

/** Admin: refunds all or part of a paid order (through Razorpay, or recorded as done outside Razorpay). */
export async function refundPayment(actorId: string, input: { paymentId: string; amount?: number | null; note?: string; endAccess?: boolean; manual?: boolean }): Promise<{ ok: boolean; error?: string; payment?: Payment }> {
  const p = await withDb(db => db.payments.find(x => x.id === input.paymentId));
  if (!p || p.status !== 'paid') return { ok: false, error: 'Only a paid order can be refunded.' };
  const left = Math.round((p.amount - (p.refundedAmount || 0)) * 100) / 100;
  const amount = input.amount === undefined || input.amount === null ? left : Math.round(Number(input.amount) * 100) / 100;
  if (!(amount > 0) || amount > left) return { ok: false, error: `Enter an amount between ₹1 and ₹${left}.` };
  const note = (input.note || '').trim().slice(0, 200) || undefined;
  let refund: PaymentRefund;
  if (input.manual || p.source === 'offline') refund = { id: `manual-${Date.now().toString(36)}`, amount, at: new Date().toISOString(), status: 'processed', note, manual: true };
  else {
    if (!razorpayConfigured() || !p.razorpayPaymentId) return { ok: false, error: 'Razorpay is not connected.' };
    const r = await rzp<{ id: string; amount: number; status: string }>(`/payments/${encodeURIComponent(p.razorpayPaymentId)}/refund`, { method: 'POST', body: { amount: Math.round(amount * 100), notes: { reason: note || 'Refund by TheSchoolTeacher', invoice: p.invoiceNumber || '' } } }).catch(() => null);
    if (!r?.ok) return { ok: false, error: r?.data?.error?.description || 'Razorpay refused the refund.' };
    refund = { id: r.data.id, amount: r.data.amount / 100, at: new Date().toISOString(), status: r.data.status === 'processed' ? 'processed' : 'pending', note };
  }
  const saved = await saveRefund(x => x.id === p.id, refund, !!input.endAccess && amount === left, actorId);
  if (!saved) return { ok: false, error: 'Payment not found.' };
  sendRefundEmail(saved, refund).catch(() => undefined);
  return { ok: true, payment: saved };
}

/** Webhook: a refund created or processed in Razorpay (also ones started from the Razorpay dashboard). */
export async function refundFromWebhook(r: { id: string; payment_id: string; amount: number; status?: string; notes?: { reason?: string } }): Promise<void> {
  const status: PaymentRefund['status'] = r.status === 'processed' ? 'processed' : r.status === 'failed' ? 'failed' : 'pending';
  await saveRefund(x => x.razorpayPaymentId === r.payment_id, { id: r.id, amount: r.amount / 100, at: new Date().toISOString(), status, note: r.notes?.reason }, false, null);
}

// ------------------------------------------------------------------ offline payments

export const OFFLINE_METHODS: Record<string, string> = { bank_transfer: 'Bank transfer', upi: 'UPI', cheque: 'Cheque / DD', cash: 'Cash', other: 'Other' };

/**
 * Admin: records money received outside Razorpay (bank transfer, UPI to the account, cheque), activates what
 * it pays for and issues the invoice. The amount entered is the total received; GST is worked out from it.
 */
export async function recordOfflinePayment(actorId: string, input: { email?: string; product?: string; amount?: number; method?: string; reference?: string; paidOn?: string; schoolId?: string; eventId?: string; months?: number; note?: string }): Promise<{ ok: boolean; error?: string; payment?: Payment }> {
  const res = await withDb(db => {
    const u = db.users.find(x => x.email === String(input.email || '').trim().toLowerCase());
    if (!u) return { ok: false, error: 'No account with that email.' };
    const total = Math.round(Number(input.amount) * 100) / 100;
    if (!(total > 0)) return { ok: false, error: 'Enter the amount received.' };
    const product = (['school_subscription', 'event_listing', 'donation'] as const).find(x => x === input.product);
    if (!product) return { ok: false, error: 'Choose what the payment is for.' };
    const s = billingSettings(db);
    const lookup = lookupOf(db);
    const method = OFFLINE_METHODS[input.method || ''] ? input.method! : 'other';
    const reference = String(input.reference || '').trim().slice(0, 80);
    const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(input.paidOn || '') ? input.paidOn! : todayIst();
    let p: Payment = {
      id: newId('pay'), userId: u.id, userName: u.name, userEmail: u.email, product, currency: 'INR', status: 'paid', source: 'offline',
      base: total, gstPercent: 0, cgst: 0, sgst: 0, igst: 0, amount: total, buyer: { name: u.name },
      createdAt: new Date().toISOString(), paidAt: new Date(`${paidOn}T12:00:00+05:30`).toISOString(),
      method, methodDetail: `${OFFLINE_METHODS[method]}${reference ? ` · ref ${reference}` : ''}`, refunds: [], refundedAmount: 0,
    };
    // Split GST out of the total received (prices are quoted before GST).
    const fromTotal = (stateId: string | null | undefined) => { const q = quote(total / (1 + effectiveGst(s) / 100), s, stateId); const diff = Math.round((total - q.amount) * 100) / 100; return { ...q, base: Math.round((q.base + diff) * 100) / 100, amount: total }; };
    if (product === 'school_subscription') {
      const school = db.schools.find(x => x.id === (input.schoolId || u.schoolId));
      if (!school) return { ok: false, error: 'Choose the school.' };
      const cat = categoryOf(db, school);
      p = { ...p, ...fromTotal(school.stateId), schoolId: school.id, schoolName: school.name, categoryId: cat?.id || null, categoryName: cat?.name || null, months: Math.max(1, Math.min(60, Math.round(Number(input.months) || s.durationMonths))), buyer: buyerOf(school, u, school.stateId, lookup) };
    } else if (product === 'event_listing') {
      const ev = db.events.find(e => e.id === input.eventId);
      if (!ev || ev.createdBy !== u.id) return { ok: false, error: 'Choose a listing posted by that account.' };
      if (ev.paidAt) return { ok: false, error: 'That listing is already paid for.' };
      const school = ev.schoolId ? db.schools.find(x => x.id === ev.schoolId) : undefined;
      const st = school?.stateId || ev.stateId || null;
      p = { ...p, ...fromTotal(st), eventId: ev.id, eventTitle: ev.title, buyer: buyerOf(school, u, st, lookup) };
    }
    p.invoiceNumber = nextInvoiceNumber(db, product, paidOn);
    activate(db, p, paidOn);
    p.events = [evt('created', 'Recorded by the administrator'), evt('paid', `${p.methodDetail}${input.note ? ` — ${String(input.note).slice(0, 200)}` : ''}`)];
    db.payments.unshift(p);
    audit(db, { actorId, action: 'payment.offline', target: p.id, detail: `₹${total} from ${u.email} for ${productLabel(p)}` });
    return { ok: true, payment: { ...p } };
  });
  if (res.ok && res.payment) sendReceipt(res.payment).catch(() => undefined);
  return res;
}

// ------------------------------------------------------------------ reconciliation and reminders

/** Checks unfinished orders with Razorpay so no payment is missed (buyer closed the browser, no webhook). */
export async function reconcilePayments(): Promise<{ checked: number; paid: number; failed: number }> {
  const out = { checked: 0, paid: 0, failed: 0 };
  if (!razorpayConfigured()) return out;
  const open = await withDb(db => db.payments.filter(p => p.status === 'created' && p.source === 'razorpay' && p.razorpayOrderId && Date.now() - Date.parse(p.createdAt) > 10 * 60_000).map(p => ({ orderId: p.razorpayOrderId!, createdAt: p.createdAt })));
  for (const p of open.slice(0, 50)) {
    out.checked++;
    try {
      const r = await rzp<{ items?: RzpPayment[] }>(`/orders/${encodeURIComponent(p.orderId)}/payments`);
      if (!r.ok) continue;
      const items = r.data.items || [];
      const captured = items.find(x => x.status === 'captured');
      if (captured) { await completePayment(p.orderId, captured.id, captured); out.paid++; continue; }
      if (items.some(x => x.status === 'authorized')) continue;
      const ageH = (Date.now() - Date.parse(p.createdAt)) / 3_600_000;
      if (items.length && items.every(x => x.status === 'failed')) { await markFailed(p.orderId, items[items.length - 1].error_description || 'Payment failed'); out.failed++; }
      else if (!items.length && ageH > 24) { await markFailed(p.orderId, 'Checkout was not completed'); out.failed++; }
    } catch { /* next run */ }
  }
  return out;
}

/** Emails school admins 30, 7 and 1 day before the subscription ends, and on the day it ends. Each once. */
export async function sendRenewalReminders(now = new Date()): Promise<number> {
  const today = todayIst(now);
  const due = await withDb(db => {
    const out: { to: string; name: string; school: string; until: string; days: number }[] = [];
    for (const school of db.schools) {
      const until = school.subscription?.activeUntil;
      if (!until || school.subscription?.ended || school.demo) continue;
      const d = daysBetween(today, until);
      if (![30, 7, 1, 0].includes(d)) continue;
      const key = `${school.id}:${until}:${d}`;
      if (db.billingReminders[key]) continue;
      db.billingReminders[key] = today;
      for (const a of db.users.filter(u => u.role === 'school_admin' && u.status === 'active' && u.schoolId === school.id)) out.push({ to: a.email, name: a.name, school: school.name, until, days: d });
    }
    // Forget reminders older than a year.
    const old = addDays(today, -400);
    for (const [k, v] of Object.entries(db.billingReminders)) if (v < old) delete db.billingReminders[k];
    return out;
  });
  for (const r of due) {
    const when = r.days === 0 ? 'ends today' : r.days === 1 ? 'ends tomorrow' : `ends in ${r.days} days`;
    const { html, text } = emailLayout({
      heading: `Your TheSchoolTeacher subscription ${when}`,
      paragraphs: [`Hello ${r.name},`, `The subscription for ${r.school} ${when} (${r.until}). Renew to keep publishing vacancies and searching for teachers without a break.`],
      button: { label: 'Renew now', url: `${appUrl()}/school/billing` },
    });
    await sendMail({ to: r.to, subject: `Subscription ${when} — ${r.school}`, text, html, kind: 'renewal' });
  }
  return due.length;
}

// ------------------------------------------------------------------ emails

async function sendReceipt(p: Payment) {
  const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  const donation = p.product === 'donation';
  const { html, text } = emailLayout({
    heading: donation ? 'Thank you for supporting TheSchoolTeacher!' : 'Payment received — thank you!',
    paragraphs: [
      `Hello ${p.userName},`,
      donation ? `We received your contribution of ${inr(p.amount)}. It helps us keep TheSchoolTeacher free for teachers across India.`
        : `We received ${inr(p.amount)} for ${productLabel(p)}.${p.activeUntil ? ` It is active until ${p.activeUntil}.` : ''}${p.product === 'event_listing' ? ' Our team will review the listing and publish it shortly.' : ''}`,
      `${donation ? 'Receipt' : 'Invoice'} ${p.invoiceNumber} · ${p.methodDetail || (p.source === 'offline' ? 'Paid offline' : 'Online')}`,
    ],
    button: { label: donation ? 'View receipt' : 'View invoice', url: `${appUrl()}/invoice/${p.id}` },
  });
  await sendMail({ to: p.userEmail, subject: `${donation ? 'Receipt' : 'Invoice'} ${p.invoiceNumber} — TheSchoolTeacher`, text, html, kind: 'receipt' });
}

async function sendRefundEmail(p: Payment, r: PaymentRefund) {
  const { html, text } = emailLayout({
    heading: r.status === 'processed' ? 'Your refund has been processed' : 'Your refund has been started',
    paragraphs: [
      `Hello ${p.userName},`,
      `We have refunded ₹${r.amount.toLocaleString('en-IN')} of your payment for ${productLabel(p)} (invoice ${p.invoiceNumber}).`,
      p.source === 'offline' || r.manual ? 'The amount is returned by the same method you paid with.' : 'Razorpay returns the money to the card, UPI account or bank you paid with, usually within 5–7 working days.',
      ...(r.note ? [`Note: ${r.note}`] : []),
    ],
    button: { label: 'View invoice', url: `${appUrl()}/invoice/${p.id}` },
  });
  await sendMail({ to: p.userEmail, subject: `Refund for invoice ${p.invoiceNumber}`, text, html, kind: 'receipt' });
}
