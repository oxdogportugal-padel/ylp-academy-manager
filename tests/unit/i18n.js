/* Every string the planner puts on screen goes through t(), keyed by its
   English text. This fails if any key lacks a Portuguese, Spanish or French
   entry, or if a translation drops or invents a {placeholder} — the two ways a
   translation goes wrong silently. No browser needed. */
'use strict';
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'client', 'index.html'), 'utf8');

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (x !== undefined ? '  → ' + JSON.stringify(x) : '')); } };

const src = html.match(/var I18N=(\{[\s\S]*?\n\});/);
ok('the page carries a translation table', !!src);
const I18N = Function('return ' + src[1])();

const keys = new Set();
const re = /\bt\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/g;
let m;
while ((m = re.exec(html))) keys.add(JSON.parse('"' + (m[1] !== undefined ? m[1] : m[2].replace(/"/g, '\\"')) + '"'));
/* keys that reach t() through a variable rather than a literal */
['Home', 'Calendar', 'Place a player', 'Interactive Guided Tour', 'Place', 'Waiting list', 'Waiting', 'Manage',
 'Academy', 'Clubs', 'Coaches', 'Players', 'Classes', 'Closed days', 'Coach hours', 'trial', 'make-up', 'Your trial class', 'This player already has a weekly class.',
 /* MARK_LABEL, MARK_HINT, MAKEUP_RULE_LABEL */
 'Here', 'No-show', 'Excused', 'Came to the session', 'Did not come and did not let us know', 'Let us know in advance',
 'Only when the player lets us know', 'For any absence', 'Never',
 /* payments: tab labels, filters, METHOD_LABEL, REFUSAL */
 'Who owes', 'Packs', 'Someone else has just sold this player a pack.', 'This pack has payments. Undo them first.', 'Check the number of classes.', 'Someone else has just recorded a payment to this coach.', 'Someone else has just changed one of these charges. Check what is still unpaid.', 'More than that is already paid. Remove the part payment first.', 'Undo the payment first.',
 'Payments', 'Fees', 'All', 'Unpaid', 'Paid', 'Cash', 'MB Way', 'Bank transfer', 'Card', 'Other',
 'Check the hours.', 'This player already has a pause on some of those days.', 'Someone else has just chosen a substitute.', 'Another coach for one class', 'Check the month.', 'Check the payment method and date.',
 /* MSG_SUBJECT */
 'Class cancelled', 'Make-up class booked', 'Fee reminder', 'Message from {academy}',
 /* REFUSAL */
  'You no longer have access to this academy. Reload the page.',
 'No seat left in that session.', 'This make-up class has expired.', 'That session has already happened.', 'This make-up class is already booked.', 'The player is already in that session.', 'That date is not a day this class runs.', 'A closure can cover at most a year.',
 'Someone else has already deleted that.', 'Something this refers to has been deleted. Check it and save again.', 'Something is missing or not valid. Check it and save again.',
 'Player', 'Level', 'Club', 'Wants', 'Booked', 'Availability', 'Day', 'Time', 'Seats', 'Coach',
 'save', 'delete',
 /* STEP_LABEL: the opening steps named when the splash stalls */
 'loading the sign-in service', 'checking your sign-in', 'getting a sign-in token',
 'asking who you are', 'loading your academy', 'drawing the planner'].forEach((k) => keys.add(k));
/* invoicing: INV_WHY and INV_WARN */
['INV_WHY', 'INV_WARN', 'REFUSAL'].forEach((n) => Object.values(Function('return ' + html.match(new RegExp('var ' + n + '=(\\{[\\s\\S]*?\\});'))[1])()).forEach((k) => keys.add(k)));
ok('found the strings', keys.size > 250, keys.size);

const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');
for (const lang of ['pt', 'es', 'fr']) {
  const d = I18N[lang] || {};
  const missing = [...keys].filter((k) => !d[k]);
  ok(`${lang}: every string translated`, missing.length === 0, missing.slice(0, 8));
  const bad = [...keys].filter((k) => d[k] && ph(d[k]) !== ph(k));
  ok(`${lang}: placeholders intact`, bad.length === 0, bad.slice(0, 5));
  const stale = Object.keys(d).filter((k) => !keys.has(k));
  ok(`${lang}: no leftover entries`, stale.length === 0, stale.slice(0, 5));
}

/* The plural rule drops "(s)" for one and keeps it otherwise. A Portuguese
   ending like "será(ão)" would come out as "seráão", so ban it at the source. */
const odd = [];
for (const lang of ['pt', 'es', 'fr']) Object.values(I18N[lang]).forEach((v) => {
  if (/[aeiouáéíóúãõâêôà]\([aeiouáéíóúãõâêô]/i.test(v)) odd.push(v);
});
ok('no vowel-on-vowel plural ending', odd.length === 0, odd);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
