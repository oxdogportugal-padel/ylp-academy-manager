/* Class packs, and what coaches are paid.
   Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8972, BASE=`http://localhost:${PORT}`;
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
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  return p;
}
const SEED=`window.__API.mode.today='2026-12-09';
  const A=window.__API.academy; A.rules=Object.assign({},A.rules,{feeByWeekly:{1:45},feeDueDay:8,feeCurrency:'EUR'});
  const D=window.__API.db;
  D.venues.push({id:'1',name:'Riverside',courts:2});
  D.coaches.push({id:'2',name:'Alex Reed',certLevel:3,venueIds:['1'],email:''});
  D.players.push({id:'10',name:'Ana Lima',level:3},{id:'11',name:'Bruno Sá',level:3});
  D.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:90,level:3,capacity:null,playerIds:['10','11']});
  ['2026-11-23','2026-11-30','2026-12-07'].forEach((d,i)=>D.attendance.push({id:'8'+i,classId:'20',date:d,playerId:'10',status:'present'}));`;
const kpis=p=>p.$$eval('.kpi',k=>k.map(x=>x.querySelector('.kpiv').textContent));
const main=p=>p.locator('main').innerText();
const tab=async(p,v)=>{ await p.locator(`[data-act="tab"][data-id="${v}"]:visible`).first().click(); await sleep(250); };
const db=(p,f)=>p.evaluate(f);

(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());

  console.log('\npacks');
  let p=await page(SEED);
  await tab(p,'payments');
  ok('two monthly fees to create', /2 players without/.test(await p.locator('#feeGenerate').innerText()));
  await p.locator('[data-act="sellPack"]').click(); await sleep(200);
  await p.locator('#pkPlayer').selectOption('10');
  await p.locator('#pkSize').fill('4'); await p.locator('#pkPrice').fill('60,50'); await p.locator('#pkFrom').fill('2026-11-20');
  await p.screenshot({path:`${OUT}/pack-sell.png`});
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('sold: its price is waiting', await db(p,()=>window.__API.db.charges.some(c=>c.description==='pack/4'&&c.amount===60.5)) && /Pack of 4 classes/.test(await main(p)), await main(p));
  ok('no monthly fee for whoever has a pack', /1 player without/.test(await p.locator('#feeGenerate').innerText()));
  await p.locator('[data-act="payFilter"][data-id="packs"]').click(); await sleep(200);
  ok('three attended, one left', /1 of 4 left/.test(await main(p)), await main(p));
  await p.screenshot({path:`${OUT}/packs.png`});
  await tab(p,'home');
  const a=p.locator('.arow',{hasText:'pack'});
  ok('Home says it is running out', /1 pack with one class left or none/.test(await a.innerText()), await a.allInnerTexts());
  await a.click(); await sleep(200); if(!await p.locator('.packrow').count()) { await a.locator('button').click(); await sleep(200); }
  ok('…and opens the packs', await p.locator('.packrow').count()===1);
  await db(p,()=>{ window.__API.db.attendance.push({id:'89',classId:'20',date:'2026-12-08',playerId:'10',status:'present'}); });
  await p.locator('.packrow [data-act="sellPack"]').click(); await sleep(150); await p.locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await db(p,()=>{ window.__API.mode.packSold=true; });
  await p.locator('.packrow [data-act="sellPack"]').click(); await sleep(200);
  ok('the next one starts from the last size and price', await p.locator('#pkSize').inputValue()==='4' && await p.locator('#pkPrice').inputValue()==='60.50');
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('sold by someone else meanwhile: said, not doubled', /just sold this player a pack/.test(await p.locator('body').innerText()) && await db(p,()=>window.__API.db.packs.length)===1);
  ok('used up now', /Used up/.test(await main(p)));
  await p.locator('.packrow [data-act="sellPack"]').click(); await sleep(200);
  ok('the next follows on from the day it ran out', await p.locator('#pkFrom').inputValue()==='2026-12-09', await p.locator('#pkFrom').inputValue());
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('one line, with the new pack', await p.locator('.packrow').count()===1 && /4 of 4 left/.test(await main(p)) && !/Used up/.test(await main(p)), await main(p));
  await p.locator('.packrow a, .packrow [data-act="openPlayer"]').first().click(); await sleep(500);
  ok('the player card says what is left', /4 of 4 left/.test(await p.locator('#modalBox').innerText()));
  await p.locator('.scrim').click({position:{x:4,y:4}}); await sleep(200);
  await p.locator('[data-act="endPack"]').click(); await sleep(200); await p.locator('[data-act="delPack"]').click(); await sleep(500);
  ok('removed with its charge', await db(p,()=>window.__API.db.packs.length===1&&window.__API.db.charges.length===1));
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\npaying a coach');
  p=await page(SEED);
  await tab(p,'manage'); await p.locator('.sub [data-id="hours"]').click(); await sleep(500);
  await p.locator('[data-act="hrsPrev"]').click(); await sleep(500);
  ok('no rate: hours only, nothing worked out', /Set rate/.test(await main(p)) && !/an hour/.test(await main(p)) && await p.locator('[data-act="payCoach"]').count()===0);
  await p.locator('[data-act="coachRate"]').click(); await sleep(200);
  await p.locator('#crRate').fill('17,50'); await p.locator('[data-act="saveModal"]').click(); await sleep(700);
  /* five Mondays in November 2026, 90 minutes each: 7.5 h */
  ok('hours times the rate', /€17\.50 an hour = €131\.25/.test(await main(p)) && (await kpis(p)).includes('€131.25'), await main(p));
  await p.locator('[data-act="payCoach"]').click(); await sleep(200);
  await p.screenshot({path:`${OUT}/coach-pay-form.png`});
  await p.locator('#cpAmount').fill('100'); await p.locator('[data-act="saveModal"]').click(); await sleep(700);
  ok('part paid: what is left', /€100\.00 paid · €31\.25 to pay/.test(await main(p)), await main(p));
  await db(p,()=>{ window.__API.mode.coachPaid=true; });
  await p.locator('[data-act="payCoach"]').click(); await sleep(200); await p.locator('[data-act="saveModal"]').click(); await sleep(700);
  ok('paid by someone else meanwhile: said, not doubled', /just recorded a payment to this coach/.test(await p.locator('body').innerText()) && await db(p,()=>window.__API.db.coachPaid.length)===1);
  await p.locator('[data-act="payCoach"]').click(); await sleep(200); await p.locator('[data-act="saveModal"]').click(); await sleep(700);
  ok('all paid', await p.locator('.hrsrow .chip.ok').count()===1 && (await kpis(p)).includes('€0.00'));
  await p.locator('[data-act="hrsOpen"]').click(); await sleep(200);
  ok('the payments are listed with the sessions', await p.locator('[data-act="delCoachPay"]').count()===2);
  await p.screenshot({path:`${OUT}/coach-pay.png`});
  const [dl]=await Promise.all([p.waitForEvent('download'),p.locator('[data-act="exportHours"]').click()]);
  ok('the spreadsheet has the amount', /,26\.25(\r|$)/m.test(fs.readFileSync(await dl.path(),'utf8')));
  await p.locator('[data-act="hrsNext"]').click(); await sleep(500);
  await p.locator('[data-act="coachRate"]').click(); await sleep(200);
  ok('a change starts from the month on screen', await p.locator('#crFrom').inputValue()==='2026-12');
  await p.locator('#crRate').fill('20'); await p.locator('[data-act="saveModal"]').click(); await sleep(700);
  ok('this month at the new rate', /€20\.00 an hour/.test(await main(p)));
  await p.locator('[data-act="hrsPrev"]').click(); await sleep(500);
  ok('last month as it was', /€17\.50 an hour/.test(await main(p)));
  ok('no page errors', p.errs.length===0, p.errs);
  await p.setViewportSize({width:390,height:844}); await sleep(200);
  ok('nothing runs off a phone', await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.screenshot({path:`${OUT}/coach-pay-phone.png`});
  await p.context().close();

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0);
})();
