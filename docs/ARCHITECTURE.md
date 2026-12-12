# Architecture

## Stack
Next.js 15 (App Router) · React 19 · TypeScript strict · Tailwind 3 · lucide-react · mysql2 · nodemailer.
Fonts are self-hosted from `@fontsource` (Noto Sans + Noto Sans Devanagari, three weights each), so no
request goes to Google Fonts and Hindi renders on every phone.

## Data
- `lib/server/persist.ts` + `lib/server/tables.ts`: in MySQL every kind of record has its own table, one row per
  record: `tst_users`, `tst_schools`, `tst_jobs`, `tst_applications`, `tst_interviews`, `tst_offers`,
  `tst_master_data`, `tst_audit_log`, `tst_import_items` … (29 tables). Each row has the record's `id`, readable
  and indexed columns (email, school, job, stage, status, dates …, for browsing and SQL reports), the full
  record as JSON in `data` (what the app reads), `seq` (insertion order) and `row_updated_at`. Saving writes
  only the rows that changed, in one transaction; `tst_meta.version` tells other processes to reload. Files are
  in `tst_blobs`, the UDISE+ directory in `tst_udise`. Without `DB_HOST` the same data lives in `./data/db.json`.
- Upgrade from the first layout (each collection as one JSON value in `tst_kv`): the first start moves every
  record into the tables automatically and keeps the old values in `tst_kv` as `backup-main:*` (safe to delete
  once you are happy). `tst_settings.storage_layout` records when it happened.
- `npm test` runs on the file store; `TST_TEST_DB=1 DB_HOST=… DB_NAME=<empty test database> npm test` runs the
  same tests against MySQL / MariaDB.
- `lib/server/db.ts`: `withDb(fn)` runs one operation at a time (in-process queue + MySQL `GET_LOCK`),
  gives typed collections (`users`, `sessions`, `tokens`, `otp`, `outbox`, `audit`, `master`, …) and
  saves only what changed. **Never call `withDb` inside another `withDb` callback** (it would wait for itself).
- Business data never goes to `localStorage`. Pages read on the server; the browser changes data only
  through `/api/*` routes.

## Security
- Passwords: PBKDF2-HMAC-SHA256, 600,000 iterations, 16-byte salt; hashes are upgraded at sign-in when
  the iteration count rises.
- Sessions: random 256-bit token in an httpOnly, SameSite=Lax, Secure (on https) cookie `tst_session`;
  only its SHA-256 digest is stored. 30 days ("keep me signed in") or 12 hours. A password change or a
  suspension signs out every device.
- Every API route starts with `guard(req, { roles, limit })` (`lib/server/http.ts`): CSRF check (same
  origin via `Origin` / `Sec-Fetch-Site`, JSON-only bodies), server-side role check, optional per-IP rate
  limit. Console pages use `requireRole()` in their layouts.
- Email codes: 6 digits, 10 minutes, single use, 5 tries, HMAC-stored, resend wait, per-address and
  per-IP limits, decoys for unknown addresses. Administrators: password + email code once email works.
- Audit log of sign-ins, registrations, password changes, suspensions, master-data edits and imports;
  filterable, CSV export (with formula-injection protection).

## Email
`lib/server/mailer.ts`: SMTP (with the other-port fallback) or the Brevo / Resend API (`EMAIL_API`).
Every message is recorded in the outbox; temporary failures are retried with back-off (1, 5, 30, 120,
720 min, 5 attempts); codes and private links are never stored. Bulk mail (`list`) carries a signed
unsubscribe link and RFC 8058 `List-Unsubscribe` headers, and is not sent to unsubscribed addresses.

## Master data
`lib/masterData/kinds.ts` is the registry of every admin-editable list and its extra fields; the admin
editor (`components/admin/MasterEditor.tsx`) and the server validation (`lib/server/masterData.ts`) are
generated from it. `lib/masterData/seed.ts` adds missing seed items only (never overwrites edits); items
are deactivated, never deleted. CSV import is all-or-nothing.

## i18n
`messages/en.json` and `messages/hi.json` with identical keys (a test enforces it). The language comes
from the `tst_lang` cookie, else the browser's `Accept-Language`. To add Tamil, Telugu, etc.: add the
code in `lib/i18n/config.ts`, add `messages/<code>.json`, and import it in `lib/i18n/translate.ts`.
Master-data items carry `nameHi`; more name columns can be added the same way. The admin console is
English-only by design.

## Reused from AcadeXMatch
| TheSchoolTeacher file | Came from (udayameister/acadexmatch) | Changes |
|---|---|---|
| `lib/server/persist.ts` | `lib/server/persist.ts` | `tst_` tables, configurable data dir, no job reporting table / legacy migration |
| `lib/server/db.ts` | `lib/server/db.ts` (`withDb`, lock, seed) | typed collections instead of the client-side StorageService + RPC |
| `lib/server/security.ts` | `lib/server/security.ts` | PBKDF2-SHA256 (spec) instead of scrypt; added password policy, `sign()`, `maskIp()` |
| `lib/server/auth.ts` | sessions in `lib/server/db.ts`, tokens in `lib/server/mailer.ts` | framework-free, testable |
| `lib/server/otp.ts` | `lib/server/otp.ts` | email channel; sender injectable (SMS-ready) |
| `lib/server/oidc.ts`, `app/api/auth/google/*` | `lib/server/oidc.ts`, `app/api/auth/oauth/[provider]/*` | Google only |
| `lib/server/mailer.ts` | `lib/server/mailer.ts` | outbox retries, unsubscribe links, new brand |
| `lib/server/http.ts` | `lib/server/auth.ts` (`sameOrigin`, cookies) | one `guard()` for CSRF + roles + limits |
| `next.config.mjs`, `app/robots.ts` | same files | private-route list for this product |
| `env-settings-example.txt` | same file | rewritten for this product |

## Phase 2: Candidate core
- **Vacancy model** (`types/index.ts` `Job`): school vacancies and government notices share one model;
  `applyMode` is `platform` (apply here) or `external` ("Apply on official site" + track it). A vacancy is
  public only when published and either a government notice or from a *verified* school (`lib/server/catalog.ts`).
- **Search** (`lib/jobs/filters.ts`, `app/jobs/page.tsx`): readable URLs with master-data codes
  (`/jobs?board=CBSE&post=PGT&state=AP`), full-text over title, school, place and the English/Hindi names of
  every linked item, facet counts that ignore their own filter, salary / closing-date / distance filters
  ("Near me" uses the browser's location against the school's coordinates), six sort orders. The filter form
  is a plain GET form, so it works without JavaScript.
- **Job page** (`app/jobs/[id]`): server-rendered with schema.org `JobPosting`, apply panel, save, track,
  WhatsApp share, and "Why this match?".
- **Match score** (`lib/jobs/match.ts`): six weighted parts from Master data → Match-score weights; capped at
  `MANDATORY_CAP` when a required qualification or TET is missing or expired; reasons are i18n keys. Shown only
  when the candidate gave matching consent.
- **Profile** (`lib/server/profile.ts`): every field cleaned on the server; unknown master-data ids dropped;
  completeness meter; child-safety section (police verification, dated self-declaration); discoverable toggle
  (needs matching consent).
- **Documents** (`lib/server/documents.ts`, `lib/server/scan.ts`): magic-byte type check, size limits, PDF
  script/embedded-file check, optional ClamAV, served only via 15-minute signed URLs **and** a session that may
  see them (owner, admin, or staff of a school the candidate applied to).
- **Applications** (`lib/server/applications.ts`): open + platform + one per vacancy + required screening
  answers + minimum profile; withdraw only while Applied/Screening; applying also adds the vacancy to the tracker.
- **Tracker** (`lib/server/tracker.ts`): this site's vacancies and jobs from other sites, by last date.
- **Job alerts** (`lib/server/alerts.ts`, `instrumentation.ts`): up to 10, instant / daily / weekly, each vacancy
  sent once, first run silent, emails on the `alerts` list with unsubscribe; run every 10 minutes inside the server.
- **DPDP** (`lib/server/privacy.ts`, `/account#privacy`): download my data (JSON), withdraw/give matching
  consent, email preferences, erase account (documents deleted, audit entries anonymised).
- **Sample data**: `npm run seed:demo` (local file store only) + `TST_SHOW_DEMO=1`; `-- --clear` removes it.

Not in Phase 2 (still to schedule): CV import, resume checker and builder (spec §4.3), interview booking and
demo-video links (Phase 4), interview preparation (§4.10), offer letters (Phase 4).

| Phase 2 file | Came from AcadeXMatch | Changes |
|---|---|---|
| `lib/server/alerts.ts` | `lib/server/jobAlerts.ts` | school filters, mailing-list unsubscribe, testable `collectDue` |
| `app/api/candidate/documents`, `lib/server/documents.ts` | `app/api/documents/route.ts`, `lib/documents.ts` | signed URLs, scan hook, school-specific categories |
| `lib/jobs/filters.ts` | idea of `lib/jobFilter.ts` | rewritten for school facets, distance and Hindi search |

## Phase 3: School core
- **Registration** (`lib/server/schools.ts`, `/school/register`): UDISE+ code (11 digits, checked against the
  imported directory and the state's UDISE+ prefix as a warning), management type, boards with affiliation
  numbers, location (optional map point for "near me"), official email (confirmation link sent when it differs
  from the account email) and phone. A code already used by another school is refused.
- **School groups / trusts**: the first school can be registered as a group; the group administrator then adds
  branches (each with its own UDISE+ code, verified separately) and switches between them in the school console.
- **Verification** (`/admin/schools`): pending / verified / rejected tabs with directory match, prefix warning,
  duplicate codes, contact and account details. Rejecting needs a reason, which is emailed; a rejected school that
  saves its details goes back to pending. Verified schools have their identity fields locked. Rejecting or
  un-verifying closes the school's published vacancies.
- **UDISE+ directory** (`lib/server/udise.ts`, `/admin/udise`): CSV import into table `tst_udise` (or
  `data/udise.json`); never public. Pattern from AcadeXMatch's AISHE directory.
- **Public school page** (`/schools/[slug]`, `/schools`): verified schools only; about, boards with affiliation
  numbers, classes, streams, medium, facilities, photos (up to 8, public only after verification), map link,
  open vacancies and schema.org `School` (a kind of `EducationalOrganization`) data. Added to the sitemap.
- **Vacancies** (`lib/server/jobPosting.ts`, `/school/jobs`): full form (post, subjects, classes, streams,
  employment type, posts, last date, eligibility incl. accepted TETs, pay as range / CPC level / state scale /
  hidden, benefits, up to 10 screening questions with an expected answer, premium option). Location, boards and
  management come from the school. Drafts while pending; publish only when verified; close / reopen / duplicate;
  delete only drafts without applications; view and applicant counts. Publishing triggers instant job alerts.
- **Applicant pipeline** (`lib/server/pipeline.ts`, `/school/applicants`): board (kanban) and list views, filters by
  vacancy / stage / name, single and bulk moves through a "Move to" menu (keyboard- and screen-reader-friendly
  instead of drag-and-drop). Candidates are emailed on Shortlisted, Demo / interview and Not selected.
- **Applicant dossier** (`/school/applicants/[id]`): contact, screening answers with flags, full profile incl.
  child-safety status, documents (signed links), match explanation (only with the candidate's matching consent),
  history and internal notes. Each view is written to the audit log. A withdrawn application hides contact
  details and documents and can no longer be moved.
- Access: every school route checks `canManageSchool` / `managedSchools` on the server.

Deferred to Phase 4 as planned: staff accounts with roles (HR, Principal, panel members), interviews and demo
slots, panel scoring, offer letters, talent search, reports. Subscription gating of posting comes in Phase 5.

## Phase 4: Hiring tools
- **Team and roles** (`lib/server/team.ts`, `/school/team`, `/join`): the school administrator invites staff by
  email with a role: Principal, HR / office, Coordinator or Panel member only. The invitation link (7 days,
  one use, only its digest stored) is also shown to the administrator so it can be shared while email is not
  set up. Accepting creates a verified `school_staff` account (a candidate's email cannot be turned into staff).
  `can(user, perm)` decides access on the server; API routes, pages (`requireSchoolPerm`) and the console tabs
  use it. Panel-only staff see just the applicants of vacancies whose panel they sit on. Removing a member ends
  their sessions and takes them off every panel.
- **Interviews and demo classes** (`lib/server/interviews.ts`, `/school/interviews`, `/candidate/interviews`):
  slots per vacancy (in person, Google Meet, Teams, phone; capacity per slot; times entered in IST, stored UTC).
  Staff invite applicants from the pipeline (bulk "Invite to interview / demo", with demo topic and class); the
  application moves to "Demo / interview". Candidates book, change or cancel up to 2 hours before, download an
  .ics (`/api/interviews/[id]/ics`, reminders built in) and can add a demo-video link (https). Reminder emails
  1 day and 1 hour before run from the scheduler (`runInterviewReminders`). Deleting a booked slot emails the
  candidate to rebook. Adapted from AcadeXMatch `components/InterviewScheduleModal.tsx`, `lib/ics.ts`.
- **Selection panel** (`lib/server/panel.ts`, `/school/jobs/[id]/panel`, dossier): a panel per vacancy from the
  team, each with a panel role. Members give marks 0–10 per admin-editable dimension; the weighted total
  (weights normalised, snapshot kept with the score) is out of 100. Members see only their own scores;
  Principal, HR and the administrator see all scores and the ranking (average of totals). The audit log records
  that a score was saved, never the marks or comments. Adapted from AcadeXMatch
  `components/SelectionCommitteeModal.tsx` (which stored scores in the browser) and `lib/scoring.ts`.
- **Offer letters** (`lib/offerLetter.ts`, `lib/server/offers.ts`, `/school/offers`, `/candidate/offers`): a
  template with merge fields and a signatory per school; issue from the dossier with a preview; the letter is
  frozen at issue time. One open offer per application. The candidate reads (printable page) and accepts or
  declines with a note by the answer-by date; the school is emailed. The school can withdraw an unanswered
  offer. Adapted from AcadeXMatch `lib/offerLetter.ts`, `components/OfferModal.tsx`, `app/offer/[id]`.
- **Talent search** (`lib/server/talent.ts`, `/school/talent`): only candidates with a discoverable profile and
  matching consent; filters by subject, class level, valid TET, qualification, medium, state / district (home or
  preferred) and experience. No contact details, phone, salary or documents. Invite to an open vacancy (once per
  vacancy, never after applying, 100 per school per day); candidates can unsubscribe from the "invites" list.
  Searches and invitations are audited. Adapted from AcadeXMatch `app/api/talent/route.ts`.
- **Reports** (`lib/server/reports.ts`, `/school/reports`): funnel (reached each stage or later), time to hire
  (median and average), offers, interviews and a by-vacancy table for 30 / 90 / 365 days or all time; CSV of
  vacancies and of applications (no contact details). Adapted from AcadeXMatch `app/institute/reports`.
- **Data rights**: the candidate's export now includes interviews, offers and invitations; erasure removes them,
  the panel scores and notes about their applications.

## Job import (brought forward from Phase 6)
- **Sources** (`/admin/imports/sources`, `lib/server/importer.ts`): official recruitment pages, schools' careers
  pages and RSS / Atom feeds, each with an employer name, optional state and a check interval. Suggested
  official sources (NVS, KVS, CBSE, AWES, TN TRB, BPSC, AP DSC; `lib/importSuggestions.ts`) are added switched
  off and marked VERIFY.
- **Reading** (`lib/server/importFetch.ts`): identifies itself as `TheSchoolTeacherBot` (explained at `/bot`),
  obeys robots.txt, reads only http(s) on ports 80/443, refuses private / local network addresses (also after
  redirects), 20 s timeout, 3 MB limit. The scheduler reads due sources, 5 per 10-minute tick
  (`TST_DISABLE_IMPORTS=1` turns this off); "Run now" reads one at once.
- **Parsing** (`lib/importParse.ts`): links on HTML pages and items of feeds; keeps those that look like teacher
  vacancies / recruitment notices (English, Hindi and post acronyms; results, admit cards and tenders are
  dropped; careers pages keep any job on the same site). Finds a likely last date and post codes. Only the link,
  its text and a few words around it are stored, de-duplicated by link + title; links already used by a listing
  are marked duplicates.
- **Review** (`/admin/imports`): new / published / duplicate / rejected, bulk reject. "Create listing" opens a
  prefilled form (`/admin/listings/new`) where the admin checks the original and writes the summary.
- **Listings** (`/admin/listings`): job kinds `government` (official notice) and `external` (a school's own
  site), always "Apply on official site", with the source shown and a disclaimer that TheSchoolTeacher is not the
  recruiter. They appear in search (type filter "Government notices" / "Other school sites"), alerts and SEO like
  other vacancies, and can be closed or reopened.
- Commercial job portals are deliberately not supported as sources (their terms forbid automated reading).

## Profiles, resume and career tools

- **Teacher profile** (`types` CandidateProfile, `lib/server/profile.ts`): adds languages spoken, skills, awards, training,
  availability, links (http/https only) and a "what you did there" text per job. Completeness counts skills/training and
  availability. The photo is the latest image in the "photo" document category (`photoUrlOf`, signed short-lived link).
- **School profile**: year established, students, teachers (ratio shown), staff benefits (master list "benefits"),
  "why teachers should join us", achievements and social links; shown on the public school page and in its JSON-LD.
- **Resume builder** (`/candidate/resume`): `lib/server/resume.ts` builds a `ResumeData` from the profile (no invented
  content; empty sections are left out), in English or Hindi. Three templates (`components/candidate/ResumeSheet.tsx`);
  Print / Save as PDF uses print CSS; the Word file (`/api/candidate/resume/docx`) is written by `lib/server/resumeDocx.ts`
  with the in-house ZIP writer (`lib/server/zip.ts`, adapted from AcadeXMatch): one column, standard Word styles, no photo.
- **Resume checker and CV import** (`/candidate/resume/check`): `lib/server/cvExtract.ts` (from AcadeXMatch; PDF via
  `unpdf`, DOCX via the ZIP reader, TXT) reads an upload in memory and never stores it. `lib/cvParse.ts` turns the text
  into suggestions using master data names, codes and the admin-editable `aliases` meta (plus class ranges such as
  "Classes VI–X" → school levels). `lib/resumeCheck.ts` scores 12 weighted checks with tips (keys `checker.*`) and can
  compare with a saved / applied vacancy. The candidate ticks what to add; `mergeImport` never duplicates entries and the
  result goes through `cleanProfile`.
- **Career tools** (public, `/career`): interview and demo-class preparation with a 5E lesson-plan maker
  (`lib/content/interviewPrep.ts`), TET corner (TET list from master data, CTET pattern, original practice quiz in
  `lib/content/tetPractice.ts`), salary insights (`lib/server/careerInsights.ts`: quartiles of stated pay in vacancies of
  the last 12 months, shown only with ≥3 vacancies per post; pay levels from master data; a gross-pay estimator where the
  reader enters DA/HRA rates). Content files carry English and Hindi; a test checks both are present.

## Money (Phase 5)
Everything priced is data: category prices are master data (`schoolCategories`, meta `annualPrice`, `management`,
`upToClass`, `minBranches`); period, grace days, GST, seller details, invoice prefix, launch offer, event-listing
price and contribution limits are admin settings (`tst_settings` → billing). Nothing in code is a price.

- `lib/server/billing.ts` — pure rules: a school's category (admin override → group size → management type →
  smallest "up to class"), `schoolAccess` (paid → grace unless ended → not enforced → not verified → launch offer →
  free category → none/expired), GST quote (CGST+SGST inside the seller's state, IGST otherwise, none without a
  GSTIN), invoice numbers per Indian financial year, `activate` / `revoke`.
- `lib/server/payments.ts` — Razorpay (adapted from AcadeXMatch): server-priced orders, checkout and webhook
  HMAC checks, idempotent `completePayment`, refunds (Razorpay or recorded manually; "end access" sets
  `subscription.ended`, skipping grace), offline payments with GST split out of the total, hourly
  reconciliation of open orders and renewal reminders 30/7/1/0 days ahead (instrumentation.ts).
- Gating: publishing a vacancy (`saveJob`, `setJobStatus`) and talent search/invites need `schoolAccess.allowed`.
  Already published vacancies are never taken down.
- Events (`lib/server/events.ts`): anyone signed in can list a workshop or training; free or paid per settings,
  admin review before publishing, public `/events` with schema.org Event JSON-LD.
- Pages: `/school/billing`, `/invoice/[id]` (printable GST invoice / receipt), `/account` (my payments),
  `/events`, `/events/mine`; admin `/admin/billing`, `/admin/payments` (ledger, CSV, refunds, offline payments,
  reconcile), `/admin/events`, category override under `/admin/schools`.
- Tables: `tst_payments`, `tst_events`, `tst_billing_reminders`. Tests: `tests/money.test.ts` runs against a
  local mock of the Razorpay API.

## Next phases
Done: 1 Foundation · 2 Candidate core · 3 School core · 4 Hiring tools · 5 Money. Next: 6 Government notices & growth · 7 Hardening
(see the build prompt). AcadeXMatch modules earmarked for reuse: resume parser/checker/builder, ATS
pipeline, interview slots + ICS, selection committee, offer letters, events, payments (Razorpay),
crawler + notice parser, help bot, SEO helpers.
