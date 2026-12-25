/* Pauses: a player away for a while. Invented names only. */
'use strict';
const { sdk, api } = require('./_boot.js');
const S = require('../../functions/api/sessions.js');
const { DB, setUser, reset } = sdk.__test;
console.error = () => {};
let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail !== undefined ? ' -> ' + JSON.stringify(detail) : '')); }
}
function call(payload, asUser) {
  setUser(asUser);
  return new Promise((resolve) => {
    const req = { method: 'POST', url: '/execute', headers: { host: 'x.catalystserverless.eu' }, body: payload };
    const res = { writeHead(c) { this.code = c; }, end(b) { resolve(Object.assign({ _status: this.code }, JSON.parse(b))); } };
    api(req, res);
  });
}
const U = (e) => ({ email_id: e, first_name: 'N', last_name: 'N' });



const F = require('../../functions/api/fees.js');

console.log('\nthe rules');
{
  const k = { id: 'k', playerIds: ['a', 'b'] }, on = (p, status) => ({ classId: 'k', date: 20261207, playerId: p, status });
  check('someone paused leaves a free seat', S.seatsLeft(k, 20261207, 2, [], [], ['a']) === 1 && S.seatsLeft(k, 20261207, 2, [], [], []) === 0);
  check('away and paused counts once', S.seatsLeft(k, 20261207, 2, [on('a', 'excused')], [], ['a']) === 1);
  check('unless they came anyway', S.seatsLeft(k, 20261207, 2, [on('a', 'present')], [], ['a']) === 0);
  check('dates: the last day away counts, blank has no end', S.pausedIds([{ playerId: 'a', from: 20261201, to: 20261207 }], 20261207).length === 1 &&
    S.pausedIds([{ playerId: 'a', from: 20261201, to: 20261207 }], 20261208).length === 0 && S.pauseDates('2026-12-01', '', 20261201).to === S.OPEN_END);
  check('nonsense dates are refused', !S.pauseDates('2026-12-05', '2026-12-01', 20261201) && !S.pauseDates('', '', 20261201) && !S.pauseDates('2020-01-01', '', 20261201));
  const share = (from, to, rules) => F.monthShare('a', 202612, [{ playerId: 'a', from, to }], rules);
  check('half of December away: 15 of 31 days charged', share('2026-12-16', '2027-01-10').active === 15 && share('2026-12-16', '').days === 31);
  check('a whole month away: nothing, whatever the setting', share('2026-11-20', '').share === 0 && share('2026-11-20', '', { pauseFee: 'full' }).share === 0);
  check('"full" charges the rest whole', share('2026-12-16', '', { pauseFee: 'full' }).share === 1);
  check('February has its own length', F.monthShare('a', 202802, [], {}).days === 29 && F.monthShare('a', 202702, [], {}).days === 28);
  const plan = (pauses, players) => F.planMonth({ players: players || [{ id: 'a', name: 'A', monthlyFee: null }], classes: [k], period: 202612, existing: [], rules: { feeByWeekly: { 1: 62 } }, pauses });
  const half = plan([{ playerId: 'a', from: '2026-12-16', to: '' }]).create[0];
  check('the fee says how many days', half.amount === 30 && half.text === '1x/week 15/31', half);
  check('two pauses in one month add up', plan([{ playerId: 'a', from: '2026-12-01', to: '2026-12-05' }, { playerId: 'a', from: '2026-12-27', to: '2026-12-31' }]).create[0].text === '1x/week 21/31');
  check('someone else is not touched', plan([{ playerId: 'b', from: '2026-12-01', to: '' }]).create[0].amount === 62);
  check('a player paused all month needs no price', (() => { const r = F.planMonth({ players: [{ id: 'a' }], classes: [k], period: 202612, existing: [], rules: {}, pauses: [{ playerId: 'a', from: '2026-12-01', to: '' }] }); return !r.unpriced.length && r.paused === 1; })());
}

(async () => {
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), NINA = U('nina@hyve.pt'), RUI = U('rui@hyve.pt'), VERA = U('vera@hyve.pt'), ZED = U('zed@gaia.pt');
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['rui@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer']]) await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  const save = async (collection, record, base) => (await call({ path: 'save', collection, record, base }, ANA)).id;
  const data = (who) => call({ path: 'data' }, who || ANA);
  const today = S.todayIn('Europe/Lisbon'), D = (k) => S.ymd(S.addDays(today, k)), wd = S.weekday(today);
  const club = await save('venues', { name: 'Riverside', courts: 2 });
  const nina = await save('coaches', { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club] });
  const rui = await save('coaches', { name: 'Rui', certLevel: 3, email: 'rui@hyve.pt', venueIds: [club] });
  const P = [];
  for (const n of ['One', 'Two', 'Three', 'Four', 'Tess', 'Tom']) P.push(await save('players', { name: n, level: 3, contact: '912000000', notes: 'secret' }));
  const [p1, p2, p3, p4, tess, tom] = P;
  const base = { venueId: club, coachId: nina, day: wd, start: '18:00', duration: 90, level: 3, capacity: 4, playerIds: [p1, p2, p3, p4] };
  const k = await save('classes', base);
  const other = await save('classes', Object.assign({}, base, { coachId: rui, start: '20:00', playerIds: [p2] }));
  const pause = (playerId, from, to, who, more) => call(Object.assign({ path: 'pause', playerId, from: D(from), to: to === null ? '' : D(to) }, more), who || ANA);
  const trial = (n) => call({ path: 'trial/book', playerId: tess, classId: k, date: D(n) }, ANA);

  console.log('\npausing');
  check('the class is full first', (await trial(7)).error === 'full');
  let r = await pause(p1, 1, 10);
  check('a pause is saved', r._status === 200 && DB.Pauses.length === 1, r);
  const id = r.id;
  check('the planner gets it', (await data()).pauses.some((x) => x.id === id && x.playerId === p1 && x.from === D(1) && x.to === D(10)));
  check('they keep the weekly seat', (await data()).classes.find((x) => x.id === k).playerIds.includes(p1));
  check('and a guest can use it those days, not after', (await trial(7))._status === 200 && (await call({ path: 'trial/book', playerId: tom, classId: k, date: D(7) }, ANA)).error === 'full' &&
    (await call({ path: 'trial/book', playerId: tom, classId: k, date: D(14) }, ANA)).error === 'full');
  check('not two pauses at once', (await pause(p1, 5, null)).error === 'overlap' && (await pause(p1, 10, 20)).error === 'overlap');
  check('one straight after is fine', (await pause(p1, 11, 12))._status === 200);
  check('stretching it over the next one is refused', (await pause(p1, 1, 11, ANA, { id })).error === 'overlap' && (await data()).pauses.find((x) => x.id === id).to === D(10));
  DB.Pauses = DB.Pauses.filter((x) => String(x.ROWID) === id);
  const both = await Promise.all([pause(p2, 3, 9), pause(p2, 5, null)]);
  check('two people at once: one is kept', DB.Pauses.filter((x) => String(x.PlayerId) === p2).length === 1 && both.filter((x) => x._status === 200).length === 1, both);
  DB.Pauses = DB.Pauses.filter((x) => String(x.ROWID) === id);
  check('bad dates are refused', (await pause(p3, 5, 1)).error === 'bad-dates');
  r = await pause(p3, 0, null);
  check('no end is sent as no date', (await data()).pauses.find((x) => x.id === r.id).to === '');
  await call({ path: 'pause/delete', id: r.id }, ANA);
  check('and can be removed', !DB.Pauses.some((x) => String(x.ROWID) === r.id));

  console.log('\nwho may');
  check('coaches and viewers may not', (await pause(p4, 1, 2, NINA))._status === 403 && (await call({ path: 'pause/delete', id }, VERA))._status === 403);
  check('another academy cannot', (await pause(p1, 20, 25, ZED))._status >= 400 && (await pause(null, 1, 2, ZED, { id }))._status === 404 &&
    (await call({ path: 'pause/delete', id }, ZED))._status === 404 && (await data(ZED)).pauses.length === 0 && DB.Pauses.length === 1);
  check('their coach sees it, another does not', (await data(NINA)).pauses.length === 1 && (await data(RUI)).pauses.length === 0);
  await call({ path: 'substitute', classId: k, date: D(7), coachId: rui }, ANA);
  check('a substitute sees it for the day they cover', (await data(RUI)).pauses.length === 1);
  await call({ path: 'substitute', classId: k, date: D(7), coachId: null }, ANA);

  console.log('\nnothing owed, nothing charged');
  await pause(p2, -20, 8);
  r = await call({ path: 'attendance', classId: k, date: D(0), marks: { [p2]: 'excused', [p3]: 'excused' } }, ANA);
  check('missing a session while paused earns no make-up', r.makeupsOwed === 1 && !DB.Makeups.some((m) => String(m.PlayerId) === p2), r);
  r = await call({ path: 'closure', closure: { classId: k, from: D(7), to: D(7), makeup: true } }, ANA);
  check('nor does a cancelled one', r.makeupsOwed === 2 && !DB.Makeups.some((m) => [p1, p2].includes(String(m.PlayerId))), r);
  const credit = { ROWID: '7777', AcademyId: A.id, PlayerId: p4, FromClassId: k, FromDate: S.addDays(today, -7), Reason: 'excused', Status: 'booked', ToClassId: other, ToDate: S.addDays(today, 14), ExpiresOn: S.addDays(today, 15) };
  DB.Makeups.push(credit);
  r = await pause(p4, 10, 40);
  const m = DB.Makeups.find((x) => x.ROWID === '7777');
  check('a make-up booked in those days is owed again', r.makeupsToRebook === 1 && m.Status === 'open' && !m.ToDate && Number(m.ExpiresOn) > S.addDays(today, 15), m);
  await call({ path: 'academy', name: 'The Hyve', rules: Object.assign({}, (await data()).academy.rules, { feeByWeekly: { 1: 60, 2: 100 }, pauseFee: 'days' }) }, ANA);
  DB.Pauses.length = 0;
  const next = F.addMonths(F.periodOf(today), 1), first = next * 100 + 1, last = F.dueDate(next, 31), days = last % 100;
  await call({ path: 'pause', playerId: p1, from: S.ymd(first), to: S.ymd(last) }, ANA);
  await call({ path: 'pause', playerId: p3, from: S.ymd(first), to: S.ymd(first + 9) }, ANA);
  r = await call({ path: 'fees/generate', period: F.pstr(next) }, ANA);
  const fee = (p) => DB.Charges.find((c) => String(c.PlayerId) === p);
  check('the month skips one and shortens the other', r.created === 3 && r.paused === 1 && !fee(p1) &&
    Number(fee(p3).Amount) === F.money(60 * (days - 10) / days) && fee(p3).Description === `1x/week ${days - 10}/${days}` && Number(fee(p4).Amount) === 60, r);
  check('a coach is not sent the fee rule', (await data()).academy.rules.pauseFee === 'days' && !('pauseFee' in (await data(NINA)).academy.rules));

  console.log('\ncleaning up');
  await call({ path: 'delete', collection: 'players', id: p3 }, ANA);
  check('deleting the player deletes their pauses', !DB.Pauses.some((x) => String(x.PlayerId) === p3) && DB.Pauses.length === 1);
  const log = DB.AuditLog.filter((x) => x.Action === 'pause');
  check('it is all in the activity log', log.length >= 6 && log.every((x) => !/One|Two|Three|Four/.test(x.Summary)), log.map((x) => x.Summary));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
