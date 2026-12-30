# Bandeja — handover to Claude Code on your machine

Everything needed to carry on locally, as of 3 November 2026.
Read this first; `CLAUDE.md` holds the standing ground rules.

---

## What you actually gain by moving

The Catalyst MCP connector is **not** the gain — it worked in the cloud session
too, and every table, column, permission grant and log read so far was done
through it. It will keep working locally.

The gain is the **Catalyst CLI**, which cannot run in a cloud sandbox:

| | Cloud session | Your machine |
|---|---|---|
| Catalyst MCP connector (tables, permissions, logs) | ✅ | ✅ |
| `catalyst login` | ❌ interactive, needs a human | ✅ |
| `catalyst serve` — run the whole stack locally | ❌ | ✅ |
| `catalyst deploy` — ship client + function in one command | ❌ | ✅ |
| `npm install` | ❌ registry unreachable | ✅ |
| Tests against the **real** SDK instead of a fake | ❌ | ✅ |

Concretely: today every change ends with me building a zip and you uploading it
twice through the console. After the move that becomes `catalyst deploy`.

---

## Setting up, once

```bash
npm i -g zcatalyst-cli          # the CLI
catalyst login                  # interactive — must be you, not Claude
catalyst init                   # pick the EU DC, project YLP-Academy-Manager
```

**Let `catalyst init` create the project skeleton and `catalyst.json`.** Do not
hand-write them — that is a standing rule in `CLAUDE.md` and it exists because
model knowledge of Catalyst is thin and stale. Then copy the files from this
package into the folders the CLI made:

| From this package | Goes to |
|---|---|
| `client/index.html`, `client/admin.html`, `client/client-package.json` | the Slate/client folder |
| `client/.catalyst/slate-config.toml` | same folder, if the CLI did not make one |
| `functions/api/*` | the Advanced I/O function folder |
| `tests/`, `docs/`, `manual/`, `CLAUDE.md`, `HANDOVER.md` | repo root |

Then `cd` into the function folder and `npm install` — the console zip upload
never installed dependencies, which is why the function had to be created from
the *Default Template with Catalyst SDK*. Locally that constraint disappears.

Put the repo under git before the first deploy. There is no version history of
any of this work right now; that is the single biggest risk in the project.

---

## Running it

```bash
catalyst serve                  # whole stack, local
cd tests && node run-all.js     # 92 tests, ~40s
```

The test suites need Playwright for the browser ones:
`npm i -D playwright && npx playwright install chromium`.
Set `CHROMIUM=/path/to/chrome` to point at a browser you already have.

---

## What is live right now

Development environment only. Nothing has been promoted to Production.

- Org `20105401867`, project `YLP-Academy-Manager` id `5361000000043001`, EU DC
- Development ZAID `30047977891` — **this differs in Production**, and it is
  hardcoded at the top of `functions/api/index.js`. Change it when you promote,
  or the app will authenticate against the wrong environment.
- Function URL ends in `/server/api/execute` — the `/execute` suffix is required
- 13 Data Store tables; IDs and the three non-obvious Data Store behaviours are
  in `docs/catalyst-schema.md`
- App User permissions are **revoked on every table**. The function is the only
  path to data. Do not re-grant them: that is the tenant isolation boundary.
- Seeded: The Hyve `5361000000046783`, Costa Padel Academy `5361000000052258`,
  a PlatformAdmins row for `info@youlovepadel.pt`

**The deployed build is older than this package.** The branding, the mobile
navigation, the setup checklist, the roster paste, player search, feedback,
Move to… and drag-to-reschedule are all in these files and none of them are
deployed. First local `catalyst deploy` ships the lot.

---

## Branding

**Bandeja · by YLP Solutions.** Palette and type are the app's existing ones,
formalised; the full kit (lockups, mark at every size, colour rules, type scale)
is an artifact on claude.ai — search your artifacts for "Bandeja Brand Kit".

The mark is inline SVG in both HTML files and in the favicon data URI. Geometry,
on a `0 0 120 100` viewBox:

```
<circle cx="60" cy="38" r="21"/>
<path d="M14 44 Q60 90 106 44" stroke-width="12" stroke-linecap="round" fill="none"/>
```

At 40px and below the ball and stroke thicken (`r=22/sw=13`, then `r=24/sw=15`)
so it holds together. An earlier, thinner version read as a smiley face; if you
ever redraw it, check it at 16px before anything else.

Two things not yet done: **YLP Solutions should be a registered trade name**
before it appears on an invoice or a contract, and nobody has checked
`bandeja.pt` / `bandeja.app` or the INPI register for the name.

---

## Good to know about the code

`CLAUDE.md` was brought in line with the code in December 2026: there is no
`matching-engine.js`, `repository.js`, `setup.js` or `schema.sql`. The matching
logic is inline in `client/index.html` (`canSchedule`, `fit`, `formable`,
`freeStarts`). `DAY_START`, `DAY_END` and `ROW` there are still constants
(08:00–22:00 grid); an academy running 07:00 classes will need them moved.

---

## Done since this handover was written

- **Phone tables.** The waiting list and Classes list render as one card per
  row under 768px (`table.stack`), the table above.
- **Sign-in gate.** `index.html` shows nothing of the planner until the API has
  confirmed who you are and returned an academy: a splash, the sign-in box, or
  a one-sentence refusal (no academy, suspended, cannot connect).
- **One sign-in, for the console too.** The console (`/admin/`, file
  `client/admin/index.html`; the old `/admin.html` forwards there) has no login of its own.
  Signed out it redirects to `/?next=admin`; after sign-in the planner sends
  operators back to the console. Non-operators who open `/admin/` are sent
  to the planner. The server's 403 on `admin/*` is still what keeps them out.
- **Four languages, chosen per academy.** Portuguese (default), Spanish,
  French, English. The operator picks it when creating an academy and can
  change it under Edit. Every string goes through `t()` in `index.html`;
  `tests/unit/i18n.js` fails if any string lacks a translation. Before sign-in
  the browser's language is used, with a switcher at the bottom of the page.
  The operator console itself is English only.
- **First-login tour.** Six steps, shown once per person, recorded on the
  server; replay from Manage → Academy → Show the tour again.
- **Manual regenerated with Bandeja branding** — `node manual/shots.js` then
  `python3 manual/build.py` → `manual/Bandeja-Guide.pdf` (English; set
  `LANG_UI=pt` for Portuguese screenshots — the text of the guide is English).

Language and tour progress live in `Academies.Settings` under keys the server
protects (`language`, `tutorialDone`) — no schema change was needed. See
`docs/catalyst-schema.md`.

Deployed to Development on 19 Nov 2026 and confirmed working: sign-in, the
redirect after login, and the operator console. Slate app `padel-planner-slate`
is served at https://padel-planner-slate-cfmfcikl.onslate.eu/ (upload-type,
not linked to Git).

Added 19 Nov 2026: roles enforced on the server (coach and viewer are
read-only), a feedback inbox in the console, an `AuditLog` table with an
Activity view per academy, Open planner for operators, Resend invitation, and
a sign-out button in the planner header.

Added 24 Nov 2026: coaches linked to sign-in emails see only their own
classes; players carry under-18, guardian and consent (stamped by the server,
logged, warned about in Manage). New columns on Coaches and Players — see
`docs/catalyst-schema.md`.

**Automatic deploys (26 Nov 2026).** `main` now exists on GitHub and every
push runs all suites on GitHub Actions; green pushes to `main` deploy the
function and the Slate app once Catalyst is connected — a one-time step on a
computer, in `docs/DEPLOY.md`. Make `main` the default branch in the
repository settings.

**Performance pass (29 Nov 2026).** Opening is one call (`boot`); the
30-second refresh asks only for `Academies.Revision` and reloads when it
moved; identity lookups run in parallel; class rosters, coach clubs and
request windows are written in one batch each; the sign-in token is reused
for 4 minutes; the Zoho SDK loads deferred. Every request logs a `perf` line
with its time and query count.

**Home and guided setup (3 Dec 2026).** The planner opens on a Home
dashboard instead of the calendar; new academies get an interactive guided
setup (club → coach → players → first class → place a player) that points at
the real buttons and moves on when each step is done. Navigation has icons
and a Home tab; the header figures moved to Home. The Portuguese guide,
`manual/Bandeja-Guia.pdf`, covers all of this: `LANG_UI=pt node
manual/shots.js` then `python3 manual/build_pt.py`. The English
`Bandeja-Guide.pdf` has the same chapters: `node manual/shots.js` then
`python3 manual/build.py`. The same guide is
interactive inside the app, under Gerir › Visita guiada interativa, with the
PDF downloadable from there (`client/guia/`).

- **Dated sessions (December 2026).** The calendar shows real weeks (‹ › and
  back to today). Opening a class opens one dated session: the coach or office
  marks Here / No-show / Excused ("Everyone here" in one tap; coaches only in
  their own classes), can cancel just that day, and sees make-up guests.
  Make-up classes are owed per the academy rule, listed at the top of the
  waiting list with "Find a session" (free seat, level within tolerance, before
  expiry). Holidays and club closures are under Gerir › Dias fechados. Server:
  `sessions.js` (pure) plus the `attendance`, `closure`, `closure/delete`,
  `makeup/book|unbook|delete` endpoints. Three new tables, Development only.

- **Payments (December 2026).** A Payments tab (owners and coordinators only):
  month by month, "Create the fees" works out each player's fee from the
  classes they are in and the price list in the academy settings (or their
  own fee), "Mark paid" records method and day, one-off charges, waive, CSV
  export. Home flags overdue fees and a month not created yet. Server:
  `fees.js` (pure) plus `fees/generate`, `charge`, `charge/status`,
  `charge/delete`. New table `Charges` and column `Players.MonthlyFee`,
  Development only.

- **Player card and messages (December 2026).** Tap any player's name: their
  classes, a year of attendance, make-ups, payments (owners and coordinators),
  level history and coach notes; coaches write notes on their own players.
  "Tell the players" on a cancelled session or closed days, "Tell" on a booked
  make-up, 💬 reminders on overdue fees (with how to pay, set in Gerir ›
  Academia) and "Message" on a player write each message (to the guardian for
  a minor) and open it in WhatsApp, email or copy — sent from the academy's own
  phone, nothing sent by the server. Server: `player/history`, `note`,
  `note/delete`; level changes are recorded automatically. New table
  `PlayerNotes`, Development only.
- **Two people at once (December 2026).** Class saves merge instead of
  overwriting; seats, monthly fees and make-up bookings are checked again after
  writing; the function refuses incomplete records and other academies' rows;
  a make-up whose session the academy cancels gets its full time back; a class
  that fails to save no longer marks anyone as placed, and a shared name is
  asked about. No new tables or columns. `tests/unit/together.js`,
  `tests/browser/together.js`.
- **Privacy (December 2026).** Coaches and viewers are no longer sent prices,
  payment details or the owner's email, nor viewers the coaches' emails.
  Deleting an academy in the console deletes everything it has, after its name
  is typed; Catalyst logins stay and are removed in the Catalyst console. Old
  history goes after 24 months unless the academy chooses otherwise (Manage ›
  Academy). `tests/unit/privacy.js`, `tests/browser/privacy.js`.
- **Smaller fixes (December 2026).** Someone in two academies switches between
  them from the name at the top; unpaid fees never drop out of Payments,
  however old; long lists are read in a fixed order and the console reads only
  the newest 300 activity lines; "Undo" follows the language; the Portuguese
  guide covers attendance, messages, payments and the player card.
  `tests/unit/academies.js`, `tests/browser/switch.js`.
- **Court and coach hours (December 2026).** A club can say when the academy
  has its courts, and how many; a coach, when they work (Manage › Clubs /
  Coaches). Suggestions, "Move", and the class form's warnings follow them; the
  calendar stripes the hours without a court; classes left outside show on Home
  and are never changed. No hours means all week, as before. Uses
  `CourtAllocations`, until now unused, and the new table `CoachHours`
  (Development only): the function needs that table to load any academy.
  `tests/unit/hours.js`, `tests/browser/hours.js`.
- **Substitutes (December 2026).** Open a session › "Substitute coach" gives
  that day to another coach: free ones first, the others with the reason they
  cannot. The substitute sees the class and its players until a week after and
  can take attendance; the calendar, Home and the message to players name them.
  New table `Substitutions` (Development only): the function needs it to load
  any academy. `tests/unit/subs.js`, `tests/browser/subs.js`.
- **Coach hours (December 2026).** Manage › "Coach hours": hours and sessions
  per coach per month, substitutes counted, cancelled sessions out, CSV export.
  Changes made to classes before this version are not on record, so earlier
  dates use the class as it was when the function was updated. New table
  `ClassHistory` and column `Substitutions.CoachName` (Development only).
  `tests/unit/report.js`, `tests/browser/report.js`.
- **Trial classes (December 2026).** Waiting list › "New trial", or "Trial
  class" inside a session: books someone into one date, then asks whether they
  are joining and counts how many did in the last 12 months. New table `Trials`
  (Development only): the function needs it to load any academy.
  `tests/unit/trials.js`, `tests/browser/trials.js`.
- **Pausing a player (December 2026).** From the player card: first and last
  day away. Keeps the weekly seat, frees it for guests, no make-ups, fee by the
  days not paused (or whole, setting `pauseFee`). New table `Pauses`
  (Development only): the function needs it to load any academy.
  `tests/unit/pauses.js`, `tests/browser/pauses.js`.
- **Monthly summary (December 2026).** Manage › Monthly summary: one page,
  next to the month before, to print or export. New table `SeatHistory` and
  column `ClassHistory.Capacity` (Development only); the function needs both.
  Seats, joined and left are known only from the first day the function runs.
- **Small improvements (December 2026).** Undo for a deleted club, coach,
  player, class, request, charge, note or trial; the week stretches beyond
  08–22 when needed, up to midnight; "To my phone" saves a calendar file.
  Planner only: no change to the function or the database. The calendar file
  has not been opened on a real phone.

- **Payments management (December 2026).** Part payments, one payment over
  several charges, "Who owes" by family; class packs counted down from
  attendance; coach rates and payments in Coach hours. New tables
  `PartPayments`, `Packs`, `CoachRates`, `CoachPayments` (Development only):
  the function needs them to load any academy. Online payment is not built. `tests/unit/parts.js`,
  `packs.js`, `coachpay.js`; `tests/browser/parts.js`, `packs.js`.
- **Invoices through the academy's own app (December 2026).** The owner connects
  an invoicing app over MCP (Payments › Connect), chooses the VAT, and each
  payment gets its document there; undoing one issues a credit note. One app is
  known so far, InvoiceXpress (`APPS` in `invoicing.js`). New files
  `functions/api/invoicing.js` and `mcp.js`; new tables `InvoiceApps`,
  `Invoices`, `InvoiceLocks` and columns `Players.TaxId`,
  `Players.InvoiceName` (Development only): the function needs them to load any
  academy. Tested against a fake server only: no real document has been issued
  and the real sign-in has not been tried (its public description, read on
  27 Dec 2026, matches: PKCE, open registration). `tests/unit/invoicing.js`,
  `tests/browser/invoices.js`.

- **Background work (30 Dec 2026).** A scheduled Catalyst job does what used to
  need an open planner: invoices, clean-up, and, for academies that turn it on,
  each month's fees on the 1st. Code in `functions/background` and `background`
  in the API; new table `AutoRuns`; setting up in `docs/DEPLOY.md`.

## Still outstanding

1. **English edition of the guide** (`manual/build.py`) is behind the
   Portuguese one, which is the one the app offers.
2. **Promote to Production** — a console action, not a CLI one. Then:
   - set the `api` function's environment variables **in Production**:
     `ZAID` (Settings › Environments › General) and `APP_URL` (the live
     planner's address, with the trailing slash). `APP_URL` is where
     invitations send people after they set a password. Without them the
     function falls back to the Development values and invitations break.
   - add the live planner's host names (the custom domain and the Production
     Slate address) to `PROD_PAGES` at the top of the storage section in
     `client/index.html` **and** `client/admin/index.html`. Any address not
     listed there talks to Development and shows a "Test environment" badge,
     so an unlisted address can never write live data. `tests/browser/env.js`
     covers the rule.
   - add the custom domain to Authentication › Whitelisting with CORS on. Create `Closures`, `Attendance` and
   `Makeups` there first (`docs/catalyst-schema.md`), App User revoked —
   and `Charges`, `PlayerNotes`, `CoachHours`, `Substitutions`, `ClassHistory`, `Trials`, `Pauses`, `SeatHistory`, `PartPayments`, `Packs`, `CoachRates`, `CoachPayments`, `InvoiceApps`, `Invoices`, `InvoiceLocks`, `AutoRuns` plus the `Players.MonthlyFee`, `Players.TaxId` and `Players.InvoiceName` columns.

Deferred and agreed as post-trial: calendar auto-fit to the earliest and latest
class, level names instead of numbers, archive and undo on delete (a `Status`
column already exists on every table), full keyboard and ARIA support.

---

## Things that cost real time to rediscover

- Row writes to Data Store want an **array**, not an object. Passing an object
  gives `Required object but 'object' found!`.
- ZCQL `SELECT` is capped at 300 rows and wraps results under the table name;
  `unwrap()` in the function handles both.
- There is no JSON column type. Settings and audit payloads are text, parsed on
  read. Text columns cap at 10000.
- `Create_CORS_Domain` wants a bare hostname — no `https://` — which is the
  opposite of what the console UI asks for.
- The Web SDK needs **two** scripts: the bundle from the Zoho CDN *then*
  `/__catalyst/sdk/init.js`. Missing the first one makes `window.catalyst`
  undefined and the app silently runs local-only. That cost an afternoon.
- A Slate upload can report success in the list while having actually failed —
  check the duration. 20 minutes means failed; ~30 seconds means it worked.
- After sign-in, Catalyst sends the browser to **`/app/`**, its default,
  whatever `login_redirect` says. `client/app/index.html` exists only to
  forward that to the root; keep it in every Slate upload or login ends on a
  404. `?next=admin` does not survive the detour, so it is kept in
  sessionStorage.
- The embedded Zoho sign-in arrives as an iframe with a small fixed height
  that cuts the form off; `#login-container iframe` is resized in CSS.
- Data care: `players` carries guardian contact and a consent timestamp. No real
  player data in any demo, screenshot or shared environment before the DPA with
  the academy exists.
