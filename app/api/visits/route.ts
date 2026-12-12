import type { NextRequest } from 'next/server';
import { guard, isResponse, json, readJson } from '@/lib/server/http';
import { withDb } from '@/lib/server/db';
import { isBotAgent, recordHit, visitStats } from '@/lib/server/visits';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/** Public counter: visits all time and today. */
export async function GET() {
  return json(await withDb(db => visitStats(db)), 200, NO_STORE);
}

/**
 * Counts one page view: { path, visit?: true (new 30-minute visit), firstToday?: true (first page today) }.
 * Sent by components/VisitTracker.tsx. Crawlers and rate-limited callers get the numbers without being counted.
 */
export async function POST(req: NextRequest) {
  const g = await guard(req, { limit: [300, 60 * 60_000] });
  if (isResponse(g)) return json(await withDb(db => visitStats(db)), 200, NO_STORE);
  const b = (await readJson<Record<string, unknown>>(req, 1_000)) || {};
  const bot = isBotAgent(req.headers.get('user-agent'));
  return json(await withDb(db => {
    if (!bot) recordHit(db, { path: typeof b.path === 'string' ? b.path.slice(0, 300) : '/', visit: b.visit === true, firstToday: b.firstToday === true });
    return visitStats(db);
  }), 200, NO_STORE);
}
