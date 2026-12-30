# Catalyst — YLP-Academy-Manager

Live reference for the Data Store schema. Created 23 Oct 2026 via the Zoho MCP
connector; no CLI involved.

## Context

| | |
|---|---|
| Org | `20105401867` (Luis Castro), **EU data center** (`console.catalyst.zoho.eu`) |
| Project | `YLP-Academy-Manager` — id `5361000000043001` |
| Environment | Development only (no Production environment yet) |
| Project domain | `https://ylp-academy-manager-20105401867.development.catalystserverless.eu` |
| Timezone | Europe/Lisbon |

## Table IDs

`AuditLog` (`5361000000083035`) and `Feedback` (`5361000000050159`) were added
after the first ten; `PlatformAdmins` is `5361000000049539`,
`AcademyUsers` `5361000000046793`.

| Table | Table ID |
|---|---|
| Academies | `5361000000046005` |
| Clubs | `5361000000044039` |
| Coaches | `5361000000045009` |
| ClubCoaches | `5361000000046364` |
| Players | `5361000000044398` |
| Classes | `5361000000048001` |
| ClassEnrollments | `5361000000044757` |
| Requests | `5361000000048360` |
| RequestWindows | `5361000000048719` |
| CourtAllocations | `5361000000049116` |
| CoachHours | `5361000000127498` |
| Substitutions | `5361000000131862` |
| ClassHistory | `5361000000132224` |
| Trials | `5361000000130376` |
| Pauses | `5361000000127862` |
| SeatHistory | `5361000000129918` |
| Closures | `5361000000097024` |
| Attendance | `5361000000100005` |
| Makeups | `5361000000099009` |
| Charges | `5361000000100393` |
| PlayerNotes | `5361000000099374` |
| PartPayments | `5361000000132609` |
| Packs | `5361000000134289` |
| InvoiceApps | `5361000000134666` |
| Invoices | `5361000000135141` |
| InvoiceLocks | `5361000000137025` |
| AutoRuns | `5361000000143431` |
| CoachRates | `5361000000130750` |
| CoachPayments | `5361000000133235` |

`Closures`, `Attendance` and `Makeups` (dated sessions, December 2026) exist in
Development only so far; create them in Production with the same columns when
promoting. As on every table, App User permissions are revoked on all three.
`Charges` and the `Players.MonthlyFee` column (payments, December 2026) are
likewise Development only so far, and so is `PlayerNotes` (player history,
December 2026).

Every table also carries the four Catalyst system columns: `ROWID` (primary
key), `CREATORID`, `CREATEDTIME`, `MODIFIEDTIME`.

## Columns

**Academies** — Name varchar(255) req · Slug varchar(100) req unique indexed ·
Settings text(10000) · Timezone varchar(64) default `Europe/Lisbon` ·
PlanStatus varchar(20) req default `TRIAL`

`Revision` varchar(40) (added 29 Nov 2026) is stamped with a new random value
by every audited change in the academy; the planner's 30-second check reads
only this, and reloads the academy only when it moved.

`Settings` holds the matching rules as JSON. Empty means the app's defaults.
Two keys in it are platform state, not rules, and only the server writes them:
`language` (`pt`/`es`/`fr`/`en`, default `pt`, set by the operator) and
`tutorialDone` (emails of people who finished the first-login tour). The API
strips both before sending rules to the browser and carries them over on every
rules save, so an owner cannot change or erase them.
This is the column the September project was missing, and it's what keeps level
scale, tolerance, class size, durations and coach caps out of the code.

**AuditLog** — AcademyId bigint (empty for platform-level actions) ·
Email varchar(255) req · Role varchar(20) req (`owner`, `coordinator`, or
`operator` for YLP staff) · Action varchar(40) req (`create`, `update`,
`delete`, `settings`, or `admin:*`) · Target varchar(40) · TargetId
varchar(40) · Summary text. One row per change, written by the function only;
App User has no permissions on it. Read through `admin/audit` in the console.
Created 19 Nov 2026 through the connector.

**Clubs** — AcademyId bigint req indexed · Name varchar(255) req ·
Courts int req default 2 · Status varchar(20) req default `active`

**Coaches** — AcademyId bigint req indexed · Name varchar(255) req ·
CertLevel int req default 1 · Status varchar(20) req default `active` ·
Email varchar(255) indexed (added 24 Nov 2026: the coach's sign-in email; a
user with role `coach` and this email sees only this coach's classes)

CertLevel means nothing on its own — `Academies.Settings.coachCertification`
maps each level to the highest player level it may teach.

**ClubCoaches** — AcademyId bigint req indexed · ClubId bigint req indexed ·
CoachId bigint req indexed

**Players** — AcademyId bigint req indexed · Name varchar(255) req indexed ·
Level double(1dp) req · Contact varchar(255) · Notes text · Status varchar(20)
req default `active` · added 24 Nov 2026: Minor int (1 = under 18) ·
GuardianName varchar(255) · GuardianContact varchar(255) · ConsentAt
varchar(30) (`YYYY-MM-DD HH:MM:SS`, UTC) · ConsentBy varchar(255) (email of
who recorded it) · ConsentMethod varchar(40) (`signed form`, `email`,
`in person`, `other`). The consent columns are written only from the
server's own stamp, never from the request.

**Classes** — AcademyId bigint req indexed · ClubId bigint req indexed ·
CoachId bigint req indexed · FieldNumber int · DayOfWeek int req (0 = Monday) ·
StartTime varchar(5) req (`"19:00"`) · DurationMinutes int req ·
Level double(1dp) req · Capacity int (null = academy default) ·
Status varchar(20) req default `active` · EffectiveFrom varchar(20) ·
EffectiveTo varchar(20)

**ClassEnrollments** — AcademyId bigint req indexed · ClassId bigint req
indexed · PlayerId bigint req indexed · Status varchar(20) req default `active`

**Requests** — AcademyId bigint req indexed · PlayerName varchar(255) req
indexed · PlayerId bigint (null until the player
record exists; set when the request is first placed, so a second placement uses
the same player rather than the name) ·
Level double(1dp) req · ClubId bigint req indexed · SessionsPerWeek int req
default 1 · PlacedCount int req default 0 · Status varchar(20) req default
`waiting`

`SessionsPerWeek` minus `PlacedCount` is the outstanding remainder — what makes
the waiting-list alerts work. Never let a partial placement drop it.

**RequestWindows** — AcademyId bigint req indexed · RequestId bigint req
indexed · DayOfWeek int req · FromTime varchar(5) req · ToTime varchar(5) req

**CourtAllocations** — AcademyId bigint req indexed · ClubId bigint req indexed
· DayOfWeek int req · FromTime varchar(5) req · ToTime varchar(5) req ·
Courts int req

Court time as a contract, not a building. No rows for a club means the whole
club (`Clubs.Courts`) is available all week. Used since 25 Dec 2026.

**CoachHours** — AcademyId bigint req indexed · CoachId bigint req indexed ·
DayOfWeek int req · FromTime varchar(5) req · ToTime varchar(5) req

When a coach works. No rows means any time. Created 25 Dec 2026, Development
only so far; App User has no permissions on it.

For both, the function checks the lines (`checkHours` in `sessions.js`: no
overlaps, never more courts than the club has), replaces them only when they
changed, and deletes them with their club or coach.

### Dated sessions

A class is the weekly template; a *session* is one date of it. Dates are
stored as **int YYYYMMDD** (20261209): ZCQL compares them as numbers (checked
with a probe row), and the API sends them to the browser as `"2026-12-09"`.
Weekday 0 is Monday, as in `Classes.DayOfWeek`. The pure helpers live in
`functions/api/sessions.js`.

**Closures** — AcademyId bigint req indexed · ClubId bigint · ClassId bigint ·
FromDate int req · ToDate int req indexed · Reason varchar(255) · OwesMakeup int

Scope: `ClassId` set → that class only (one cancelled session is a one-day
closure); else `ClubId` set → every class at that club; neither → the whole
academy. `OwesMakeup` 1 means the players of each affected session are owed a
make-up.

**Attendance** — AcademyId bigint req indexed · ClassId bigint req indexed ·
SessionDate int req indexed · PlayerId bigint req · Status varchar(20) req
(`present` | `absent` | `excused`) · MarkedBy varchar(255)

**Makeups** — AcademyId bigint req indexed · PlayerId bigint req indexed ·
FromClassId bigint · FromDate int req indexed · Reason varchar(20) req
(`absent` | `excused` | `cancelled`) · ClosureId bigint · Status varchar(20)
req (`open` | `booked`) · ToClassId bigint · ToDate int · ExpiresOn int

One row per session owed. Whether an absence earns one is the academy setting
`makeupOnAbsence` (`excused` default, `any`, `none`); `makeupValidDays`
(default 30) sets `ExpiresOn`. A booked make-up takes a seat in that session:
seats that day = capacity − roster + roster players marked away − guests.
Column descriptions were left empty: Create_Column refused descriptions
containing `|` or `=`.

### Payments

**Players.MonthlyFee** — double(2dp), nullable. A player's own monthly fee;
null means the academy price list decides.

**Charges** — AcademyId bigint req indexed · PlayerId bigint req indexed ·
PlayerName varchar(255) · Period int req indexed (YYYYMM) · Kind varchar(20)
(`monthly` | `other`) · Description varchar(255) · Amount double(2dp) req ·
Status varchar(20) req (`due` | `paid` | `waived`) · DueOn int req (YYYYMMDD) ·
PaidOn int · Method varchar(30) (`cash` | `mbway` | `transfer` | `card` |
`other`) · Note varchar(255)

One row per player per month (`Kind` monthly), plus one-off charges. The name
is copied onto the charge so the history survives a deleted player. The price
list is academy settings: `feeByWeekly` ({"1":45,"2":80} — classes a week →
monthly price), `feeCurrency`, `feeDueDay`. Pure rules in
`functions/api/fees.js`; "create the month" never charges a player twice, even if two people press it
together: the function looks again after writing and keeps one per player.
Coaches and viewers receive no charges and no fees (`viewFor`).

### Player history

**Substitutions** — AcademyId bigint req indexed · ClassId bigint req indexed ·
SessionDate int req indexed (YYYYMMDD) · CoachId bigint req indexed ·
CoachName varchar(255) (so a past session keeps the name of a deleted coach)

Another coach for one session. One row per class and date is the function's
job: after inserting it reads again, and the first row by ROWID is the one
that counts. Rows that no longer mean anything (class moved to another
weekday, coach now teaches it weekly) are ignored by `liveSubs`. Created 25
Dec 2026, Development only so far; App User has no permissions on it.

**ClassHistory** — AcademyId bigint req indexed · ClassId bigint req indexed ·
ClubId bigint req · CoachId bigint req · CoachName varchar(255) · DayOfWeek int
req · StartTime varchar(5) req · DurationMinutes int req · FromDate int req ·
ToDate int req indexed (both YYYYMMDD, inclusive) · Capacity int (seats at
the time, with the academy default filled in)

How a class was before its coach, club, day, time or length changed, or before
it was deleted. Written by `keepVersion` just before the change; read only by
the coach hours report (`coach/hours`). A class as it is now counts from the
day after its last row here, or from its CREATEDTIME. Created 25 Dec 2026,
Development only so far; App User has no permissions on it.

**SeatHistory** — AcademyId bigint req indexed · PlayerId bigint req indexed ·
ClassId bigint req indexed · FromDate int req · ToDate int req indexed (both
YYYYMMDD, inclusive)

A weekly seat somebody no longer has; written by `keepSeats` just before the
ClassEnrollments row goes. A seat still held is not here: it counts from its
CREATEDTIME. One row per academy with PlayerId 0, ClassId 0 and ToDate
99991231 says from which day seats are kept (`seatsSince`). When a player is
deleted their rows get a random negative PlayerId, so somebody left but nobody
can say who. Read by `month/summary`. Created 25 Dec 2026, Development only so
far; App User has no permissions on it.

**PartPayments** — AcademyId bigint req indexed · ChargeId bigint req indexed ·
Period int req indexed (the charge's month) · Amount double(2dp) req ·
Method varchar(30) req · PaidOn int req indexed (YYYYMMDD)

Money received for part of a charge, before the payment that settled it. The
settling payment is the charge itself (Status `paid`, Method, PaidOn), worth
the amount minus these rows; so a charge paid in one go has none. Never more
than the charge: checked again after writing.

**Packs** — AcademyId bigint req indexed · PlayerId bigint req indexed ·
Size int req · FromDate int req · ToDate int req (99991231 = no limit) ·
ChargeId bigint req (0 = free) · EndedOn int (0 = running)

What is left is never stored: `packUse` counts it from `Attendance`. The price
is a `Charges` row of Kind other with Description `pack/<size>`.

**CoachRates** — AcademyId bigint req indexed · CoachId bigint req indexed ·
FromPeriod int req (YYYYMM, 0 = always) · Rate double(2dp) req, per hour

**CoachPayments** — AcademyId bigint req indexed · CoachId bigint req indexed ·
CoachName varchar(255) · Period int req indexed (the month paid for) ·
Amount double(2dp) req · Method varchar(30) req · PaidOn int req

These four were created 26 Dec 2026, Development only so far; App User has no
permissions on them. Rates and payments stay when a coach is deleted.

**InvoiceApps** — AcademyId bigint req **unique** · Url varchar(255) req ·
App varchar(60) (key of `APPS` in `invoicing.js`) · Status varchar(30) req
(`connecting`, `ready`, `signed-out`) · Info text (JSON: company, series,
warnings) · Options text (JSON: VAT, item, automatic, email) ·
Secrets **encrypted text** (JSON: the app's sign-in) · ConnectedBy varchar(255)

`Secrets` is selected only where the function talks to the app, never sent out.

**Invoices** — AcademyId bigint req indexed · ChargeId bigint req indexed ·
PartId bigint (0 = the payment that settled the charge) · PlayerId bigint req ·
PayKey varchar(80) req **unique** · Kind varchar(20) req (`invoice`, `credit`) ·
ForId bigint (the invoice a credit note cancels) · Period int req indexed ·
Amount double(2dp) req · Tax varchar(255) · Item varchar(255) ·
Detail varchar(255) · Buyer text (JSON) · Status varchar(20) req indexed
(`queued`, `working`, `issued`, `failed`, `credited`, `cancelled`) ·
DocId varchar(80) · Number varchar(80) · Account varchar(60) (tax number of the
company that issued) · Emailed int · IssuedOn int · Problem varchar(255)

**InvoiceLocks** — AcademyId bigint req indexed · LockKey varchar(80) req
**unique** · At bigint req (milliseconds)

**AutoRuns** — AcademyId bigint req indexed · RunKey varchar(80) req **unique**
· Kind varchar(20) req indexed (`state`, `fees`) · Day int · At bigint (ms) ·
Done int

What the background job did. `a<academy>` (state): `At` last visit, `Day` last
clean-up. `a<academy>-<YYYYMM>` (fees): `Done` = 1 once that month's fees were
made. Created 30 Dec 2026, Development only so far; App User has no permissions.

The unique columns are what stops two people issuing the same invoice; checked
live on 27 Dec 2026 that the Data Store refuses a duplicate. These three, and
`Players.TaxId` varchar(30) and `Players.InvoiceName` varchar(255), are in
Development only so far; App User has no permissions on them.

**Trials** — AcademyId bigint req indexed · PlayerId bigint indexed ·
ClassId bigint req indexed · SessionDate int req indexed (YYYYMMDD) ·
Outcome varchar(20) ('' open, `joined`, `no`)

Someone trying one session before joining. PlayerId is emptied when that
player is deleted, so a past trial still counts without saying who. One seat
per person per session is the function's job. Created 25 Dec 2026,
Development only so far; App User has no permissions on it.

**Pauses** — AcademyId bigint req indexed · PlayerId bigint req indexed ·
FromDate int req (YYYYMMDD) · ToDate int req indexed (last day away;
99991231 = no end yet)

A player away for a while. No overlapping rows for one player is the
function's job. There is no reason column on purpose: it would usually be
health data. Created 25 Dec 2026, Development only so far; App User has no
permissions on it.

**PlayerNotes** — AcademyId bigint req indexed · PlayerId bigint req indexed ·
Kind varchar(20) req (`note` | `level`) · Body text · ClassId bigint ·
SessionDate int (YYYYMMDD) · NotedOn int req (YYYYMMDD) · AuthorEmail
varchar(255) · AuthorName varchar(255)

Two kinds of row. `level` is written by the function whenever a player is
created ("3") or their level changes ("2.5 → 3"); it is history and cannot be
deleted on its own. `note` is a coach's or coordinator's remark, optionally
tied to a class and date; owners and coordinators may delete any, a coach only
their own. Rows go when the player is deleted. Read only on demand through
`player/history`, never in the opening load. Viewers get the `level` rows only;
the text of a note never reaches `AuditLog`.

## Seeded

One Academies row: **The Hyve**, slug `hyve`, ROWID `5361000000046783`,
PlanStatus `TRIAL`, with the default rules JSON in Settings.

## How long things are kept

`Academies.Settings.keepMonths` (12–120, default 24, 0 = for good): older
`Attendance`, `Closures`, finished `Makeups` and `AuditLog` rows are deleted by
the function. Everything else stays until someone deletes it. Checked on the
live project (25 Dec 2026): ZCQL compares `CREATEDTIME <= '2026-11-30 00:00:00'`
as a date and time, and ROWIDs do **not** follow creation order.

## Verified behaviour — read this before writing the client

All three of these were confirmed by probing the live project, not inferred.

**1. ZCQL wraps every row under the table name.**
```json
{"Players": {"Level": 6.5, "ROWID": "...", "Name": "..."}}
```
Unwrap `row.<TableName>` before using it. A JOIN returns one key per table.

**2. Numbers come back inconsistently between the two read paths.**
The row API (`Get_Rows` / `Insert_Rows` responses) returns `Level` as the
*string* `"6.5"`. ZCQL returns it as the *number* `6.5`. Coerce with `Number()`
on every numeric read regardless of path.

**3. IDs are always strings.** `ROWID`, `AcademyId`, `ClubId`, `CoachId`,
`PlayerId` all return as strings even though the columns are bigint.

That third one is the dangerous one. The matching engine compares ids with
`!==` (`cls.venueId !== request.venueId`). If one side arrives as a string and
the other as a number, the comparison silently fails and the engine returns no
matches while looking perfectly healthy. Normalise every id to a string at the
repository boundary — once, in the mapping layer, not scattered through the
app.

Also: Data Store has no JSON column type. `Settings` is `text`, capped at
10,000 characters, parsed on read.

## No foreign keys — deliberate

Relations are plain `bigint`, matching the choice already made in the September
project. Data Store does support a `foreign key` column type, but the client
writes rows without awaiting each other, so a class can reach the server before
its club does and a real constraint would reject it. Referential integrity
lives in the app, as it already does for deletes.

## Not done yet

- **App User permissions.** Only `Select` is on by default. For browser-direct
  writes, each table needs Insert/Update/Delete ticked under
  Console → Data Store → *table* → Scopes and Permissions → App User.
- **Slate** needs its one-time activation: Console → project → Slate →
  Start Exploring.
- **Authorized Domains** needs the Slate origin added with CORS on.
- **The client port** — the planner's four storage functions (`put`, `drop`,
  `saveAcademy`, `loadAll`) against the Web SDK, plus the flat-to-normalised
  mapping for `playerIds` → ClassEnrollments and `windows` → RequestWindows.
