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
  feeByWeekly: {}        // { "1": 45, "2": 80 } — classes a week → monthly price
};
const CURRENCIES = ['EUR', 'GBP', 'USD', 'CHF', 'BRL'];
const STATUSES = ['due', 'paid', 'waived'];
const METHODS = ['cash', 'mbway', 'transfer', 'card', 'other'];

const money = (v) => Math.round(Number(v) * 100) / 100;

function feeRules(r) {
  const o = { feeCurrency: FEE_DEFAULTS.feeCurrency, feeDueDay: FEE_DEFAULTS.feeDueDay, feeByWeekly: {} };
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

/* The charges one "generate the month" makes. Everyone in a class, or with
   their own fee, gets one monthly charge — unless they already have one for
   that month. A fee of 0 makes no charge. Unpriced players are reported. */
function planMonth({ players, classes, period, existing, rules }) {
  const r = feeRules(rules);
  const have = new Set((existing || []).filter((c) => c.period === period && c.monthly).map((c) => c.playerId));
  const out = { create: [], unpriced: [], already: 0, free: 0 };
  (players || []).forEach((p) => {
    const f = feeFor(p, classes, rules);
    if (f.source === 'none') return;
    if (have.has(p.id)) { out.already++; return; }
    if (f.amount === null) { out.unpriced.push({ playerId: p.id, weekly: f.weekly }); return; }
    if (f.amount === 0) { out.free++; return; }
    out.create.push({ playerId: p.id, playerName: p.name, amount: f.amount, weekly: f.weekly,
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

function isOverdue(charge, today) { return charge.status === 'due' && charge.dueOn && charge.dueOn < today; }

module.exports = {
  FEE_DEFAULTS, CURRENCIES, STATUSES, METHODS, money, feeRules, pint, pstr, periodOf, addMonths, dueDate,
  weeklyCount, feeFor, planMonth, extraMonthly, statusChange, isOverdue
};
