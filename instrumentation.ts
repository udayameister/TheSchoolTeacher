/*
 * Background jobs inside the web server (GoDaddy Node.js hosting has no separate cron):
 * job alerts, interview reminders, the job importer (sources that are due) and email retries every 10 minutes;
 * every hour, open Razorpay orders are checked and subscription renewal reminders are sent.
 * TST_DISABLE_IMPORTS=1 turns off only the importer. TST_DISABLE_SCHEDULER=1 turns this off
 * (e.g. when an external cron calls the admin endpoints instead).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.TST_DISABLE_SCHEDULER === '1') return;
  const g = globalThis as unknown as { __tstScheduler?: boolean };
  if (g.__tstScheduler) return;
  g.__tstScheduler = true;
  const { runJobAlerts } = await import('./lib/server/alerts');
  const { retryDueMail } = await import('./lib/server/mailer');
  const { runInterviewReminders } = await import('./lib/server/hiringEmails');
  const { runDueImports } = await import('./lib/server/importer');
  const { reconcilePayments, sendRenewalReminders } = await import('./lib/server/payments');
  let n = 0;
  const tick = async () => {
    try { await runJobAlerts(); } catch (e) { console.error('[TheSchoolTeacher] Job alerts failed:', (e as Error).message); }
    try { await runInterviewReminders(); } catch (e) { console.error('[TheSchoolTeacher] Interview reminders failed:', (e as Error).message); }
    try { await runDueImports(); } catch (e) { console.error('[TheSchoolTeacher] Job import failed:', (e as Error).message); }
    try { await retryDueMail(); } catch (e) { console.error('[TheSchoolTeacher] Email retry failed:', (e as Error).message); }
    if (n++ % 6 === 0) {
      try { await reconcilePayments(); } catch (e) { console.error('[TheSchoolTeacher] Payment check failed:', (e as Error).message); }
      try { await sendRenewalReminders(); } catch (e) { console.error('[TheSchoolTeacher] Renewal reminders failed:', (e as Error).message); }
    }
  };
  setTimeout(tick, 60_000);
  setInterval(tick, 10 * 60_000);
}
