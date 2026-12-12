import type { SchoolEvent } from '@/types';
import { LOCALE_TAGS, type Locale } from '@/lib/i18n/config';

/** "12 Dec 2026" or "12 – 14 Dec 2026", with the start time when given. */
export function eventWhen(e: Pick<SchoolEvent, 'startDate' | 'endDate' | 'startTime'>, locale: Locale): string {
  const f = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(LOCALE_TAGS[locale], { timeZone: 'UTC', ...o });
  const full = { day: 'numeric', month: 'short', year: 'numeric' } as const;
  const range = e.startDate === e.endDate ? f(e.startDate, full) : `${f(e.startDate, { day: 'numeric', month: 'short' })} – ${f(e.endDate, full)}`;
  return e.startTime ? `${range}, ${e.startTime}` : range;
}
