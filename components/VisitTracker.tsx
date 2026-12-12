'use client';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

/*
 * Counts page views for the site-wide visit counter. Mounted once in the root layout; posts on every page change.
 * Only two timestamps are kept in this browser's localStorage (no cookie, nothing sent that identifies the visitor):
 * the last activity (a new "visit" after 30 minutes away) and the last India-time day counted (unique visitors).
 * The latest numbers are shared with every <VisitCounter> on the page through a window event.
 */

const LAST = 'tst_visit_last_seen';
const DAYKEY = 'tst_visit_day';
const GAP = 30 * 60 * 1000;
export const VISITS_EVENT = 'tst:visits';
export type VisitNumbers = { total: number; today: number };

declare global { interface Window { __tstVisits?: VisitNumbers } }

const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export default function VisitTracker() {
  const path = usePathname();
  useEffect(() => {
    let visit = false, firstToday = false;
    try {
      const now = Date.now();
      const last = Number(localStorage.getItem(LAST) || 0);
      visit = !last || now - last > GAP;
      localStorage.setItem(LAST, String(now));
      const day = todayIst();
      firstToday = localStorage.getItem(DAYKEY) !== day;
      if (firstToday) localStorage.setItem(DAYKEY, day);
    } catch { /* private mode: count the view only */ }
    fetch('/api/visits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, visit, firstToday }), cache: 'no-store', keepalive: true })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d && typeof d.total === 'number') { window.__tstVisits = d; window.dispatchEvent(new CustomEvent(VISITS_EVENT, { detail: d })); }
      })
      .catch(() => undefined);
  }, [path]);
  return null;
}
