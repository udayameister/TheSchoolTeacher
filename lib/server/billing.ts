import type { BillingSettings, MasterItem, Payment, School, SchoolEvent } from '@/types';
import type { Store } from './db';
import { listMaster } from './masterData';
import { showDemo } from './catalog';

/*
 * Plans, prices and access (pure functions on the store). Every amount, date and rule comes from the admin's
 * billing settings or the "schoolCategories" master list; nothing here is a price. Adapted from AcadeXMatch's
 * plan helpers and lib/server/payments.ts (activate / revoke), re-modelled for school categories, an
 * admin-controlled launch offer and GST invoices.
 */

export const DEFAULT_BILLING: BillingSettings = {
  enforce: false,
  durationMonths: 12,
  graceDays: 7,
  gstPercent: 18,
  seller: { legalName: 'UKQAAI Technologies', gstin: '', address: '', stateId: null, email: 'info@theschoolteacher.in', sac: '998439' },
  invoicePrefix: 'TST',
  launchOffer: { enabled: false, freeUntil: null, categoryIds: [] },
  events: { priceInr: 0, freeUntil: null },
  donations: { enabled: false, minInr: 100, maxInr: 50000 },
};

export function billingSettings(db: Store): BillingSettings {
  const s = (db.billing || {}) as Partial<BillingSettings>;
  return {
    ...DEFAULT_BILLING, ...s,
    seller: { ...DEFAULT_BILLING.seller, ...(s.seller || {}) },
    launchOffer: { ...DEFAULT_BILLING.launchOffer, ...(s.launchOffer || {}) },
    events: { ...DEFAULT_BILLING.events, ...(s.events || {}) },
    donations: { ...DEFAULT_BILLING.donations, ...(s.donations || {}) },
  };
}

/** Today's date in India (YYYY-MM-DD). */
export function todayIst(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}
export function addMonths(fromIso: string, months: number): string {
  const d = new Date(`${fromIso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
export function addDays(fromIso: string, days: number): string {
  const d = new Date(`${fromIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

// ------------------------------------------------------------------ categories

const codes = (v: unknown) => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

/** Highest class a school teaches (from its levels' "toClass"); 12 when unknown. */
function maxClass(db: Store, school: School): number {
  const levels = listMaster(db, 'schoolLevels', { includeInactive: true });
  const top = school.levelIds.map(id => Number(levels.find(l => l.id === id)?.meta.toClass)).filter(n => Number.isFinite(n));
  return top.length ? Math.max(...top) : 12;
}

/**
 * The subscription category of a school: the admin's choice if set, otherwise the first rule that fits —
 * a group-size rule first, then a management-type rule, then the smallest "up to class" that covers the school.
 */
export function categoryOf(db: Store, school: School): MasterItem | null {
  const cats = listMaster(db, 'schoolCategories');
  if (school.planCategoryId) { const c = cats.find(x => x.id === school.planCategoryId); if (c) return c; }
  const mgmt = listMaster(db, 'managementTypes', { includeInactive: true }).find(m => m.id === school.managementTypeId)?.code || '';
  const branches = school.groupId ? db.schools.filter(s => s.groupId === school.groupId && s.verification !== 'rejected').length : 1;
  const top = maxClass(db, school);
  const byGroup = cats.find(c => Number(c.meta.minBranches) >= 2 && branches >= Number(c.meta.minBranches));
  if (byGroup) return byGroup;
  const byMgmt = cats.find(c => codes(c.meta.management).includes(mgmt));
  if (byMgmt) return byMgmt;
  const open = cats.filter(c => !codes(c.meta.management).length && !c.meta.minBranches);
  const fit = open.filter(c => c.meta.upToClass === undefined || c.meta.upToClass === null || c.meta.upToClass === '' || top <= Number(c.meta.upToClass))
    .sort((a, b) => (Number(a.meta.upToClass ?? 99)) - (Number(b.meta.upToClass ?? 99)));
  return fit[0] || open[open.length - 1] || cats[0] || null;
}

export function categoryPrice(c: MasterItem | null): number {
  const v = Number(c?.meta.annualPrice);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0;
}

// ------------------------------------------------------------------ access

export type AccessReason = 'not_enforced' | 'paid' | 'grace' | 'offer' | 'free_category' | 'not_verified' | 'none' | 'expired';
export interface SchoolAccess { allowed: boolean; reason: AccessReason; until: string | null; category: MasterItem | null; price: number; offerUntil: string | null }

/** Launch offer covers this school today: switched on, not past its end date, the school is verified and in a covered category. */
export function offerApplies(s: BillingSettings, school: School, category: MasterItem | null, today: string): boolean {
  const o = s.launchOffer;
  return o.enabled && school.verification === 'verified' && !!o.freeUntil && today <= o.freeUntil
    && (!o.categoryIds.length || (!!category && o.categoryIds.includes(category.id)));
}

/** Whether the school may publish vacancies and search talent today, and why. */
export function schoolAccess(db: Store, school: School, today = todayIst()): SchoolAccess {
  const s = billingSettings(db);
  const category = categoryOf(db, school);
  const price = categoryPrice(category);
  const until = school.subscription?.activeUntil || null;
  const offerUntil = offerApplies(s, school, category, today) ? s.launchOffer.freeUntil : null;
  const base = { until, category, price, offerUntil };
  if (until && today <= until) return { ...base, allowed: true, reason: 'paid' };
  if (until && !school.subscription?.ended && today <= addDays(until, s.graceDays)) return { ...base, allowed: true, reason: 'grace' };
  if (!s.enforce) return { ...base, allowed: true, reason: 'not_enforced' };
  if (school.verification !== 'verified') return { ...base, allowed: false, reason: 'not_verified' };
  if (offerUntil) return { ...base, allowed: true, reason: 'offer' };
  if (category && price === 0 && !category.verify) return { ...base, allowed: true, reason: 'free_category' };
  return { ...base, allowed: false, reason: until ? 'expired' : 'none' };
}

// ------------------------------------------------------------------ prices and GST

export interface Quote { base: number; gstPercent: number; cgst: number; sgst: number; igst: number; amount: number }
const r2 = (n: number) => Math.round(n * 100) / 100;

/** GST is charged only once the seller's GSTIN is entered (an unregistered business may not charge GST). */
export function effectiveGst(s: BillingSettings): number {
  return s.seller.gstin ? Math.max(0, s.gstPercent) : 0;
}

/** GST on a price before tax: CGST + SGST when the buyer is in the seller's state, IGST otherwise. */
export function quote(base: number, s: BillingSettings, buyerStateId: string | null | undefined, gst = true): Quote {
  const b = r2(base);
  const pct = gst ? effectiveGst(s) : 0;
  const tax = r2(b * pct / 100);
  const intra = !!s.seller.stateId && !!buyerStateId && s.seller.stateId === buyerStateId;
  const cgst = intra ? r2(tax / 2) : 0;
  const sgst = intra ? r2(tax - cgst) : 0;
  const igst = intra ? 0 : tax;
  return { base: b, gstPercent: pct, cgst, sgst, igst, amount: r2(b + tax) };
}

/** Listing an event is free today (no price set, or inside the admin's free period). */
export function eventListingFree(s: BillingSettings, today = todayIst()): boolean {
  return !(s.events.priceInr > 0) || (!!s.events.freeUntil && today <= s.events.freeUntil);
}

/** Indian financial year of a date ("2026-27"), used in invoice numbers. */
export function financialYear(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Next invoice number in the financial year: <prefix>/<FY>/<0001>. Donations get receipts in their own series. */
export function nextInvoiceNumber(db: Store, product: Payment['product'], today = todayIst()): string {
  const s = billingSettings(db);
  const series = `${s.invoicePrefix}${product === 'donation' ? '-R' : ''}/${financialYear(today)}/`;
  const used = db.payments.map(p => p.invoiceNumber).filter((n): n is string => !!n && n.startsWith(series)).map(n => Number(n.slice(series.length)) || 0);
  return `${series}${String((used.length ? Math.max(...used) : 0) + 1).padStart(4, '0')}`;
}

// ------------------------------------------------------------------ activation

/** Turns on what a paid payment bought and sets p.activeFrom / p.activeUntil. */
export function activate(db: Store, p: Payment, today = todayIst()): void {
  const s = billingSettings(db);
  if (p.product === 'school_subscription') {
    const school = db.schools.find(x => x.id === p.schoolId);
    if (!school) return;
    const cur = school.subscription?.ended ? undefined : school.subscription?.activeUntil;
    // Renewing early extends from the current end date; otherwise the year starts today.
    const start = cur && cur >= today ? addDays(cur, 1) : today;
    const until = addDays(addMonths(start, p.months || s.durationMonths), -1);
    school.subscription = { activeUntil: until, categoryId: p.categoryId || null, lastPaymentId: p.id, since: school.subscription?.since || today };
    p.activeFrom = start; p.activeUntil = until;
  } else if (p.product === 'event_listing') {
    const ev = db.events.find(e => e.id === p.eventId);
    if (!ev) return;
    ev.paidAt = new Date().toISOString(); ev.paymentId = p.id;
    if (ev.status === 'awaiting_payment' || ev.status === 'draft' || ev.status === 'rejected') { ev.status = 'under_review'; ev.submittedAt = new Date().toISOString(); ev.reviewNote = null; }
    p.activeFrom = today; p.activeUntil = ev.endDate;
  }
  // Donations buy nothing.
}

/** Takes back the time a refunded payment added. Returns a note for the payment history. */
export function revoke(db: Store, p: Payment, today = todayIst()): string {
  if (p.product === 'school_subscription') {
    const school = db.schools.find(x => x.id === p.schoolId);
    const cur = school?.subscription?.activeUntil;
    if (!school || !cur) return 'Nothing left to end';
    // This payment's period is taken off the end: the whole subscription moves back by it.
    const newUntil = cur === p.activeUntil && p.activeFrom ? addDays(p.activeFrom, -1) : addDays(addMonths(addDays(cur, 1), -(p.months || 12)), -1);
    school.subscription = { ...school.subscription!, activeUntil: newUntil, ended: newUntil < today };
    return school.subscription.activeUntil < today ? 'Subscription ended' : `Subscription shortened to ${school.subscription.activeUntil}`;
  }
  if (p.product === 'event_listing') {
    const ev = db.events.find(e => e.id === p.eventId);
    if (!ev || ev.status === 'rejected') return 'Nothing left to end';
    Object.assign(ev, { status: 'rejected', reviewNote: 'Payment refunded', paidAt: null, paymentId: null });
    return 'Listing taken down';
  }
  return 'Contribution refunded';
}

export function productLabel(p: Pick<Payment, 'product' | 'categoryName' | 'eventTitle' | 'schoolName' | 'months'>): string {
  if (p.product === 'school_subscription') return `School subscription${p.categoryName ? ` (${p.categoryName})` : ''}${p.months ? `, ${p.months} months` : ''}${p.schoolName ? ` — ${p.schoolName}` : ''}`;
  if (p.product === 'event_listing') return `Event listing${p.eventTitle ? `: ${p.eventTitle}` : ''}`;
  return 'Voluntary contribution';
}

/** Events that should be on the site today. */
export function liveEvents(db: Store, today = todayIst()): SchoolEvent[] {
  return db.events.filter(e => e.status === 'published' && e.endDate >= today && (showDemo() || !e.demo))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
}
