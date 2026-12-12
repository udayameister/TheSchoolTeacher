import type { NextRequest } from 'next/server';
import { fail, guard, isResponse, json, readJson } from '@/lib/server/http';
import { withDb } from '@/lib/server/db';
import { reviewEvent } from '@/lib/server/events';
import { appUrl, emailLayout, sendMail } from '@/lib/server/mailer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Admin moderation of event listings: { id, action: publish | reject | waive | unpublish, note? }. */
export async function POST(req: NextRequest) {
  const g = await guard(req, { roles: ['platform_admin'] });
  if (isResponse(g)) return g;
  const b = await readJson<Record<string, unknown>>(req, 4_000);
  if (!b) return fail('Invalid request.');
  const r = await withDb(db => {
    const res = reviewEvent(db, g.user!, b);
    return { ...res, to: res.event ? db.users.find(u => u.id === res.event!.createdBy) : undefined };
  });
  if (r.error || !r.event) return fail(r.error || 'Failed.');
  // Tell the organiser when the listing goes live or is not approved.
  if (r.to && (b.action === 'publish' || b.action === 'reject')) {
    const live = b.action === 'publish';
    const { html, text } = emailLayout({
      heading: live ? 'Your event is now listed' : 'Your event listing was not approved',
      paragraphs: [`Hello ${r.to.name},`, live ? `"${r.event.title}" is now on TheSchoolTeacher.` : `We could not publish "${r.event.title}". Reason: ${r.event.reviewNote}`, live ? '' : 'You can edit the listing and send it again. If you paid for it, write to us for a refund.'].filter(Boolean),
      button: { label: live ? 'View the listing' : 'Edit the listing', url: `${appUrl()}${live ? `/events/${r.event.id}` : '/events/mine'}` },
    });
    await sendMail({ to: r.to.email, subject: live ? `Listed: ${r.event.title}` : `Not approved: ${r.event.title}`, text, html, kind: 'event' });
  }
  return json({ ok: true, status: r.event.status });
}
