import { withDb } from '@/lib/server/db';
import { visitReport, type DayRow } from '@/lib/server/visits';

export const metadata = { title: 'Site visits' };
export const dynamic = 'force-dynamic';

const fmt = (n: number) => n.toLocaleString('en-IN');
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const change = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

/** Daily visits for the last 30 days: one series, one hue, thin rounded bars, hover tooltips, table below. */
function DailyChart({ days }: { days: DayRow[] }) {
  const W = 720, H = 220, L = 36, B = 24, T = 8;
  const max = Math.max(1, ...days.map(d => d.visits));
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step;
  const ticks = [0, top / 2, top];
  const bw = (W - L) / days.length;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Visits per day, last 30 days">
      {ticks.map(t => (
        <g key={t}>
          <line x1={L} x2={W} y1={y(t)} y2={y(t)} stroke="currentColor" className="text-line" strokeWidth={1} />
          <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={11} className="fill-ink-muted">{fmt(t)}</text>
        </g>
      ))}
      {days.map((d, i) => {
        const h = Math.max(0, y(0) - y(d.visits));
        const x = L + i * bw + 1;
        const w = Math.max(2, bw - 2);
        return (
          <g key={d.day} className="group">
            <rect x={L + i * bw} y={T} width={bw} height={H - T - B} fill="transparent" />
            {h > 0 && <path d={`M${x},${y(0)} V${y(d.visits) + Math.min(4, h)} Q${x},${y(d.visits)} ${x + Math.min(4, w / 2)},${y(d.visits)} H${x + w - Math.min(4, w / 2)} Q${x + w},${y(d.visits)} ${x + w},${y(d.visits) + Math.min(4, h)} V${y(0)} Z`} className="fill-maroon-600 group-hover:fill-maroon-800" />}
            <title>{`${short(d.day)}: ${fmt(d.visits)} visits, ${fmt(d.visitors)} visitors, ${fmt(d.views)} page views`}</title>
            {(i % 5 === 4 || i === days.length - 1) && <text x={L + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize={11} className="fill-ink-muted">{short(d.day)}</text>}
          </g>
        );
      })}
    </svg>
  );
}

export default async function AdminVisits() {
  const r = await withDb(db => visitReport(db));
  const tile = (label: string, value: number, sub?: string) => (
    <div className="card"><p className="text-sm text-ink-muted">{label}</p><p className="mt-1 text-2xl font-bold text-brand-900">{fmt(value)}</p>{sub && <p className="text-xs text-ink-muted">{sub}</p>}</div>
  );
  const ch = change(r.last30.visits, r.prev30.visits);
  const topSection = Math.max(1, ...r.sections.map(s => s.last30));
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Site visits</h1>
        <p className="text-ink-soft">Counted in the browser without cookies or IP addresses; crawlers are left out. A <strong>visit</strong> is one browser after 30 minutes away, a <strong>visitor</strong> one browser per day, a <strong>page view</strong> every public page opened. Dashboards and admin pages are not counted.{r.since && ` Counting since ${short(r.since)} ${r.since.slice(0, 4)}.`}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tile('Visits today', r.today.visits, `${fmt(r.today.visitors)} visitors · ${fmt(r.today.views)} page views`)}
        {tile('Yesterday', r.yesterday.visits, `${fmt(r.yesterday.visitors)} visitors · ${fmt(r.yesterday.views)} page views`)}
        {tile('Last 7 days', r.last7.visits, `${fmt(r.last7.visitors)} visitor-days · ${fmt(r.last7.views)} page views`)}
        {tile('Last 30 days', r.last30.visits, ch === null ? `${fmt(r.last30.views)} page views` : `${ch >= 0 ? '+' : ''}${ch}% on the 30 days before`)}
        {tile('All-time visits', r.total, 'shown on the home page and in the footer')}
        {tile('All-time page views', r.views)}
        {r.bestDay && tile('Busiest day', r.bestDay.visits, short(r.bestDay.day) + ' ' + r.bestDay.day.slice(0, 4))}
      </div>
      <section className="card space-y-2">
        <h2 className="text-lg font-bold">Visits per day (last 30 days)</h2>
        <DailyChart days={r.days} />
        <details>
          <summary className="cursor-pointer text-sm text-brand-700">Show as a table</summary>
          <div className="relative mt-2 overflow-x-auto"><table className="table">
            <thead><tr><th scope="col">Day</th><th scope="col">Visits</th><th scope="col">Visitors</th><th scope="col">Page views</th></tr></thead>
            <tbody>{[...r.days].reverse().map(d => <tr key={d.day}><td>{short(d.day)}</td><td>{fmt(d.visits)}</td><td>{fmt(d.visitors)}</td><td>{fmt(d.views)}</td></tr>)}</tbody>
          </table></div>
        </details>
      </section>
      <section className="card space-y-3">
        <h2 className="text-lg font-bold">Most viewed sections</h2>
        {r.sections.length ? (
          <div className="relative overflow-x-auto"><table className="table">
            <thead><tr><th scope="col">Section</th><th scope="col">Page views, last 30 days</th><th scope="col">All time</th></tr></thead>
            <tbody>{r.sections.map(s => (
              <tr key={s.section}>
                <td>{s.label}</td>
                <td><div className="flex items-center gap-2"><span className="inline-block h-2 rounded-r bg-maroon-600" style={{ width: `${Math.max(2, (s.last30 / topSection) * 160)}px` }} aria-hidden="true" />{fmt(s.last30)}</div></td>
                <td>{fmt(s.total)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <p className="text-ink-soft">Page views by section start counting from this update.</p>}
      </section>
    </div>
  );
}
