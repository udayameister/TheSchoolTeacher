'use client';
import { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import { useI18n } from '@/lib/i18n/client';
import { VISITS_EVENT, type VisitNumbers } from '@/components/VisitTracker';

/** Total and today's visits. Counting is done by <VisitTracker> in the root layout; this only shows the numbers. */
export default function VisitCounter({ className = '', variant = 'pill' }: { className?: string; variant?: 'pill' | 'footer' }) {
  const { t } = useI18n();
  const [s, setS] = useState<VisitNumbers | null>(null);
  useEffect(() => {
    let live = true;
    const on = (e: Event) => { const d = (e as CustomEvent<VisitNumbers>).detail; if (live && d) setS(d); };
    window.addEventListener(VISITS_EVENT, on);
    if (window.__tstVisits) setS(window.__tstVisits);
    // Fallback if the tracker's answer is slow or blocked.
    const timer = setTimeout(() => {
      if (window.__tstVisits) return;
      fetch('/api/visits', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(d => { if (live && d && typeof d.total === 'number') setS(d); }).catch(() => undefined);
    }, 2500);
    return () => { live = false; clearTimeout(timer); window.removeEventListener(VISITS_EVENT, on); };
  }, []);
  const fmt = (n: number) => n.toLocaleString('en-IN');
  if (variant === 'footer') {
    return (
      <span className={`inline-flex items-center gap-1.5 ${className}`} aria-live="polite">
        <Eye size={14} aria-hidden="true" />
        {s ? <span>{fmt(s.total)} {t('home.visitsTotal')} · {fmt(s.today)} {t('home.visitsToday')}</span> : <span>{t('home.visitsLoading')}</span>}
      </span>
    );
  }
  return (
    <p className={`inline-flex min-h-[36px] items-center gap-2 rounded-full border border-maroon-200 bg-white/80 px-4 py-1.5 text-sm text-ink shadow-sm backdrop-blur ${className}`} aria-live="polite">
      <Eye size={16} className="text-maroon-600" aria-hidden="true" />
      {s ? <span><strong>{fmt(s.total)}</strong> {t('home.visitsTotal')}<span className="mx-2 text-maroon-300" aria-hidden="true">•</span><strong>{fmt(s.today)}</strong> {t('home.visitsToday')}</span>
        : <span className="text-ink-muted">{t('home.visitsLoading')}</span>}
    </p>
  );
}
