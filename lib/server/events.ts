import type { SchoolEvent, UserAccount } from '@/types';
import { EVENT_KINDS } from '@/types';
import { audit, newId, type Store } from './db';
import { billingSettings, eventListingFree, todayIst } from './billing';
import { safeUrl } from './profile';

/*
 * Event listings: workshops, teacher training, board capacity-building sessions, webinars and education fairs
 * (adapted from AcadeXMatch lib/server/events.ts). Anyone signed in can list an event. A listing is reviewed by
 * the admin before it is shown; it is paid for first unless listings are free today (admin's free period).
 * Error strings are i18n keys under "events.*".
 */

const str = (v: unknown, max: number) => { const s = typeof v === 'string' ? v.trim().replace(/\s+\n/g, '\n') : ''; return s ? s.slice(0, max) : null; };
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function cleanEvent(db: Store, input: Record<string, unknown>, today = todayIst()): { fields?: Omit<SchoolEvent, 'id' | 'createdBy' | 'status' | 'createdAt' | 'updatedAt'>; error?: string } {
  const kind = EVENT_KINDS.find(k => k === input.kind);
  if (!kind) return { error: 'events.errKind' };
  const title = str(input.title, 150);
  if (!title || title.length < 5) return { error: 'events.errTitle' };
  const organiser = str(input.organiser, 150);
  if (!organiser) return { error: 'events.errOrganiser' };
  const description = str(input.description, 4000);
  if (!description || description.length < 30) return { error: 'events.errDescription' };
  const mode = (['in_person', 'online', 'hybrid'] as const).find(m => m === input.mode) || 'in_person';
  const startDate = String(input.startDate || ''), endDate = String(input.endDate || input.startDate || '');
  if (!ISO.test(startDate) || !ISO.test(endDate) || endDate < startDate) return { error: 'events.errDates' };
  if (endDate < today) return { error: 'events.errPast' };
  const stateId = typeof input.stateId === 'string' && db.master.states?.some(s => s.id === input.stateId) ? input.stateId : null;
  const city = str(input.city, 80);
  if (mode !== 'online' && !city) return { error: 'events.errCity' };
  let registrationUrl: string | null = null;
  if (str(input.registrationUrl, 300)) { registrationUrl = safeUrl(str(input.registrationUrl, 300)!); if (!registrationUrl) return { error: 'events.errUrl' }; }
  const contactEmail = str(input.contactEmail, 120);
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) return { error: 'events.errEmail' };
  const startTime = typeof input.startTime === 'string' && /^\d{2}:\d{2}$/.test(input.startTime) ? input.startTime : null;
  return { fields: { kind, title, organiser, description, mode, venue: str(input.venue, 200), city, stateId, startDate, endDate, startTime, registrationUrl, feeText: str(input.feeText, 80), audience: str(input.audience, 160), contactEmail: contactEmail?.toLowerCase() || null, schoolId: null } };
}

/** Creates or edits the user's own listing. A published listing that is edited goes back for review. */
export function saveEvent(db: Store, me: UserAccount, input: Record<string, unknown>): { event?: SchoolEvent; error?: string } {
  const { fields, error } = cleanEvent(db, input);
  if (!fields) return { error };
  const at = new Date().toISOString();
  const schoolId = me.schoolId && db.schools.some(s => s.id === me.schoolId) ? me.schoolId : null;
  if (typeof input.id === 'string' && input.id) {
    const ev = db.events.find(e => e.id === input.id);
    if (!ev || ev.createdBy !== me.id) return { error: 'events.errNotFound' };
    Object.assign(ev, fields, { schoolId: ev.schoolId ?? schoolId, updatedAt: at });
    if (ev.status === 'published' || ev.status === 'rejected') { ev.status = ev.paidAt || ev.feeWaived ? 'under_review' : 'draft'; ev.submittedAt = ev.status === 'under_review' ? at : ev.submittedAt; }
    return { event: ev };
  }
  if (db.events.filter(e => e.createdBy === me.id && e.status !== 'published' && e.status !== 'rejected').length >= 20) return { error: 'events.errTooMany' };
  const ev: SchoolEvent = { id: newId('ev'), ...fields, schoolId, createdBy: me.id, status: 'draft', createdAt: at, updatedAt: at };
  db.events.unshift(ev);
  return { event: ev };
}

/** Sends a draft for review: straight to review when listing is free today (or already paid), else it waits for payment. */
export function submitEvent(db: Store, me: UserAccount, id: unknown, today = todayIst()): { event?: SchoolEvent; needsPayment?: boolean; error?: string } {
  const ev = db.events.find(e => e.id === id && e.createdBy === me.id);
  if (!ev) return { error: 'events.errNotFound' };
  if (ev.endDate < today) return { error: 'events.errPast' };
  if (ev.status === 'under_review' || ev.status === 'published') return { event: ev };
  const s = billingSettings(db);
  if (ev.paidAt || ev.feeWaived || eventListingFree(s, today)) {
    if (!ev.paidAt) ev.feeWaived = true;
    ev.status = 'under_review'; ev.submittedAt = new Date().toISOString(); ev.reviewNote = null;
    return { event: ev };
  }
  ev.status = 'awaiting_payment';
  return { event: ev, needsPayment: true };
}

export function deleteEvent(db: Store, me: UserAccount, id: unknown): boolean {
  const i = db.events.findIndex(e => e.id === id && e.createdBy === me.id && !e.paidAt);
  if (i === -1) return false;
  db.events.splice(i, 1);
  return true;
}

/** Admin: publish, reject (with a reason), or list free of charge. */
export function reviewEvent(db: Store, admin: UserAccount, input: { id?: unknown; action?: unknown; note?: unknown }): { event?: SchoolEvent; error?: string } {
  const ev = db.events.find(e => e.id === input.id);
  if (!ev) return { error: 'Listing not found.' };
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, 300) : '';
  if (input.action === 'publish') { ev.status = 'published'; ev.publishedAt ||= new Date().toISOString(); ev.reviewNote = null; }
  else if (input.action === 'reject') { if (!note) return { error: 'Give a reason; the organiser sees it.' }; ev.status = 'rejected'; ev.reviewNote = note; }
  else if (input.action === 'waive') { ev.feeWaived = true; if (ev.status === 'awaiting_payment' || ev.status === 'draft') { ev.status = 'under_review'; ev.submittedAt = new Date().toISOString(); } }
  else if (input.action === 'unpublish') { ev.status = 'under_review'; }
  else return { error: 'Unknown action.' };
  ev.updatedAt = new Date().toISOString();
  audit(db, { actorId: admin.id, action: `event.${input.action}`, target: ev.id, detail: `${ev.title}${note ? ` — ${note}` : ''}` });
  return { event: ev };
}
