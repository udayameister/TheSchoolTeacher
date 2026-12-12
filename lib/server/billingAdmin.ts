import type { BillingSettings } from '@/types';
import type { Store } from './db';
import { billingSettings } from './billing';
import { listMaster } from './masterData';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Validates the admin billing form. Missing fields keep their current value. */
export function cleanBillingSettings(db: Store, b: Record<string, unknown>): { settings?: BillingSettings; error?: string } {
  const cur = billingSettings(db);
  const num = (v: unknown, min: number, max: number, def: number) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 100) / 100 : NaN; };
  const str = (v: unknown, n: number, def: string) => (typeof v === 'string' ? v.trim().slice(0, n) : def);
  const date = (v: unknown, def: string | null) => (v === undefined ? def : typeof v === 'string' && ISO.test(v) ? v : null);
  const seller = (b.seller || {}) as Record<string, unknown>;
  const offer = (b.launchOffer || {}) as Record<string, unknown>;
  const ev = (b.events || {}) as Record<string, unknown>;
  const don = (b.donations || {}) as Record<string, unknown>;
  const states = new Set(listMaster(db, 'states', { includeInactive: true }).map(s => s.id));
  const cats = new Set(listMaster(db, 'schoolCategories', { includeInactive: true }).map(s => s.id));
  const s: BillingSettings = {
    enforce: b.enforce === undefined ? cur.enforce : b.enforce === true,
    durationMonths: num(b.durationMonths, 1, 60, cur.durationMonths),
    graceDays: num(b.graceDays, 0, 60, cur.graceDays),
    gstPercent: num(b.gstPercent, 0, 40, cur.gstPercent),
    seller: {
      legalName: str(seller.legalName, 150, cur.seller.legalName),
      gstin: str(seller.gstin, 15, cur.seller.gstin).toUpperCase(),
      address: str(seller.address, 300, cur.seller.address),
      stateId: seller.stateId === undefined ? cur.seller.stateId : typeof seller.stateId === 'string' && states.has(seller.stateId) ? seller.stateId : null,
      email: str(seller.email, 120, cur.seller.email),
      sac: str(seller.sac, 10, cur.seller.sac),
    },
    invoicePrefix: str(b.invoicePrefix, 8, cur.invoicePrefix).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'TST',
    launchOffer: {
      enabled: offer.enabled === undefined ? cur.launchOffer.enabled : offer.enabled === true,
      freeUntil: date(offer.freeUntil, cur.launchOffer.freeUntil),
      categoryIds: Array.isArray(offer.categoryIds) ? offer.categoryIds.filter((x): x is string => typeof x === 'string' && cats.has(x)) : cur.launchOffer.categoryIds,
    },
    events: { priceInr: num(ev.priceInr, 0, 1_000_000, cur.events.priceInr), freeUntil: date(ev.freeUntil, cur.events.freeUntil) },
    donations: { enabled: don.enabled === undefined ? cur.donations.enabled : don.enabled === true, minInr: num(don.minInr, 1, 1_000_000, cur.donations.minInr), maxInr: num(don.maxInr, 1, 1_000_000, cur.donations.maxInr) },
  };
  if ([s.durationMonths, s.graceDays, s.gstPercent, s.events.priceInr, s.donations.minInr, s.donations.maxInr].some(n => Number.isNaN(n))) return { error: 'A number is out of range.' };
  if (!Number.isInteger(s.durationMonths) || !Number.isInteger(s.graceDays) || !Number.isInteger(s.donations.minInr) || !Number.isInteger(s.donations.maxInr)) return { error: 'Months, days and contribution limits must be whole numbers.' };
  if (s.donations.minInr > s.donations.maxInr) return { error: 'The smallest contribution must not be larger than the largest.' };
  if (s.seller.gstin && !GSTIN.test(s.seller.gstin)) return { error: 'The GSTIN does not look right (15 characters, e.g. 37ABCDE1234F1Z5).' };
  if (s.launchOffer.enabled && !s.launchOffer.freeUntil) return { error: 'Set the date the launch offer ends.' };
  if (s.seller.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.seller.email)) return { error: 'Enter a valid billing email.' };
  return { settings: s };
}
