# Padel Academy Planner — working notes for Claude Code

A class planner for padel academies. One academy today (The Hyve), built so the
move to many tenants later is a migration rather than a rewrite.

Running on Zoho Catalyst: Slate for the static frontend, an Advanced I/O
function for the API, Data Store for the data.

---

## Ground rules

**Never invent a Catalyst API.** Model training data on Catalyst is thin and
stale. Before writing any call to `zcatalyst-sdk-node`, the CLI, or
`catalyst.json`, read the real docs at https://docs.catalyst.zoho.com or copy
the shape from code in this repo that has already been deployed and proven to
work. A confidently wrong method name costs more than the lookup.

**`catalyst init` owns the platform config.** `catalyst.json` and the function
skeleton come from the CLI, not from us. Don't hand-edit them into a shape you
remember; regenerate, or read the docs.

**The rules stay pure.** `sessions.js` (dates, attendance, make-ups, merging
two edits, how long history is kept), `fees.js` and `invoicing.js` import nothing — no SDK, no
HTTP, no database. They take plain objects and return plain objects: they are
the piece that survives a change of host. Any change that adds an import to
them is wrong. The matching itself (`canSchedule`, `fit`, `formable`,
`freeStarts`) lives in `client/index.html`; keep those free of page and network
calls too, so it can move out one day.

**Every query is scoped by academy.** All tables carry `academy_id`. The Data
Store has no row-level security, so the repository layer is the only security
boundary, and it is `functions/api/index.js`: every query there names
`AcademyId = ${num(me.academyId)}`, a row given by id is looked up within the
academy before it is touched (`assertRefs`), and `me.academyId` comes from
`resolveCaller`, never from the client. Read through `query()`, which pages in
a fixed order.

**The rules are data, not constants.** Level scale, level tolerance, class
capacity, allowed durations, coach certification caps and scoring weights live
in `academies.settings` and are read per request. If you ever find yourself
writing `=== 4` or `<= 1` in a rule, stop — that number belongs in the
settings object. Every academy disagrees with at least one default.

**Constraints the Data Store cannot express** are noted in
`docs/catalyst-schema.md` and must be enforced in the function layer: CHECK constraints,
partial indexes, and the "one live seat per class" uniqueness. There is no
JSONB either — settings and audit payloads are text, parsed on read.

**Every string on screen goes through `t()`.** `client/index.html` speaks
Portuguese, Spanish, French and English, keyed by the English text. A new
string means a new entry in each of `I18N.pt`, `I18N.es` and `I18N.fr`;
`tests/unit/i18n.js` fails until it has them. Plurals: write `seat(s)` and pass
the count as `{n}` — the bracketed ending is dropped for exactly one.

**One exception to "never take an academy id from the client": operators.**
The console's "Open planner" sends `asAcademy` (`?academy=<id>` in the
planner). `resolveCaller` honours it only when the caller is in
`PlatformAdmins`; for anyone else it is ignored. Keep that check in
`resolveCaller` and nowhere else, and keep the unit tests that prove a
non-operator cannot read or write through it.

`inAcademy` is a different thing: the academy the page has open, sent with
every request. It only picks among the caller's own memberships (someone may
belong to two academies; the name at the top is then a list). Opening falls
back to one of theirs; any other call is refused with `lost-academy` rather
than landing in the other academy. `tests/unit/academies.js`.

**Roles are enforced in the function.** `owner` and `coordinator` may write;
`coach` and `viewer` are read-only (`canWrite` in `functions/api/index.js`).
The planner hides the controls for read-only users (`WRITE_ACTS` in
`index.html`) — a new action that changes data belongs in that list too — but
the server's 403 is what counts.

**What each role receives is decided in `viewFor`.** Owners, coordinators and
operators get everything; viewers get no contact or guardian details; a coach
gets only the classes of the coach record whose `Email` is their sign-in
email, those classes' players and clubs, and no waiting list. Filter there,
on the server, never only in the planner.

`publicAcademy` does the same for the academy itself: coaches and viewers get
no prices, payment details (`OWNER_RULES`) or owner's email. A new rule about
money goes in that list.

**Data does not outlive its purpose.** A new table with an `AcademyId` goes
into `ACADEMY_TABLES`, or deleting an academy (operators only, name typed)
leaves its rows behind. Dated history older than the academy's `keepMonths`
(default 24, 0 = for good) is deleted by `cleanOld`, once a day, from the
background job or the planner's 30-second check, whichever comes first: attendance, closures, finished make-ups, the
activity log. Never players, levels, notes or payments.

**Consent is stamped by the server.** `ConsentAt`/`ConsentBy` come from the
function when `consentGiven` turns on (or its method changes), and are cleared
when it turns off; anything the browser sends for them is ignored. A player
marked under 18 cannot be saved without a guardian name and contact. Guardian
details never go into `AuditLog` summaries.

**Two people save at once.** A class save carries `base` (the class as that
person had it on screen) and `mergeClass` applies only the difference, so never
edit a class in `S.classes` in place before `put`: clone it, or pass the
original as `base`. The Data Store has no transactions or composite uniqueness,
so seats, monthly fees and make-up bookings are checked again after writing
(`syncEnrollments`, `extraMonthly`, `makeup/book`): keep one row per player,
give back whatever went over. A new write with a limit needs the same.

**The function checks what it stores.** `assertComplete` and `assertRefs` refuse
records without their essentials or pointing at another academy's rows; throw
`refuse(status, code, message)` and give the code a sentence in `REFUSAL` in
the planner. `put()` resolves to `null` when a save did not happen: anything
that chains saves must stop there, never report success.

**Names are not identities.** Two players can share one. Use `whoIs()` before
matching a name to a player, and `Requests.PlayerId` once it is known.

**A delete waits a few seconds.** Deleting something the user might want back
goes through `later()` (or `dropLater` for rows of `S`): it leaves the screen
at once and is sent after `UNDO_MS`, so undo loses nothing. Any other write
sends it first (`settle` in `api`); a new path that only reads goes in `READS`.
Whatever replaces lists in `S` must call `hideLater()`, as `applyData` does.
`tests/browser/small.js`.

**Every change is audited.** `save`, `delete`, `academy` and every `admin/*`
write call `audit()`, which writes `AuditLog` and never blocks the change if
the log write fails. A new write path gets an `audit()` call too. `audit()`
also stamps `Academies.Revision`; a write that skips it is invisible to other
open planners until their 5-minute full reload.

**Background work is `background()` in `functions/api/index.js`**, started every
10 minutes by a Catalyst Job function (`functions/background`, no web address,
no user). Its `api/` folder is a copy made by `tools/pack.sh`: never edit it, and
never give the job a web path. It is the only code that walks from academy to
academy; each step gets one `academy`, and an error in one must not stop the
others. `AutoRuns` (`RunKey` unique) says what was done: something automatic
that a person may undo is claimed there first (`claimRun`) and never done twice.
It must give the same result with planners open. Automatic fees are off until
the academy asks (`feeAuto`). `tests/unit/background.js`.

**No automatic redirect without `hop()`.** The planner and the console send
people to each other; every automatic move between them goes through `hop()`
(in both pages), which stops at the third move within 30 s and explains
instead. A refused session after Catalyst said "signed in" shows a message,
never the sign-in box again. `404.html` forwards only addresses missing their
trailing slash, never one that already has it. `tests/browser/gate.js`
recreates each loop.

**Phones drop connections.** A request that dies without an HTTP status
("Load failed", "Failed to fetch") is retried a few times (`withRetry`) — for
the sign-in token and read-only calls only, never for a save. A connection
that stays down shows "no internet connection" and the planner reopens by
itself when it is back. Only this page's own script errors stop the splash;
the SDK's are ignored.

**Keep round trips down.** The planner opens with one `boot` call (session +
data) and polls `version` every 30 s, reloading `data` only when the revision
moved. Identity lookups run in parallel in `resolveCaller`; multi-row writes
use `insertRows`. Every request logs one `{"perf":…}` line (path, status, ms,
identityMs, queries) — read those in Catalyst's function logs before and after
any change meant to make things faster.

**Home first; the guided setup is data-driven.** The planner opens on Home
(`viewHome`): stat tiles, today's classes, a "needs attention" list where
every row links to where it is fixed, and seats filled per weekday. The
guided setup (`onbSteps`) is five real steps, each finished when the data
says so (`done()`), not by a Next button; it hides while a form is open and
resumes from Home or after a reload. An action that navigates after saving
must leave navigation alone while `ONB` is running. `tests/browser/home.js`
walks the whole setup through the real screens.

**The guide lives in the app too.** Gerir › Visita guiada interativa
(`guideChapters`) walks the real screens stop by stop, mirroring
`manual/build_pt.py`. A new screen or a renamed control needs its stop
updated; stops about write actions carry `write:true` so read-only users skip
them. After rebuilding the PDF, copy it to `client/guia/Bandeja-Guia.pdf`,
which is what the in-app download serves. `manual/build.py` is the same guide in
English, chapter by chapter: change both.

**Nothing renders before sign-in.** The planner and the operator console stay
behind the gate until the API has answered `session`. There is one sign-in
page, the planner's; the console (`/admin/`, `client/admin/index.html`)
redirects there with `?next=admin`. `client/admin.html` and `client/404.html`
only forward old or slash-less addresses to `/admin/`.

---

## Layout

```
functions/api/          Advanced I/O function
  index.js              every handler, identity, tenant scoping, roles
  sessions.js           pure date/attendance/make-up/merge rules (no imports)
  fees.js               pure monthly-fee rules (no imports)
  invoicing.js          pure invoicing rules and the apps known (no imports)
  mcp.js                small MCP client: sign-in, tools, safe addresses
functions/background/   the scheduled job: a few lines around the API's code
tools/pack.sh           copies that code, builds the zips to upload by hand
client/                 the Slate app, no build step
  index.html            the planner, one file: styles, strings, rules, screens
  admin/index.html      the operator console
  guia/                 the PDF guide the planner offers for download
  app/, admin.html, 404.html   only forward addresses
docs/catalyst-schema.md the tables as they really are — source of truth
docs/DEPLOY.md, docs/slate-notes.md
manual/                 the PDF guide: shots.js (screens), build_pt.py (text)
tests/                  unit/, browser/ (Playwright), fake/ (SDK and API)
```

Run everything with `node tests/run-all.js`. The Data Store tables are made in
the Catalyst console or through its MCP tools; there is no setup script.

---

## Domain, in one pass

- **Players** have a level on an academy-defined scale (default 0–10, halves
  allowed). Levels are opinions that change — write to `player_levels` on every
  change, never just overwrite.
- **Classes** are weekly recurring slots: weekday, start time, duration, level,
  seats. A **session** is one date of a class. Attendance (`Attendance`),
  cancellations and holidays (`Closures`: one class, one club or the whole
  academy over a date range) and make-up classes (`Makeups`) hang off sessions.
  Dates are int YYYYMMDD in the Data Store and "YYYY-MM-DD" in the browser.
  Whether an absence earns a make-up and how long it lasts are academy settings
  (`makeupOnAbsence`, `makeupValidDays`); a cancellation decides it per closure.
  Make-ups are computed by the server, so the planner's session actions go
  through `act()` (api, then reload) rather than `put`. Coaches may write
  attendance for their own classes only (`coachOwns`) — one of the two writes a
  read-only role makes (notes are the other); everything else in sessions is owner/coordinator.
- **Fees** are charges (`Charges`): one per player per month plus one-offs,
  due / paid / waived. The monthly amount is the player's own `MonthlyFee`, or
  the academy price list (`feeByWeekly`: classes a week → price) — never a
  guess: a player with no matching price is reported, not charged. Money is
  owner/coordinator only, in the function (`viewFor` sends coaches and viewers
  no charges or fees) and in the planner (no Payments tab).
- **A charge can be paid in parts** (`PartPayments`, paths `payment`,
  `payment/delete`). One payment covers one charge or several; what settles a
  charge marks it `paid`, anything less is a part and it stays `due`. Never
  add up `amount` to say what is owed or received: use `owedOf`/`paidOf`
  (planner) or `F.owed`/`F.paidParts`. "Who owes" groups players whose payer
  has the same phone or email (`owedGroups`).
- **A pack is counted, never stored** (`Packs`, paths `pack*`): `packUse` in
  `fees.js` takes one off for each class attended, oldest pack first (a no-show
  too with setting `packNoShow`). A pack not ended, even used up, means no
  monthly fee (`onPack`, mirrored in the planner). `cleanOld` keeps the marks a
  running pack is counted from. Its price is an ordinary charge.
- **Coach pay is hours given × the rate of that month** (`CoachRates`, latest
  `FromPeriod` by then: `rateIn`), minus `CoachPayments`; it comes with
  `coach/hours`, for owners and coordinators only. A raise never rewrites
  earlier months. No rate means nothing is worked out, never zero.
- **Bandeja issues no invoices; the academy's own app does** (`InvoiceApps`,
  `Invoices`, paths `invoicing/*` for the owner, `invoice/*`). The academy
  connects it over MCP (`mcp.js`); with none connected, payments work and make
  no document. What an app can do is one entry of `APPS` in `invoicing.js`,
  written from its live answers; an app matching none is refused, never
  guessed. One document per payment: `PayKey` is unique and is the reference on
  the document, always looked up before creating. A payment never waits for or
  fails over its invoice: it is queued, and `runInvoices` (open planners through
  `invoice/run`, and the background job, one at a time through `InvoiceLocks`)
  issues it. The total must
  match the payment to the cent before it is finalized. An issued document is
  never undone in silence: `undoInvoices` refuses without `credit`, then queues
  a credit note; any new way to undo a payment goes through it. VAT is always
  the academy's choice. `Secrets` (the sign-in) never leaves the function and
  every outside address goes through `safeUrl`. `tests/unit/invoicing.js`.
- **Player history** is read on demand (`player/history`), never in the
  opening load. Level changes write a `PlayerNotes` row of kind `level`
  automatically; a `note` is written by owners, coordinators, or a coach about
  a player in their own classes (the other write a coach makes). Viewers see
  level history only; note text never goes into `AuditLog`.
- **Messages are links, not sending.** "Tell the players", fee reminders and
  "Message" build the text in the planner (`msgText`, every line through `t()`)
  and open `wa.me`, `mailto:` or the clipboard; the academy sends from its own
  phone. A minor's message goes to the guardian. How to pay and the phone
  country code are settings (`msgPayHow`, `msgPhonePrefix`). No server mail.
- **A player fits a class** when the level gap is within tolerance and a seat is
  free. Ranking then weighs time-window match, how close the current group's
  average level is, and seats left.
- **Hours are weekly lines, and none means all week.** A club's court hours
  (`CourtAllocations`) and a coach's working hours (`CoachHours`) reach the
  planner as `hours: [{day, from, to, courts}]`. `courtRoom` and `coachWorks`
  answer for the whole length of a class, at its tightest moment (hours until
  23:59 mean midnight: `hoursEnd`; the week on screen fits itself, `dayRange`); every
  suggestion goes through them. A class already in the week is never moved or
  refused because hours changed: `hoursProblem` flags it on Home and in the
  class list. Viewers are not sent coaches' hours.
- **A substitute is one coach for one session** (`Substitutions`, path
  `substitute`); the class keeps its weekly coach. Ask `teacherOn(k, date)`,
  never `k.coachId`, when showing or checking a dated session. `viewFor` sends
  the substitute that class marked `cover`, its players with contacts but no
  notes, and marks for that date only, until `SUB_DAYS` after; `coachOwns`
  allows attendance on the same terms. In the planner, `runsFor` hides a cover
  on other dates and `weekly()` leaves covers out of weekly totals.
- **Coach hours are what was given, not today's timetable.** `coach/hours`
  (owner/coordinator, read on demand) counts every session not cancelled, for
  whoever stood in, from `Classes` as they are plus `ClassHistory` as they
  were. Any new way to change a class's coach, club, day, time, length or seats, or to
  delete it, goes through `keepVersion` first. Past substitutes and
  cancellations stay when a class or coach is deleted, until `cleanOld`. The
  rule is `givenSessions` in `sessions.js`; tests in `tests/unit/report.js`.
- **The monthly summary never guesses.** `month/summary` (owner/coordinator)
  adds up one month and the one before (`monthSummary` in `sessions.js`). Who
  had a weekly seat on a past date comes from `ClassEnrollments` plus
  `SeatHistory`: any new way to take a player out of a class goes through
  `keepSeats` first. Before `seatsSince` seats and players are `null`, shown as
  a dash. "Joined" and "left" compare having any weekly seat at the start and
  end of the month, so changing class is neither. `tests/unit/summary.js`.
- **A trial is a guest for one session** (`Trials`, paths `trial/*`), of a
  player with no weekly class. Guests are make-ups plus trials: ask `guestsOf`
  (planner) or `sessionRows` (function), never `Makeups` alone, when counting
  seats. `joined` is set only by the function, when the player gets a weekly
  seat (`trialsJoined`). Everything else (needs a new session, did not come,
  waiting for an answer) is worked out by `trialState` from closures and
  attendance. The class's coach sees them until `SUB_DAYS` after.
- **A pause is dates, nothing else** (`Pauses`, paths `pause`, `pause/delete`).
  The player keeps the weekly seat; on those days it is free for a guest, so
  every per-date seat count goes through `awayOn` (planner) or `seatsLeft` with
  `sess.paused` (function). Paused days earn no make-up and are taken off the
  monthly fee (`monthShare`, in `fees.js` and mirrored in the planner; setting
  `pauseFee`). Fees already created are never changed silently: the planner
  offers it (`showPauseFees`). Never store why someone is paused.
- **Court time is a contract, not a building.** `court_allocations` records how
  many of a venue's courts the academy actually controls and when. An academy
  renting 3 of 8 courts on Tuesday evenings is normal, and ignoring it is the
  usual reason a scheduler proposes impossible classes.
- **Coach certification caps the level they may teach** — the mapping is in
  settings, not hardcoded.
- **The phone calendar is a file, not a feed** (`calEntries`, `calFile`): the
  next `CAL_WEEKS` weeks as .ics, made in the planner, times without a zone, no
  player names. It does not follow later changes, and the dialog says so.
- **Partial placement is a real state.** Someone who wants two sessions a week
  and gets one is placed once and still waiting once. Never silently drop the
  remainder; that outstanding half is what drives the waiting-list alerts.
- **Opening a new class needs four things at once**: enough waiting players
  within tolerance of each other, a shared time window, a court the academy
  controls, and a free certified coach. Three out of four is not a suggestion
  worth showing.

---

## Frontend

`client/index.html` is one file, vanilla JS, no framework and no build. Its
storage layer is four functions — `put`, `drop`, `saveAcademy`, `subscribe` —
and nothing else touches persistence. Porting storage means replacing those
four with `fetch` calls against the API. Don't introduce a framework or a
bundler to the POC; the single file is why it deploys in seconds.

**Look.** Colours, font and radius are tokens on `:root` (light) and
redefined for dark mode; `client/admin/index.html` carries a copy of the same
block, so change both. `--brand` (green) is for the action that does the
thing, honey is the Bandeja mark and attention, level colours (`RAMP`) belong
to the data only. The "Fresh look" layer at the end of the planner's
stylesheet holds the current design: a light sidebar from 1024px, a light top
bar below that, the bottom tab bar on phones.

---

## Deploying

- Push to `main`: GitHub Actions runs every suite and, when green and
  Catalyst is connected, deploys the function and Slate app (`docs/DEPLOY.md`).
- `catalyst serve` to run locally before anything else.
- `catalyst deploy` to ship by hand.
- `catalyst login` is interactive and must be run by a human.
- Promoting development to production is a console action, not a CLI one.
- One build serves both environments. The pages pick the API from their own
  address (`PROD_PAGES` → Production, anything else → Development, with a
  "Test environment" badge); the function reads `ZAID` and `APP_URL` from its
  environment variables, falling back to the Development values.
- Test against the development environment. Never point local work at
  production data.

---

## Data care

Padel academies are full of under-18s. `players` carries guardian contact and a
consent timestamp. Do not load real player data into any demo, screenshot or
shared environment before the DPA with the academy exists — invented names test
the interface just as well.
