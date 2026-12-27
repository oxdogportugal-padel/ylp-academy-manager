#!/usr/bin/env node
/* Regenerates every screenshot the guide uses, from the real client against
 * the fake API, so the manual always shows the app as it is.
 *   node manual/shots.js            English (default)
 *   LANG_UI=pt node manual/shots.js Portuguese interface
 * Writes manual/shots/*.png, then run: python3 manual/build.py
 * Invented names only — never point this at real player data. */
'use strict';
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', 'client');
const FAKE = path.join(__dirname, '..', 'tests', 'fake', 'fakeapi.js');
const LANG = process.env.LANG_UI || 'en';
/* English shots stay in shots/; any other language gets shots-<lang>/ */
const OUT = path.join(__dirname, LANG === 'en' ? 'shots' : 'shots-' + LANG);
const PORT = 8961, BASE = `http://localhost:${PORT}`;
fs.mkdirSync(OUT, { recursive: true });

const srv = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/__catalyst/sdk/init.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end('/*stub*/'); }
  const f = path.join(ROOT, url === '/' ? 'index.html' : url);
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end('nope'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(f));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* The real Catalyst widget cannot load offline; this stands in for it so the
   sign-in shot shows fields rather than a placeholder. */
function mockSignIn() {
  window.__API.mode.signedIn = false;
  window.__mockLogin = true;
  const iv = setInterval(() => {
    if (!window.catalyst) return;
    clearInterval(iv);
    window.catalyst.auth.signIn = (id) => {
      const el = document.getElementById(id); if (!el) return;
      el.style.minHeight = '0';
      el.innerHTML =
        '<label class="f"><span>' + (window.__LBL || ['Email', 'Password'])[0] + '</span><input class="inp" value="coordinator@academy.pt"></label>' +
        '<label class="f"><span>' + (window.__LBL || ['Email', 'Password'])[1] + '</span><input class="inp" type="password" value="0123456789"></label>' +
        '<button class="btn honey" style="width:100%;justify-content:center;margin-top:6px">→</button>';
    };
  }, 10);
}

/* A small academy with a past: marks, a cancelled session, fees and notes,
   dated around today. Invented names only. */
function seedHistory() {
  const D = window.__API.db, pt = window.__API.academy.language === 'pt', two = (n) => ('0' + n).slice(-2);
  const now = new Date(), day = (k) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
  const month = (k) => { const d = new Date(now.getFullYear(), now.getMonth() + k, 1); return `${d.getFullYear()}-${two(d.getMonth() + 1)}`; };
  const wd = (now.getDay() + 6) % 7;
  Object.assign(window.__API.academy.rules, { feeByWeekly: { 1: 45, 2: 80 }, feeCurrency: 'EUR', feeDueDay: 8, msgPayHow: 'MB Way 912 000 000', msgPhonePrefix: '351' });
  D.venues.push({ id: '1', name: 'Riverside', courts: 3 });
  D.coaches.push({ id: '2', name: 'Alex Reed', certLevel: 3, venueIds: ['1'], email: '' }, { id: '3', name: 'Sara Melo', certLevel: 2, venueIds: ['1'], email: '' });
  const pl = (id, name, level, contact, more) => D.players.push(Object.assign({ id, name, level, contact }, more));
  pl('10', 'Ana Lima', 3, '912 345 678'); pl('12', 'Carla Reis', 3, 'carla@example.com'); pl('13', 'Duarte Paz', 3.5, '913 222 333');
  pl('11', 'Tomás Sá', 3, '', { minor: true, guardianName: 'Marta Sá', guardianContact: '913 000 111', consent: { at: day(-60), by: '', method: 'email' } });
  pl('14', 'Eva Pinto', 3, '914 555 666'); pl('15', 'Filipe Nunes', 3, '915 777 888');
  const k = (id, coachId, d, start, playerIds) => D.classes.push({ id, venueId: '1', coachId, day: d, start, duration: 60, level: 3, capacity: null, playerIds });
  k('20', '2', wd, '18:00', ['10', '11', '12', '13']); k('21', '3', (wd + 5) % 7, '19:00', ['10', '14']); k('22', '3', (wd + 3) % 7, '18:30', ['15', '14']);
  const mark = (classId, playerId, date, status) => D.attendance.push({ id: String(300 + D.attendance.length), classId, playerId, date, status });
  ['present', 'present', 'excused', 'present', 'absent', 'present', 'present'].forEach((s, i) => mark('20', '10', day(-7 * (i + 1)), s));
  mark('20', '10', day(0), 'present'); mark('20', '11', day(0), 'excused'); mark('20', '12', day(0), 'present');
  const owed = (id, playerId, fromClassId, fromDate, reason) => D.makeups.push({ id, playerId, fromClassId, fromDate, reason, closureId: null, status: 'open', toClassId: null, toDate: null, expires: day(24) });
  owed('50', '11', '20', day(0), 'excused'); owed('51', '10', '20', day(-21), 'excused');
  pl('16', 'Leo Pinto', 3, '916 111 222'); pl('17', 'Rita Vaz', 3, '917 333 444');
  D.trials.push({ id: '90', playerId: '16', classId: '20', date: day(-7), outcome: '' }, { id: '91', playerId: '17', classId: '21', date: day(5), outcome: '' },
    { id: '92', playerId: null, classId: '20', date: day(-70), outcome: 'joined' }, { id: '93', playerId: null, classId: '20', date: day(-90), outcome: 'joined' }, { id: '94', playerId: null, classId: '20', date: day(-95), outcome: 'no' });
  mark('20', '16', day(-7), 'present');
  const fee = (playerId, name, period, amount, paid) => D.charges.push({ id: String(600 + D.charges.length), playerId, playerName: name, period, kind: 'monthly', description: amount === 80 ? '2x/week' : '1x/week', amount,
    status: paid ? 'paid' : 'due', dueOn: paid ? period + '-08' : day(-9) < period + '-08' ? day(-9) : period + '-08', paidOn: paid ? period + '-05' : '', method: paid || '', note: '' });
  fee('10', 'Ana Lima', month(0), 80); fee('11', 'Tomás Sá', month(0), 45); fee('12', 'Carla Reis', month(0), 45, 'mbway');
  fee('13', 'Duarte Paz', month(0), 45, 'cash'); fee('14', 'Eva Pinto', month(0), 80, 'transfer'); fee('15', 'Filipe Nunes', month(0), 45, 'mbway');
  fee('10', 'Ana Lima', month(-1), 80, 'mbway');
  D.charges.find((c) => c.playerId === '11').parts = [{ id: '690', amount: 20, method: 'cash', paidOn: day(-2) }];
  D.invoicing = { name: 'InvoiceXpress', status: 'ready', account: 'Riverside Padel, Lda', taxId: '', series: 'RPA', warnings: [], options: { auto: true, email: true, item: 'x', tax: { name: 'IVA23' } } };
  D.charges.filter((c) => c.status === 'paid' && c.period === month(0)).forEach((c, i) => D.invoices.push({ id: String(700 + i), chargeId: c.id, partId: null, credit: false, forId: null, amount: c.amount, status: 'issued', number: 'FR RPA/' + (41 + i), emailed: true, issuedOn: day(-3), problem: '' }));
  D.coachRates.push({ coachId: D.coaches[0].id, from: '', rate: 18 }, { coachId: D.coaches[1].id, from: '', rate: 15 });
  D.coachPaid.push({ id: '691', coachId: D.coaches[0].id, coach: '', period: month(-1), amount: 60, method: 'transfer', paidOn: day(-3) });
  D.packs.push({ id: '692', playerId: '17', size: 10, from: day(-60), to: '', chargeId: null, ended: '' });
  [-56, -49, -42, -35].forEach((n) => mark('21', '17', day(n), 'present'));
  const note = (id, kind, body, k2) => D.notes.push({ id, playerId: '10', kind, body, notedOn: day(k2), authorEmail: 'sara@hyve.pt', author: 'Sara' });
  note('70', 'level', '2.5', -200); note('71', 'level', '2.5 → 3', -40);
  note('72', 'note', pt ? 'O vólei de esquerda está muito melhor' : 'Backhand volley much better', -12);
}

(async () => {
  await new Promise((r) => srv.listen(PORT, r));
  /* the browser process language decides how <input type=time> reads (19:00 vs 07:00 PM) */
  const UI_LOCALE = LANG === 'en' ? 'en-GB' : LANG + '-' + LANG.toUpperCase();
  const launch = { args: ['--lang=' + UI_LOCALE], env: Object.assign({}, process.env, { LANG: UI_LOCALE.replace('-', '_') + '.UTF-8', LANGUAGE: UI_LOCALE.replace('-', '_') }) };
  const browser = await chromium.launch(Object.assign(launch, process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})).catch(() => chromium.launch(launch));
  const mk = async (opts, setup) => {
    /* the guide's own language and region, so times read 19:00, not 07:00 PM */
    const locale = LANG === 'en' ? 'en-GB' : LANG + '-' + LANG.toUpperCase();
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, colorScheme: 'light', locale }, opts || {}));
    const p = await ctx.newPage();
    await p.addInitScript({ path: FAKE });
    await p.addInitScript(`window.__API.academy.name='Riverside Padel Academy';window.__API.academy.language=${JSON.stringify(LANG)};localStorage.setItem('bandeja.lang',${JSON.stringify(LANG)});`);
    if (setup) await p.addInitScript(setup);
    await p.goto(BASE + '/', { waitUntil: 'load' }); await sleep(700);
    return p;
  };
  const shot = async (p, name, el) => {
    const file = path.join(OUT, name + '.png');
    if (el) await p.locator(el).first().screenshot({ path: file });
    else await p.screenshot({ path: file });
    console.log('  ' + name);
  };
  const seed = async (p, phone) => {
    const nav = phone ? '#bnav' : '#tabs';
    await p.locator(`${nav} [data-id="manage"]`).click(); await sleep(200);
    await p.locator('[data-act="loadDemo"]').first().click(); await sleep(200);
    await p.locator('[data-act="saveModal"]').click();
    await p.waitForFunction(() => window.__API.db.classes.length >= 9 && window.__API.db.requests.length >= 3, { timeout: 20000 });
    await sleep(3300);
    return nav;
  };

  // sign-in
  const LBL = { pt: ['Endereço de email', 'Palavra-passe'], es: ['Correo electrónico', 'Contraseña'], fr: ['Adresse e-mail', 'Mot de passe'] }[LANG];
  let p = await mk({ viewport: { width: 1100, height: 760 }, locale: LANG === 'en' ? 'en-GB' : LANG + '-' + LANG.toUpperCase() },
    'window.__LBL=' + JSON.stringify(LBL || null) + ';(' + mockSignIn.toString() + ')();');
  await sleep(500); await shot(p, 'signin'); await p.context().close();

  // first-login tour
  p = await mk(null, () => { window.__API.academy.tutorialDone = false; });
  await sleep(300); await shot(p, 'tour-welcome');
  await p.locator('#tourNext').click(); await sleep(250); await shot(p, 'tour-step');
  await p.keyboard.press('Escape'); await sleep(200);

  // Home on an empty academy, and the guided setup
  await p.locator('#tabs [data-id="home"]').click(); await sleep(250);
  await shot(p, 'home-empty');
  await p.locator('[data-act="onbStart"]').click(); await sleep(500);
  await shot(p, 'onb-step');
  await p.locator('[data-act="onbExit"]').click(); await sleep(250);

  // empty academy: the checklist
  await p.locator('#tabs [data-id="manage"]').click(); await sleep(200);
  await p.locator('.sub [data-id="academy"]').click(); await sleep(200);
  await shot(p, 'checklist', 'main .card');

  // seeded week
  const nav = await seed(p);
  await p.locator(`${nav} [data-id="home"]`).click(); await sleep(400);
  await p.screenshot({ path: path.join(OUT, 'home.png'), fullPage: true }); console.log('  home');
  await p.locator(`${nav} [data-id="calendar"]`).click(); await sleep(400);
  await p.screenshot({ path: path.join(OUT, 'calendar.png'), fullPage: true }); console.log('  calendar');
  await p.locator('.ev', { hasText: '18:30' }).first().click(); await sleep(300);
  await shot(p, 'class-detail', '#modalBox');
  await p.locator('[data-act="moveClass"]').click(); await sleep(300);
  await shot(p, 'move', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(200);

  await p.locator('[data-act="toggleFilters"]').click(); await sleep(200);
  await p.locator('[data-act="toggleFree"]').click(); await sleep(300);
  await p.screenshot({ path: path.join(OUT, 'filters.png'), clip: { x: 0, y: 0, width: 1280, height: 560 } }); console.log('  filters');
  await p.locator('[data-act="toggleFree"]').click(); await sleep(150);
  await p.locator('[data-act="toggleFilters"]').click(); await sleep(150);

  await p.locator('[data-act="newClass"]').first().click(); await sleep(250);
  const alex = await p.$$eval('#kCoach option', (o) => (o.find((x) => /Alex/.test(x.textContent)) || {}).value);
  if (alex) await p.selectOption('#kCoach', alex);
  await p.selectOption('#kDay', '0'); await p.fill('#kStart', '19:00');
  await p.locator('[data-act="saveModal"]').click(); await sleep(250);
  await shot(p, 'new-class', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);

  await p.locator(`${nav} [data-id="place"]`).click(); await sleep(250);
  await p.fill('#ppName', 'Mariana');
  await p.$eval('#ppLevel', (e) => { e.value = '3'; e.dispatchEvent(new Event('input')); });
  await p.locator('[data-multi="ppDays"][data-val="1"]').click();
  await p.locator('[data-multi="ppDays"][data-val="0"]').click();
  await p.locator('[data-multi="ppDays"][data-val="2"]').click();
  await shot(p, 'place-form', 'main .card');
  await p.locator('[data-act="ppSearch"]').click(); await sleep(350);
  const box = await p.locator('main .wrap').boundingBox();
  const form = await p.locator('main .card').first().boundingBox();
  await p.screenshot({ path: path.join(OUT, 'place-results.png'), fullPage: true,
    clip: { x: box.x, y: form.y + form.height + 4, width: box.width, height: Math.min(620, box.height - form.height) } });
  console.log('  place-results');

  await p.locator(`${nav} [data-id="waitlist"]`).click(); await sleep(300);
  await shot(p, 'waitlist', 'main .wrap');

  await p.locator(`${nav} [data-id="manage"]`).click(); await sleep(200);
  await shot(p, 'settings', 'main .card');
  await p.locator('[data-act="sub"][data-id="players"]').click(); await sleep(200);
  await shot(p, 'manage-players', 'main .wrap');
  /* an under-18 with guardian and consent — invented names only */
  await p.locator('[data-act="newPlayer"]').click(); await sleep(250);
  await p.fill('#pName', 'Tomás R.'); await p.check('#pMinor'); await p.fill('#pGName', 'Rita R.');
  await p.fill('#pGContact', '912 345 678'); await p.check('#pConsent'); await p.selectOption('#pConsentMethod', 'signed form');
  await shot(p, 'player-minor', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);
  /* invented court hours, only typed into the form: closed without saving */
  await p.locator('.sub [data-id="venues"]').click(); await sleep(200);
  await p.locator('[data-act="editVenue"]').first().click(); await sleep(250);
  await p.locator('[data-act="addHours"]').click();
  for (const d of [1, 3]) await p.locator(`[data-multi="hrs0"][data-val="${d}"]`).click();
  await p.locator('[data-act="addHours"]').click();
  await p.locator('[data-multi="hrs1"][data-val="5"]').click();
  await p.fill('#hrsF1', '09:00'); await p.fill('#hrsT1', '13:00'); await p.fill('#hrsC1', '2');
  await shot(p, 'court-hours', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await p.locator('.sub [data-id="coaches"]').click(); await sleep(200);
  await p.locator('[data-act="editCoach"]').first().click(); await sleep(250);
  await p.fill('#cEmail', 'alex.reed@academy.pt');
  await shot(p, 'coach-email', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await p.locator('.sub [data-id="academy"]').click(); await sleep(150);
  await p.locator('[data-act="editAcademy"]').first().click(); await sleep(250);
  await shot(p, 'rules', '#modalBox');
  await p.context().close();

  // attendance, make-ups, payments, the player card and messages
  p = await mk({ viewport: { width: 1280, height: 1100 } }, seedHistory);
  const tab = async (id) => { await p.locator(`#tabs [data-id="${id}"]`).click(); await sleep(300); };
  await tab('calendar');
  await p.locator('.ev[data-id="20"]').click(); await sleep(300);
  await shot(p, 'session', '#modalBox');
  await p.locator('[data-act="pickSub"]').click(); await sleep(300);
  await shot(p, 'substitute', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await tab('waitlist'); await shot(p, 'makeups', '#makeups'); await shot(p, 'trials', '#trials');
  await tab('payments'); await shot(p, 'payments', 'main .wrap');
  await p.locator('[data-act="invList"]').last().click(); await sleep(200); await shot(p, 'invoices', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await p.locator('[data-act="payFilter"][data-id="owed"]').click(); await sleep(200);
  await p.locator('[data-act="payFamily"]').first().click(); await sleep(250); await shot(p, 'pay-part', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await p.locator('[data-act="payFilter"][data-id="packs"]').click(); await sleep(200); await shot(p, 'packs', 'main .wrap');
  await p.locator('[data-act="payFilter"][data-id="all"]').click(); await sleep(200);
  await p.locator('[data-act="remindOverdue"]').click(); await sleep(400);
  await shot(p, 'messages', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await tab('manage'); await p.locator('.sub [data-id="players"]').click(); await sleep(200);
  await p.locator('.plink', { hasText: 'Ana Lima' }).first().click(); await sleep(600);
  await shot(p, 'player-card', '#modalBox');
  await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await p.locator('.sub [data-id="summary"]').click(); await sleep(500); await p.locator('[data-act="sumPrev"]').click(); await sleep(500);
  await shot(p, 'summary', '#summary');
  await p.locator('.sub [data-id="hours"]').click(); await sleep(500);
  await p.locator('[data-act="hrsPrev"]').click(); await sleep(500);
  await shot(p, 'coach-hours', 'main .wrap');
  await p.context().close();

  // phone
  p = await mk({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const pn = await seed(p, true);
  await p.locator(`${pn} [data-id="calendar"]`).click(); await sleep(300);
  await shot(p, 'mobile');
  await p.locator(`${pn} [data-id="waitlist"]`).click(); await sleep(300);
  await shot(p, 'mobile-waitlist');
  await p.context().close();

  await browser.close(); srv.close();
  console.log('shots written to', OUT);
})().catch((e) => { console.error(e); process.exit(1); });
