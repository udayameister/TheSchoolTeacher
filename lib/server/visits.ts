import type { Store } from './db';

/*
 * Site-wide visit counter (shown on the home page and in every footer) and the admin visits report.
 * Kept as plain counters in one map (tst_site_visits): nothing about the visitor is stored — no IP, no cookie,
 * no id. The browser decides what to count (components/VisitTracker.tsx):
 *   visit     — at most once per 30 minutes of activity (a "visit" / session)
 *   firstToday — the first page this browser opened today (India time) → unique visitors per day
 *   page view — every public page opened, grouped into a fixed list of site sections
 * Keys: total, YYYY-MM-DD (visits), u:DAY (unique visitors), pv:total, pv:DAY (page views), s:SECTION (page
 * views by section, all time), s:DAY:SECTION (by section per day). Crawlers are not counted. Day keys older
 * than 400 days and section-per-day keys older than 90 days are dropped.
 */

export const todayIst = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const shift = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Fixed list of site sections (keeps the number of counters bounded whatever URLs are requested). */
export const SECTIONS = ['home', 'jobs', 'job', 'schools', 'school', 'career', 'events', 'event', 'for-schools', 'about', 'register', 'login', 'legal', 'contact', 'other'] as const;
export type Section = typeof SECTIONS[number];
export const SECTION_LABELS: Record<Section, string> = {
  home: 'Home page', jobs: 'Job search', job: 'Vacancy pages', schools: 'School directory', school: 'School profiles', career: 'Career tools',
  events: 'Events list', event: 'Event pages', 'for-schools': 'For schools', about: 'About', register: 'Sign up', login: 'Sign in', legal: 'Terms / privacy / refunds', contact: 'Contact', other: 'Other pages',
};

/** Public section of a path, or null for private pages (dashboards, admin, account), which are not counted. */
export function sectionOf(path: unknown): Section | null {
  const p = typeof path === 'string' && path.startsWith('/') ? path.split(/[?#]/)[0].toLowerCase().replace(/\/+$/, '') || '/' : '/';
  if (/^\/(admin|candidate|school|account|api|invoice|events\/mine|verify-email|reset-password|forgot-password|unsubscribed)(\/|$)/.test(p)) return null;
  if (p === '/') return 'home';
  if (p === '/jobs') return 'jobs';
  if (p.startsWith('/jobs/')) return 'job';
  if (p === '/schools') return 'schools';
  if (p.startsWith('/schools/')) return 'school';
  if (p.startsWith('/career')) return 'career';
  if (p === '/events') return 'events';
  if (p.startsWith('/events/')) return 'event';
  if (p === '/for-schools') return 'for-schools';
  if (p === '/about') return 'about';
  if (p === '/register') return 'register';
  if (p === '/login') return 'login';
  if (p === '/terms' || p === '/privacy' || p === '/refund-policy') return 'legal';
  if (p === '/contact') return 'contact';
  return 'other';
}

export interface VisitHit { path?: unknown; visit?: boolean; firstToday?: boolean }

/** Records one page view (and a visit / unique visitor when the browser says so). Returns false for private pages. */
export function recordHit(db: Store, hit: VisitHit, now = new Date()): boolean {
  const section = sectionOf(hit.path);
  const v = db.siteVisits;
  const day = todayIst(now);
  const inc = (k: string) => { v[k] = (v[k] || 0) + 1; };
  if (hit.visit) { inc('total'); inc(day); }
  if (!section) return false;
  if (hit.firstToday) inc(`u:${day}`);
  inc('pv:total'); inc(`pv:${day}`); inc(`s:${section}`); inc(`s:${day}:${section}`);
  prune(v, day);
  return true;
}

/** The home page's older call: one visit. */
export function recordVisit(db: Store, now = new Date()): void {
  recordHit(db, { visit: true }, now);
}

function prune(v: Record<string, number>, today: string) {
  const keep = shift(today, -400), keepSections = shift(today, -90);
  for (const k of Object.keys(v)) {
    const d = k.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
    if (!d) continue;
    if (d < keep || (k.startsWith('s:') && d < keepSections)) delete v[k];
  }
}

/** Public numbers for the counter: visits all time and today. */
export function visitStats(db: Store, now = new Date()): { total: number; today: number; since: string | null } {
  const v = db.siteVisits || {};
  const days = Object.keys(v).filter(k => DAY.test(k)).sort();
  return { total: v.total || 0, today: v[todayIst(now)] || 0, since: days[0] || null };
}

export interface DayRow { day: string; visits: number; visitors: number; views: number }
export interface VisitReport {
  total: number; views: number; since: string | null; today: DayRow; yesterday: DayRow;
  last7: Omit<DayRow, 'day'>; last30: Omit<DayRow, 'day'>; prev30: Omit<DayRow, 'day'>;
  days: DayRow[]; sections: { section: Section; label: string; last30: number; total: number }[]; bestDay: DayRow | null;
}

/** Admin report: daily series for the last `n` days, period totals and the most-viewed sections. */
export function visitReport(db: Store, now = new Date(), n = 30): VisitReport {
  const v = db.siteVisits || {};
  const today = todayIst(now);
  const row = (day: string): DayRow => ({ day, visits: v[day] || 0, visitors: v[`u:${day}`] || 0, views: v[`pv:${day}`] || 0 });
  const sum = (from: number, to: number) => {
    const out = { visits: 0, visitors: 0, views: 0 };
    for (let i = from; i < to; i++) { const r = row(shift(today, -i)); out.visits += r.visits; out.visitors += r.visitors; out.views += r.views; }
    return out;
  };
  const days = Array.from({ length: n }, (_, i) => row(shift(today, i - n + 1)));
  const allDays = Object.keys(v).filter(k => DAY.test(k)).sort();
  const best = allDays.map(row).sort((a, b) => b.visits - a.visits)[0] || null;
  const from30 = shift(today, -29);
  const sections = SECTIONS.map(section => {
    let last30 = 0;
    for (const [k, c] of Object.entries(v)) { const m = k.match(/^s:(\d{4}-\d{2}-\d{2}):(.+)$/); if (m && m[2] === section && m[1] >= from30) last30 += c; }
    return { section, label: SECTION_LABELS[section], last30, total: v[`s:${section}`] || 0 };
  }).filter(s => s.total > 0).sort((a, b) => b.last30 - a.last30 || b.total - a.total);
  return {
    total: v.total || 0, views: v['pv:total'] || 0, since: allDays[0] || null,
    today: row(today), yesterday: row(shift(today, -1)), last7: sum(0, 7), last30: sum(0, 30), prev30: sum(30, 60),
    days, sections, bestDay: best && best.visits > 0 ? best : null,
  };
}

export const isBotAgent = (ua: string | null | undefined) => !ua || /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python|axios|node-fetch/i.test(ua);
