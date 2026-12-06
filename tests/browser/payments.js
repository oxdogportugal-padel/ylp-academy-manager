/* Payments: price list, creating the month's fees, marking paid, one-off
   charges, waiving, CSV export, and who sees money. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8958, BASE=`http://localhost:${PORT}`;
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
  const ctx=await browser.newContext(Object.assign({viewport:{width:1280,height:900},locale:'en-GB',acceptDownloads:true},opts));
  const p=await ctx.newPage(); p.errs=[]; p.on('pageerror',e=>p.errs.push(String(e)));
  await p.addInitScript({path:SCRATCH+'fakeapi.js'});
  await p.addInitScript(setup||'');
  await p.clock.install({time:new Date('2026-12-09T12:00:00')});
  return p;
}
const db=(p,f)=>p.evaluate(f);
const closeDlg=async p=>{ if(await p.locator('.scrim').count()) await p.locator('.scrim').click({position:{x:4,y:4}}); await sleep(200); };
const kpis=p=>p.$$eval('.kpi',k=>k.map(x=>x.querySelector('.kpiv').textContent));

const SEED=`window.__API.mode.today='2026-12-09';
  const A=window.__API.academy; A.rules=Object.assign({},A.rules,{feeByWeekly:{1:45,2:80},feeDueDay:8,feeCurrency:'EUR'});
  const D=window.__API.db;
  D.venues.push({id:'1',name:'Riverside',courts:2});
  D.coaches.push({id:'2',name:'Alex Reed',certLevel:3,venueIds:['1'],email:'nina@hyve.pt'});
  ['Ana Lima','Bruno Sá','Carla Reis','Duarte Paz','Eva Melo'].forEach((n,i)=>D.players.push({id:String(10+i),name:n,level:3,monthlyFee:i===3?30:null}));
  D.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:60,level:3,capacity:null,playerIds:['10','11','12']},
                 {id:'21',venueId:'1',coachId:'2',day:3,start:'19:00',duration:60,level:3,capacity:null,playerIds:['11']});`;

(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());

  console.log('\npayments — owner');
  let p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  let attn=await p.locator('.arow').allInnerTexts();
  ok('Home says this month\'s fees are not created yet', attn.some(x=>/December 2026 fees not created yet/.test(x)), attn);
  ok('owners have a Payments tab', await p.locator('#tabs [data-id="payments"]').count()===1);
  await p.locator('#tabs [data-id="payments"]').click(); await sleep(300);
  ok('it opens on this month', /December 2026/.test(await p.locator('.wklabel').innerText()));
  const gen=await p.locator('#feeGenerate').innerText();
  ok('it offers to create the month: 4 players, €200', /4 players without a December 2026 fee yet/.test(gen) && /€200\.00/.test(gen), gen);
  await p.screenshot({path:`${OUT}/payments-empty.png`});
  await p.locator('[data-act="genFees"]').click(); await sleep(600);
  const ch=await db(p,()=>window.__API.db.charges.map(c=>c.playerId+':'+c.amount).sort().join(','));
  ok('one tap creates the fees from the price list and own fees', ch==='10:45,11:80,12:45,13:30', ch);
  ok('the create card goes away', await p.locator('#feeGenerate').count()===0);
  let k=await kpis(p);
  ok('expected €200, nothing received yet', k[0]==='€200.00' && k[1]==='€0.00' && k[2]==='€200.00', k);
  ok('the due day (the 8th) has passed: every fee shows overdue', await p.locator('.payrow .chip.bad').count()===4);
  ok('the description says how many classes', /Monthly fee · 2 classes a week/.test(await p.locator('.payrow',{hasText:'Bruno Sá'}).innerText()));

  await p.locator('.payrow',{hasText:'Ana Lima'}).locator('[data-act="payCharge"]').click(); await sleep(250);
  await p.locator('#pyMethod').selectOption('cash');
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('marking paid records how and when', await db(p,()=>{const c=window.__API.db.charges.find(c=>c.playerId==='10'); return c.status==='paid'&&c.method==='cash'&&c.paidOn==='2026-12-09';}));
  ok('the row says so', /Paid · Cash · 9 Dec/.test(await p.locator('.payrow',{hasText:'Ana Lima'}).innerText()));
  k=await kpis(p);
  ok('received and outstanding follow', k[1]==='€45.00' && k[2]==='€155.00', k);
  await p.locator('[data-act="payFilter"][data-id="unpaid"]').click(); await sleep(150);
  ok('the Unpaid filter hides the paid one', await p.locator('.payrow').count()===3);
  await p.locator('[data-act="payFilter"][data-id="all"]').click(); await sleep(150);
  await p.locator('.payrow',{hasText:'Ana Lima'}).locator('[data-act="unpayCharge"]').click(); await sleep(500);
  ok('Undo puts it back to unpaid', await db(p,()=>window.__API.db.charges.find(c=>c.playerId==='10').status)==='due');
  await p.locator('.payrow',{hasText:'Ana Lima'}).locator('[data-act="payCharge"]').click(); await sleep(250);
  ok('the dialog remembers the last method', await p.locator('#pyMethod').inputValue()==='cash');
  await p.locator('[data-act="saveModal"]').click(); await sleep(500);

  await p.locator('[data-act="newCharge"]').click(); await sleep(250);
  await p.locator('#chPlayer').selectOption('12'); await p.locator('#chDesc').fill('Tournament entry');
  await p.locator('#chAmount').fill('15,50'); await p.locator('#chDue').fill('2026-12-20');
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('a one-off charge, with a decimal comma', await db(p,()=>window.__API.db.charges.some(c=>c.kind==='other'&&c.amount===15.5&&c.playerId==='12')));
  ok('it is due later, so not overdue', /Due 20 Dec/.test(await p.locator('.payrow',{hasText:'Tournament entry'}).innerText()));

  await p.locator('.payrow',{hasText:'Duarte Paz'}).locator('[data-act="editCharge"]').click(); await sleep(250);
  await p.locator('[data-act="waiveCharge"]').click(); await sleep(500);
  ok('a fee can be waived', await db(p,()=>window.__API.db.charges.find(c=>c.playerId==='13').status)==='waived');
  k=await kpis(p);
  ok('a waived fee leaves the totals', k[0]==='€185.50', k);
  await p.locator('[data-act="genFees"]').count().then(n=>ok('creating again would not charge twice (nothing offered)', n===0));
  await p.screenshot({path:`${OUT}/payments-month.png`});

  const [dl]=await Promise.all([p.waitForEvent('download'),p.locator('[data-act="exportCharges"]').click()]);
  const csv=fs.readFileSync(await dl.path(),'utf8');
  ok('the CSV is named for the month', dl.suggestedFilename()==='bandeja-2026-12.csv', dl.suggestedFilename());
  ok('…has a header and one line per charge', csv.replace(/^﻿/,'').trim().split(/\r\n/).length===6, csv);
  ok('…and the paid one with its method', /Ana Lima,Monthly fee · 1 class a week,45\.00,Paid,2026-12-08,2026-12-09,Cash/.test(csv), csv.split('\r\n')[1]);

  await p.locator('[data-act="payPrev"]').click(); await sleep(200);
  ok('‹ goes to November', /November 2026/.test(await p.locator('.wklabel').innerText()));
  await p.locator('.wklabel').click(); await sleep(150);
  attn=null;
  await p.locator('#tabs [data-id="home"]').click(); await sleep(200);
  attn=await p.locator('.arow').allInnerTexts();
  ok('Home lists the overdue fees', attn.some(x=>/2 fees overdue · €125\.00/.test(x)), attn);
  ok('…and no longer asks to create the month', !attn.some(x=>/not created yet/.test(x)));

  /* prices and own fees live where the rest of the settings are */
  await p.locator('#tabs [data-id="manage"]').click(); await sleep(150);
  await p.locator('.sub [data-id="academy"]').click(); await sleep(150);
  ok('Academy shows the price list', /1× €45\.00 · 2× €80\.00/.test(await p.locator('main').innerText()));
  await p.locator('[data-act="editAcademy"]').first().click(); await sleep(250);
  await p.locator('#acFee3').fill('110'); await p.locator('#acDue').fill('5');
  await p.locator('[data-act="saveModal"]').click(); await sleep(500);
  ok('a price for 3 classes and a new due day are saved',
     await db(p,()=>{const r=window.__API.academy.rules; return r.feeByWeekly[3]===110&&r.feeByWeekly[1]===45&&r.feeDueDay===5;}));
  await p.locator('.sub [data-id="players"]').click(); await sleep(150);
  await p.locator('[data-act="editPlayer"][data-id="14"]').first().click(); await sleep(250);
  ok('the player form offers an own fee', await p.locator('#pFee').count()===1);
  await p.locator('#pFee').fill('25'); await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('the own fee is saved on the player', await db(p,()=>window.__API.db.players.find(x=>x.id==='14').monthlyFee)===25);
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\npayments — who sees money');
  for(const [role,extra] of [['viewer',''],['coach',"window.__API.mode.coachId='2';"]]){
    p=await page(SEED+`window.__API.db.charges.push({id:'99',playerId:'10',playerName:'Ana Lima',period:'2026-12',kind:'monthly',description:'1x/week',amount:45,status:'due',dueOn:'2026-12-08'});window.__API.mode.role='${role}';`+extra);
    await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
    ok(`a ${role} has no Payments tab`, await p.locator('#tabs [data-id="payments"]').count()===0 && await p.locator('#bnav [data-id="payments"]').count()===0);
    ok(`a ${role} is not told about fees`, !(await p.locator('.arow').allInnerTexts()).some(x=>/fee/i.test(x)));
    /* a hand-made button through the page's own click handler */
    await p.evaluate(()=>{ const b=document.createElement('button'); b.dataset.act='tab'; b.dataset.id='payments'; document.body.appendChild(b); b.click(); }); await sleep(150);
    ok(`a ${role} cannot open it by hand`, await p.locator('.payrow').count()===0);
    ok('no page errors', p.errs.length===0, p.errs);
    await p.context().close();
  }

  console.log('\npayments — phone, Portuguese');
  p=await page(SEED+`window.__API.academy.language='pt';`,{viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'pt-PT'});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('the bottom bar has Quotas', /Quotas/.test(await p.locator('#bnav [data-id="payments"]').innerText()));
  await p.locator('#bnav [data-id="payments"]').click(); await sleep(300);
  await p.locator('[data-act="genFees"]').click(); await sleep(600);
  ok('amounts are written the Portuguese way', /45,00\s?€/.test(await p.locator('.payrow').first().innerText()), await p.locator('.payrow').first().innerText());
  ok('no row is wider than the screen', await p.evaluate(()=>[...document.querySelectorAll('.payrow')].every(r=>r.getBoundingClientRect().right<=window.innerWidth+1)));
  await p.screenshot({path:`${OUT}/payments-phone-pt.png`});
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  await browser.close(); srv.close();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
