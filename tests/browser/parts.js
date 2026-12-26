/* Paying in parts, paying several at once, and who owes what in total.
   Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8971, BASE=`http://localhost:${PORT}`;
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
  await p.locator('[data-act="tab"][data-id="payments"]:visible').first().click(); await sleep(300);
  return p;
}
const SEED=`window.__API.mode.today='2026-12-09';
  const A=window.__API.academy; A.rules=Object.assign({},A.rules,{feeByWeekly:{1:45},feeDueDay:8,feeCurrency:'EUR',msgPayHow:'MB Way 912 000 000'});
  const D=window.__API.db;
  D.players.push({id:'10',name:'Ana Lima',level:3,minor:true,guardianName:'Rita Lima',guardianContact:'912 345 678'},
                 {id:'11',name:'Tó Lima',level:2,minor:true,guardianName:'Rita Lima',guardianContact:'+351 912345678, rita@exemplo.pt'},
                 {id:'12',name:'Bruno Sá',level:3,contact:'913 000 111'});
  const c=(id,pl,n,per,amt,due)=>D.charges.push({id,playerId:pl,playerName:n,period:per,kind:'monthly',description:'1x/week',amount:amt,status:'due',dueOn:due||per+'-08',paidOn:'',method:'',note:''});
  c('90','10','Ana Lima','2026-11',45); c('91','10','Ana Lima','2026-12',45); c('92','11','Tó Lima','2026-12',30); c('93','12','Bruno Sá','2026-12',45);`;
const kpis=p=>p.$$eval('.kpi',k=>k.map(x=>x.querySelector('.kpiv').textContent));
const row=(p,n)=>p.locator('.payrow',{hasText:n});
const charge=(p,id)=>p.evaluate(i=>window.__API.db.charges.find(c=>c.id===i),id);

(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());

  console.log('\npart of a fee');
  let p=await page(SEED);
  await row(p,'Bruno Sá').locator('[data-act="payCharge"]').click(); await sleep(250);
  ok('the amount starts at what is owed', await p.locator('#pyAmount').inputValue()==='45.00');
  await p.locator('#pyAmount').fill('60');
  ok('more than is owed is said at once', /more than is owed/.test(await p.locator('#pyLeft').innerText()));
  await p.locator('[data-act="saveModal"]').click(); await sleep(200);
  ok('…and not saved', await p.locator('#pyAmount').count()===1 && !(await charge(p,'93')).parts);
  await p.locator('#pyAmount').fill('20,10');
  ok('less says what stays unpaid', /€24\.90 stays unpaid/.test(await p.locator('#pyLeft').innerText()), await p.locator('#pyLeft').innerText());
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('the fee stays unpaid, with the part recorded', await charge(p,'93').then(c=>c.status==='due'&&c.parts.length===1&&c.parts[0].amount===20.1));
  ok('the row says how much is paid and left', /€20\.10 paid, €24\.90 to pay/.test(await row(p,'Bruno Sá').innerText()), await row(p,'Bruno Sá').innerText());
  let k=await kpis(p);
  ok('received and outstanding count the part', k[0]==='€120.00'&&k[1]==='€20.10'&&k[2]==='€99.90', k);
  const [dl]=await Promise.all([p.waitForEvent('download'),p.locator('[data-act="exportCharges"]').click()]);
  ok('the CSV has what came in and what is left', /Bruno Sá,.*,20\.10,24\.90/.test(fs.readFileSync(await dl.path(),'utf8')));
  await row(p,'Bruno Sá').locator('[data-act="payCharge"]').click(); await sleep(250);
  ok('the next payment starts at the rest', await p.locator('#pyAmount').inputValue()==='24.90');
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('paying the rest settles it', (await charge(p,'93')).status==='paid');
  await row(p,'Bruno Sá').locator('[data-act="editCharge"]').click(); await sleep(250);
  ok('a part of a settled fee cannot be removed', await p.locator('[data-act="delPart"]').count()===0 && /Paid so far/i.test(await p.locator('#modalBox').innerText()));
  await p.keyboard.press('Escape'); if(await p.locator('.scrim').count()) await p.locator('.scrim').click({position:{x:4,y:4}}); await sleep(200);
  await row(p,'Bruno Sá').locator('[data-act="unpayCharge"]').click(); await sleep(500);
  await row(p,'Bruno Sá').locator('[data-act="editCharge"]').click(); await sleep(250);
  await p.locator('[data-act="delPart"]').click(); await sleep(500);
  ok('undone, the part can be removed', (await charge(p,'93')).parts.length===0);

  console.log('\nwho owes');
  await p.locator('[data-act="payFilter"][data-id="owed"]').click(); await sleep(200);
  k=await kpis(p);
  ok('every month is added up', k[0]==='€165.00', k);
  ok('two children of one guardian are one line', await p.locator('.owedrow').count()===2 && /Ana Lima[\s\S]*Tó Lima/.test(await p.locator('.owedrow').first().innerText()), await p.locator('.owedrow').allInnerTexts());
  ok('…with the total', /€120\.00/.test(await p.locator('.owedrow').first().innerText()));
  await p.locator('.owedrow').first().locator('[data-act="payFamily"]').click(); await sleep(250);
  ok('everything is ticked', await p.locator('[data-pay]:checked').count()===3 && await p.locator('#pyAmount').inputValue()==='120.00');
  await p.locator('[data-pay="92"]').uncheck();
  ok('unticking one lowers the amount', await p.locator('#pyAmount').inputValue()==='90.00');
  await p.locator('#pyAmount').fill('60');
  ok('it says the oldest goes first', /€30\.00 stays unpaid. The oldest is paid first/.test(await p.locator('#pyLeft').innerText()));
  await p.screenshot({path:`${OUT}/parts-pay.png`});
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('November is settled, December part paid, the brother untouched',
    (await charge(p,'90')).status==='paid' && (await charge(p,'91')).parts[0].amount===15 && (await charge(p,'92')).status==='due' && !((await charge(p,'92')).parts||[]).length);
  await p.screenshot({path:`${OUT}/parts-owed.png`});
  await p.locator('.owedrow').filter({hasText:'Ana Lima'}).locator('[data-act="remindOwed"]').click(); await sleep(250);
  const msg=await p.locator('.msgtext').allInnerTexts();
  ok('one reminder to the guardian, with the list and the total', msg.length===1 && /Hello Rita/.test(msg[0]) && /Ana Lima, December 2026: €30\.00/.test(msg[0]) && /Tó Lima/.test(msg[0]) && /Total: €60\.00/.test(msg[0]) && /MB Way 912/.test(msg[0]), msg);
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nsomeone else got there first, and a phone');
  p=await page(SEED,{viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  await row(p,'Bruno Sá').locator('[data-act="payCharge"]').click(); await sleep(250);
  await p.evaluate(()=>{ window.__API.db.charges.find(c=>c.id==='93').status='paid'; });
  await p.locator('[data-act="saveModal"]').click(); await sleep(600);
  ok('it is explained, not recorded twice', /just changed one of these/.test(await p.locator('body').innerText()));
  await p.locator('[data-act="payFilter"][data-id="owed"]').click(); await sleep(200);
  ok('nothing runs off a phone', await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.screenshot({path:`${OUT}/parts-phone.png`});
  await p.locator('.owedrow [data-act="payFamily"]').first().click(); await sleep(250);
  await p.screenshot({path:`${OUT}/parts-phone-pay.png`});
  ok('no page errors', p.errs.length===0, p.errs);
  await p.context().close();

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0);
})();
