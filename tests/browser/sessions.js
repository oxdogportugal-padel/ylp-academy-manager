/* Dated sessions in the planner: the week navigator, attendance, cancelling one
   session, make-up classes and closed days. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8957, BASE=`http://localhost:${PORT}`;
const srv=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url==='/__catalyst/sdk/init.js'){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end('/*stub*/');}
  const f=path.join(root,url==='/'?'index.html':url);
  if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end('nope');}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}); res.end(fs.readFileSync(f));
});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;
const ok=(n,c,x)=>{ if(c){pass++;console.log('  ok   '+n);} else {fail++;console.log('  FAIL '+n+(x!==undefined?'  → '+JSON.stringify(x):''));} };
let browser;
async function page(setup,opts={}){
  const ctx=await browser.newContext(Object.assign({viewport:{width:1280,height:900},locale:'en-GB'},opts));
  const p=await ctx.newPage(); p.errs=[]; p.on('pageerror',e=>p.errs.push(String(e)));
  await p.addInitScript({path:SCRATCH+'fakeapi.js'});
  await p.addInitScript(setup||'');
  return p;
}
const db=(p,f)=>p.evaluate(f);
const closeDlg=async p=>{ if(await p.locator('.scrim').count()) await p.locator('.scrim').click({position:{x:4,y:4}}); await sleep(200); };

/* today is pinned so every run sees the same week: Wednesday 9 December 2026 */
const TODAY='2026-12-09';
const SEED=`window.__API.mode.today='${TODAY}';
  const D=window.__API.db;
  D.venues.push({id:'1',name:'Riverside',courts:2});
  D.coaches.push({id:'2',name:'Alex Reed',certLevel:3,venueIds:['1'],email:'nina@hyve.pt'},
                 {id:'3',name:'Sam Hale',certLevel:3,venueIds:['1'],email:''});
  for(let i=0;i<6;i++) D.players.push({id:String(10+i),name:'Player '+i,level:3});
  D.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:60,level:3,capacity:null,playerIds:['10','11','12','13']},
                 {id:'21',venueId:'1',coachId:'3',day:3,start:'19:00',duration:60,level:3,capacity:null,playerIds:['14']});`;

(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());

  console.log('\nsessions — owner');
  let p=await page(SEED);
  await p.clock.install({time:new Date('2026-12-09T12:00:00')});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  /* Monday 7 Dec and Thursday 3 Dec happened (the last seven days) and nobody took attendance */
  const attn=await p.locator('.arow').allInnerTexts();
  ok('Home asks for the attendance not taken', attn.some(x=>/2 sessions this week without attendance/.test(x)), attn);

  await p.locator('#tabs [data-id="calendar"]').click(); await sleep(300);
  ok('the calendar has a week navigator', await p.locator('.weeknav').count()===1);
  ok('it starts on this week, 7–13', /This week\s*7–13/.test(await p.locator('.wklabel').innerText()));
  ok('day headers carry the date', /Wed\s*9/.test(await p.locator('.calhead .today').innerText()));
  await p.locator('[data-act="weekNext"]').click(); await sleep(150);
  ok('› moves to next week', /Next week\s*14–20/.test(await p.locator('.wklabel').innerText()));
  ok('next week is not marked today', await p.locator('.calhead .today').count()===0);
  await p.locator('.wklabel').click(); await sleep(150);
  ok('the label brings it back to this week', /This week/.test(await p.locator('.wklabel').innerText()));

  /* Monday's class, this week (already happened) */
  await p.locator('.ev[data-id="20"]').click(); await sleep(300);
  ok('the class opens on its dated session', /Monday,? 7 December/.test(await p.locator('.sesshead').innerText()));
  ok('each player has Here / No-show / Excused', await p.locator('.prow .seg').count()===4);
  await p.screenshot({path:`${OUT}/session-detail.png`});
  await p.locator('.prow .seg').nth(1).locator('button.excused').click(); await sleep(500);
  ok('an excused absence is saved', await db(p,()=>window.__API.db.attendance.some(a=>a.playerId==='11'&&a.status==='excused'&&a.date==='2026-12-07')));
  ok('…and earns a make-up class', await db(p,()=>window.__API.db.makeups.filter(m=>m.status==='open').length)===1);
  ok('the dialog follows the server', await p.locator('.prow .seg').nth(1).locator('button.excused.on').count()===1);
  await p.locator('[data-act="allHere"]').click(); await sleep(500);
  const marks=await db(p,()=>window.__API.db.attendance.filter(a=>a.date==='2026-12-07').map(a=>a.status).sort());
  ok('"Everyone here" marks the rest present, keeping the excused one', JSON.stringify(marks)===JSON.stringify(['excused','present','present','present']), marks);
  ok('seats that day count the absence', /3 of 4 seats taken that day/.test(await p.locator('.sess').innerText()));
  await p.locator('[data-act="sessNext"]').click(); await sleep(200);
  ok('› moves the dialog to the next session', /Monday,? 14 December/.test(await p.locator('.sesshead').innerText()));
  ok('a future session cannot be marked present', await p.locator('.prow .seg button.present[disabled]').count()===4);
  await p.locator('[data-act="cancelSession"]').click(); await sleep(250);
  await p.locator('#csReason').fill('Court repairs');
  await p.locator('[data-act="saveModal"]').click(); await sleep(700);
  ok('cancelling one session writes a one-day closure', await db(p,()=>{const c=window.__API.db.closures[0]; return c&&c.classId==='20'&&c.from==='2026-12-14'&&c.to==='2026-12-14'&&c.makeup;}));
  ok('…owing each of its four players a make-up', await db(p,()=>window.__API.db.makeups.filter(m=>m.reason==='cancelled').length)===4);
  ok('the dialog shows it cancelled, with an undo', /This session is cancelled\./.test(await p.locator('.sess').innerText()) && await p.locator('[data-act="reopenSession"]').count()===1);
  await closeDlg(p);
  await p.locator('[data-act="weekNext"]').click(); await sleep(200);
  ok('the calendar shows that session cancelled', await p.locator('.ev.closed[data-id="20"]').count()===1 && /Cancelled/.test(await p.locator('.ev.closed').innerText()));
  await p.screenshot({path:`${OUT}/session-cancelled-week.png`});

  /* the waiting list lists what is owed and books it */
  await p.locator('#tabs [data-id="waitlist"]').click(); await sleep(300);
  ok('the waiting list opens with the make-up classes', /Make-up classes · 5/.test(await p.locator('#makeups h3').innerText()));
  ok('the tab badge counts them', /5/.test(await p.locator('#tabs [data-id="waitlist"]').innerText()));
  await p.locator('#makeups [data-act="findMakeup"]').first().click(); await sleep(300);
  const opts=await p.locator('[data-act="bookMakeup"]').count();
  ok('"Find a session" offers sessions with a free seat', opts>0, opts);
  ok('…never a session of their own class', await p.locator('[data-act="bookMakeup"][data-k="20"]').count()===0);
  await p.screenshot({path:`${OUT}/makeup-find.png`});
  const pick=await p.locator('[data-act="bookMakeup"]').first().evaluate(b=>({k:b.dataset.k,date:b.dataset.date}));
  await p.locator('[data-act="bookMakeup"]').first().click(); await sleep(600);
  ok('one tap books it', await db(p,()=>window.__API.db.makeups.filter(m=>m.status==='booked').length)===1);
  ok('the booked one moves under "Booked"', /Booked/.test(await p.locator('#makeups').innerText()));

  /* the guest appears in that session */
  await p.locator('#tabs [data-id="calendar"]').click(); await sleep(200);
  await p.locator('.wklabel').click(); await sleep(100);
  const weeks=Math.floor((Date.parse(pick.date)-Date.parse('2026-12-07'))/864e5/7);
  for(let i=0;i<weeks;i++){ await p.locator('[data-act="weekNext"]').click(); await sleep(80); }
  await p.locator(`.ev[data-id="${pick.k}"][data-date="${pick.date}"]`).click(); await sleep(300);
  ok('the make-up player shows in that session', await p.locator('.prow.guest').count()===1);
  ok('…and takes a seat that day', /2 of 4 seats taken that day/.test(await p.locator('.sess').innerText()));
  await closeDlg(p);

  /* closed days */
  await p.locator('#tabs [data-id="manage"]').click(); await sleep(150);
  await p.locator('.sub [data-id="closures"]').click(); await sleep(200);
  ok('Manage has Closed days, listing the cancelled session', /Court repairs/.test(await p.locator('main').innerText()));
  await p.locator('[data-act="newClosure"]').click(); await sleep(250);
  await p.locator('#clFrom').fill('2026-12-24'); await p.locator('#clTo').fill('2026-12-31');
  await p.locator('#clReason').fill('Christmas');
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('a holiday for the whole academy is saved', await db(p,()=>window.__API.db.closures.some(c=>c.reason==='Christmas'&&!c.classId&&!c.venueId)));
  await p.screenshot({path:`${OUT}/closed-days.png`});
  const n0=await db(p,()=>window.__API.db.makeups.length);
  await p.locator('.listrow',{hasText:'Court repairs'}).locator('[data-act="delClosure"]').click(); await sleep(250);
  await p.locator('[data-act="confirmYes"], .modal [data-act="saveModal"]').first().click(); await sleep(600);
  ok('reopening withdraws the make-ups nobody booked', await db(p,()=>window.__API.db.makeups.length)<n0 &&
     await db(p,()=>window.__API.db.makeups.filter(m=>m.status==='booked').length)===1);

  /* the rules */
  await p.locator('.sub [data-id="academy"]').click(); await sleep(150);
  ok('Academy shows the make-up rule', /Make-up classes/.test(await p.locator('main').innerText()));
  await p.locator('[data-act="editAcademy"]').first().click(); await sleep(250);
  await p.locator('#acMkRule').selectOption('any'); await p.locator('#acMkDays').fill('45');
  await p.locator('[data-act="saveModal"]').click(); await sleep(500);
  ok('the make-up rule is saved with the academy rules', await db(p,()=>{const r=window.__API.academy.rules; return r.makeupOnAbsence==='any'&&r.makeupValidDays===45;}));
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nsessions — coach on a phone');
  p=await page(SEED+`window.__API.mode.role='coach'; window.__API.mode.coachId='2';`,{viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await p.clock.install({time:new Date('2026-12-09T12:00:00')});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('the coach is asked for the attendance', (await p.locator('.arow').allInnerTexts()).some(x=>/without attendance/.test(x)));
  await p.locator('.arow [data-act="openSession"]').click(); await sleep(300);
  ok('one tap opens that session', /Monday,? 7 December/.test(await p.locator('.sesshead').innerText()));
  ok('the coach can mark their own class', await p.locator('.prow .seg').count()===4);
  ok('…but cannot cancel it', await p.locator('[data-act="cancelSession"]').count()===0);
  await p.locator('[data-act="allHere"]').click(); await sleep(500);
  ok('"Everyone here" works for the coach', await db(p,()=>window.__API.db.attendance.filter(a=>a.status==='present').length)===4);
  await p.screenshot({path:`${OUT}/session-coach-phone.png`});
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nsessions — viewer');
  p=await page(SEED+`window.__API.mode.role='viewer';`);
  await p.clock.install({time:new Date('2026-12-09T12:00:00')});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('a viewer is not asked for attendance', !(await p.locator('.arow').allInnerTexts()).some(x=>/attendance/.test(x)));
  await p.locator('#tabs [data-id="calendar"]').click(); await sleep(200);
  await p.locator('.ev[data-id="20"]').click(); await sleep(300);
  ok('a viewer sees the session but no attendance buttons', await p.locator('.sess').count()===1 && await p.locator('.seg').count()===0);
  ok('…and no cancel', await p.locator('[data-act="cancelSession"]').count()===0);
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  await browser.close(); srv.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
