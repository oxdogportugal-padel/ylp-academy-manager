'use strict';
/**
 * Monthly fees — pure helpers. No imports, on purpose (like sessions.js).
 *
 * A charge is what one player owes for one month (or a one-off item such as a
 * tournament entry). Months travel as YYYYMM integers (202612) on the server
 * and in the Data Store, and as "YYYY-MM" strings in the browser. Dates are
 * YYYYMMDD integers, as in sessions.js.
 *
 * The prices are academy settings, never constants: a price per number of
 * classes a week, a currency and the day of the month fees fall due. A player
 * can carry their own monthly fee instead (a sibling discount, a scholarship).
 */

const FEE_DEFAULTS = {
  feeCurrency: 'EUR',
  feeDueDay: 8,          // fees for a month are due on this day of that month
  feeByWeekly: {},       // { "1": 45, "2": 80 } — classes a week → monthly price
  feeAuto: false,        // the background job creates each month's fees on the 1st
  pauseFee: 'days'       // a pause in part of a month: 'days' charges the days left, 'full' the whole month
};
const CURRENCIES = ['EUR', 'GBP', 'USD', 'CHF', 'BRL'];
const STATUSES = ['due', 'paid', 'waived'];
const METHODS = ['cash', 'mbway', 'transfer', 'card', 'other'];

const money = (v) => Math.round(Number(v) * 100) / 100;

function feeRules(r) {
  const o = { feeCurrency: FEE_DEFAULTS.feeCurrency, feeDueDay: FEE_DEFAULTS.feeDueDay, feeByWeekly: {},
    pauseFee: r && r.pauseFee === 'full' ? 'full' : FEE_DEFAULTS.pauseFee, auto: !!(r && r.feeAuto === true) };
  if (r && CURRENCIES.includes(r.feeCurrency)) o.feeCurrency = r.feeCurrency;
  const d = Number(r && r.feeDueDay);
  if (d >= 1 && d <= 28) o.feeDueDay = Math.round(d);
  const by = (r && r.feeByWeekly) || {};
  Object.keys(by).forEach((k) => {
    const n = Number(k), v = Number(by[k]);
    if (n >= 1 && n <= 7 && Math.round(n) === n && by[k] !== '' && by[k] !== null && v >= 0) o.feeByWeekly[String(n)] = money(v);
  });
  return o;
}

/* "2026-12" → 202612; anything else → 0 */
function pint(s) {
  if (typeof s === 'number') return s >= 190001 && s <= 299912 && s % 100 >= 1 && s % 100 <= 12 ? s : 0;
  const m = /^(\d{4})-(\d{2})$/.exec(String(s || ''));
  if (!m || +m[2] < 1 || +m[2] > 12) return 0;
  return +m[1] * 100 + +m[2];
}
/* 202612 → "2026-12" */
function pstr(p) { p = Number(p); return p ? `${Math.floor(p / 100)}-${String(p % 100).padStart(2, '0')}` : ''; }
/* the month a YYYYMMDD date falls in */
function periodOf(n) { return Math.floor(Number(n) / 100); }
function addMonths(p, k) {
  const y = Math.floor(p / 100), m = p % 100 - 1 + k;
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12 + 1;
  return yy * 100 + mm;
}
/* the due date of a month's fees: the due day, kept inside short months */
function dueDate(p, day) {
  const y = Math.floor(p / 100), m = p % 100;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return p * 100 + Math.min(Math.max(1, day || 1), last);
}

/* How many classes a week a player is in. */
function weeklyCount(playerId, classes) {
  return (classes || []).filter((k) => (k.playerIds || []).includes(playerId)).length;
}

/* What a player pays a month: their own fee if set, else the price list for
   the number of classes they are in. `amount` null means nobody set a price
   for that many classes a week — shown to the academy, never guessed. */
function feeFor(player, classes, rules) {
  const r = feeRules(rules);
  const weekly = weeklyCount(player.id, classes);
  if (player.monthlyFee !== null && player.monthlyFee !== undefined && player.monthlyFee !== '' && Number(player.monthlyFee) >= 0) {
    return { amount: money(player.monthlyFee), weekly, source: 'custom' };
  }
  if (!weekly) return { amount: null, weekly: 0, source: 'none' };
  const v = r.feeByWeekly[String(weekly)];
  return v === undefined ? { amount: null, weekly, source: 'unpriced' } : { amount: v, weekly, source: 'list' };
}

/* How much of a month a player is charged for: {active, days, share}. Pauses
   are {playerId, from, to} with "YYYY-MM-DD" or integer dates, no `to` = no
   end yet. A month spent entirely on a pause is never charged. */
function monthShare(playerId, period, pauses, rules) {
  const days = dueDate(period, 31) % 100, int = (v) => Number(String(v || 99991231).replace(/-/g, ''));
  const mine = (pauses || []).filter((x) => x.playerId === playerId);
  let active = 0;
  for (let d = 1; d <= days; d++) {
    const n = period * 100 + d;
    if (!mine.some((x) => int(x.from) <= n && int(x.to) >= n)) active++;
  }
  return { active, days, share: !active ? 0 : feeRules(rules).pauseFee === 'full' ? 1 : active / days };
}
/* What a monthly charge is for, as stored: "2x/week", "2x/week 12/31". */
function feeText(weekly, m) {
  return [weekly ? `${weekly}x/week` : '', m && m.share > 0 && m.share < 1 ? `${m.active}/${m.days}` : ''].filter(Boolean).join(' ');
}

/* The charges one "generate the month" makes. Everyone in a class, or with
   their own fee, gets one monthly charge — unless they already have one for
   that month. A fee of 0 makes no charge. Unpriced players are reported.
   Pauses take off the days away. Whoever pays by pack gets none. */
function planMonth({ players, classes, period, existing, rules, pauses, packs }) {
  const r = feeRules(rules);
  const have = new Set((existing || []).filter((c) => c.period === period && c.monthly).map((c) => c.playerId));
  const out = { create: [], unpriced: [], already: 0, free: 0, paused: 0, packs: 0 };
  (players || []).forEach((p) => {
    const f = feeFor(p, classes, rules);
    if (f.source === 'none') return;
    if (have.has(p.id)) { out.already++; return; }
    if (onPack(p.id, period, packs)) { out.packs++; return; }
    const m = monthShare(p.id, period, pauses, rules);
    if (!m.share) { out.paused++; return; }
    if (f.amount === null) { out.unpriced.push({ playerId: p.id, weekly: f.weekly }); return; }
    if (f.amount === 0) { out.free++; return; }
    const amount = money(f.amount * m.share);
    if (!amount) { out.paused++; return; }
    out.create.push({ playerId: p.id, playerName: p.name, amount, weekly: f.weekly, text: feeText(f.weekly, m),
                      dueOn: dueDate(period, r.feeDueDay) });
  });
  return out;
}

/* Two people creating the same month at the same moment can each write a fee
   for the same player. Which extra rows go: every monthly charge of a player
   beyond one. The one kept is the same whoever asks — a paid or waived one
   first, then the lowest id (ids do not follow time) — so both requests agree. `rows` are one month's
   charges: {id, playerId, monthly, status}. */
function extraMonthly(rows) {
  const by = {}, out = [];
  (rows || []).filter((c) => c.monthly).forEach((c) => { (by[c.playerId] = by[c.playerId] || []).push(c); });
  const lower = (a, b) => String(a.id).length - String(b.id).length || (String(a.id) < String(b.id) ? -1 : 1);
  Object.keys(by).forEach((p) => {
    const sorted = by[p].sort((a, b) => (a.status === 'due') - (b.status === 'due') || lower(a, b));
    sorted.slice(1).filter((c) => c.status === 'due').forEach((c) => out.push(c.id));
  });
  return out;
}

/* A status change, checked. Paying needs a method and a day; anything else
   clears them. Returns null when the request does not make sense. */
function statusChange(status, method, paidOn, today) {
  if (!STATUSES.includes(status)) return null;
  if (status !== 'paid') return { Status: status, Method: null, PaidOn: null };
  if (!METHODS.includes(method)) return null;
  const n = Number(paidOn) || today;
  if (n > today) return null;
  return { Status: 'paid', Method: method, PaidOn: n };
}

/* What was paid of a charge before it was settled, and what is left to pay.
   `parts` are its part payments: {amount}. */
function paidParts(parts) { return money((parts || []).reduce((a, x) => a + Number(x.amount), 0)); }
function owed(charge, parts) { return charge.status === 'due' ? money(charge.amount - paidParts(parts)) : 0; }

/* One payment over several charges, checked: `items` [{chargeId, amount}] and
   what is owed on each now. Returns [{chargeId, amount, settles}], or the code
   of what is wrong. */
function planPayment(items, owedBy) {
  if (!Array.isArray(items) || !items.length || items.length > 30) return 'bad-amount';
  const seen = new Set(), out = [];
  for (const it of items) {
    const id = String(it && it.chargeId), raw = Number(it && it.amount), amount = money(raw);
    if (seen.has(id) || !(amount > 0) || Math.abs(raw - amount) > 1e-9) return 'bad-amount';
    seen.add(id);
    if (!(owedBy[id] > 0)) return 'charge-changed';
    if (amount > owedBy[id]) return 'too-much';
    out.push({ chargeId: id, amount, settles: amount === owedBy[id] });
  }
  return out;
}

/* A coach's rate per hour in a month: the latest one that started by then.
   `rates` are {coachId, from, rate}, `from` 0 = since always. null = not set. */
function rateIn(rates, coachId, period) {
  const mine = (rates || []).filter((x) => x.coachId === coachId && x.from <= period).sort((a, b) => b.from - a.from);
  return mine.length ? mine[0].rate : null;
}

/* Whether a player pays by pack in a month: a pack that had started by then
   and was not ended before it. Using it up does not end it. `ended` 0 = open. */
function onPack(playerId, period, packs) {
  return (packs || []).some((k) => k.playerId === playerId && periodOf(k.from) <= period && (!k.ended || periodOf(k.ended) >= period));
}

/* What is left of each open pack. `packs` are {id, playerId, size, from, to,
   ended}, `marks` {playerId, date, status}, all with integer dates. A class
   attended uses one, from the oldest pack valid that day; a no-show does too
   when the academy says so (packNoShow), unless it earns a make-up anyway.
   Adds used, left, fullOn (the day the last one went) and state: open | used |
   expired | ended; `extra` counts classes attended with nothing left. */
function packUse(packs, marks, rules, today) {
  const r = rules || {}, noShow = !!r.packNoShow && r.makeupOnAbsence !== 'any';
  const out = (packs || []).map((k) => Object.assign({}, k, { used: 0, fullOn: 0, extra: 0 }));
  const open = out.filter((k) => !k.ended).sort((a, b) => a.from - b.from || (Number(a.id) < Number(b.id) ? -1 : 1));
  (marks || []).filter((m) => m.status === 'present' || (noShow && m.status === 'absent')).sort((a, b) => a.date - b.date).forEach((m) => {
    const mine = open.filter((k) => k.playerId === m.playerId && k.from <= m.date);
    const k = mine.find((x) => x.to >= m.date && x.used < x.size);
    if (k) { k.used++; if (k.used === k.size) k.fullOn = m.date; }
    else if (mine.length) mine[mine.length - 1].extra++;
  });
  out.forEach((k) => {
    k.left = k.size - k.used;
    k.state = k.ended ? 'ended' : !k.left ? 'used' : k.to < today ? 'expired' : 'open';
  });
  return out;
}

function isOverdue(charge, today) { return charge.status === 'due' && charge.dueOn && charge.dueOn < today; }

module.exports = {
  FEE_DEFAULTS, CURRENCIES, STATUSES, METHODS, money, feeRules, pint, pstr, periodOf, addMonths, dueDate,
  weeklyCount, feeFor, monthShare, feeText, planMonth, extraMonthly, statusChange, isOverdue, paidParts, owed, planPayment, rateIn, onPack, packUse
};
