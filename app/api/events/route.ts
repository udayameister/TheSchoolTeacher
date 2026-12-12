import type { NextRequest } from 'next/server';
import { fail, guard, isResponse, json, readJson } from '@/lib/server/http';
import { withDb } from '@/lib/server/db';
import { deleteEvent, saveEvent, submitEvent } from '@/lib/server/events';
import { ROLES } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The signed-in user's event listings: { action: "save" (+ fields) | "submit" | "delete", id }. Errors are i18n keys. */
export async function POST(req: NextRequest) {
  const g = await guard(req, { roles: ROLES, limit: [60, 60 * 60_000] });
  if (isResponse(g)) return g;
  const b = await readJson<Record<string, unknown>>(req, 20_000);
  if (!b) return fail('Invalid request.');
  const me = g.user!;
  const r = await withDb(db => {
    if (b.action === 'delete') return deleteEvent(db, me, b.id) ? { ok: true } : { error: 'events.errNotFound' };
    if (b.action === 'submit') return submitEvent(db, me, b.id);
    const saved = saveEvent(db, me, b);
    if (!saved.event || b.submit !== true) return saved;
    return submitEvent(db, me, saved.event.id);
  });
  if ('error' in r && r.error) return fail(r.error);
  const ev = 'event' in r ? r.event : undefined;
  return json({ ok: true, id: ev?.id, status: ev?.status, needsPayment: 'needsPayment' in r ? !!r.needsPayment : false });
}
