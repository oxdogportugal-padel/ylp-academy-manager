/* Pausing a player, through the real screens. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8968, BASE=`http://localhost:${PORT}`;
const srv=http.createServer((req,res)=>{
  const url=req.url.split('?')[0];
  if(url==='/__catalyst/sdk/init.js'){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end('/*stub*/');}
  const f=path.join(root,url.endsWith('/')?url+'index.html':url);
  if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end('nope');}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}); 
  /* the planner keeps its functions to itself: open a door for this test only */
  const page=String(fs.readFileSync(f)), end=page.lastIndexOf('})();');
  res.end(url==='/'?page.slice(0,end)+';window.__in=function(code){return eval(code);};\n'+page.slice(end):page);
});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;
const ok=(n,c,x)=>{ if(c){pass++;console.log('  ok   '+n);} else {fail++;console.log('  FAIL '+n+(x!==undefined?'  → '+JSON.stringify(x):''));} };
let browser;
async function page(setup,opts={}){
  const ctx=await browser.newContext(Object.assign({viewport:{width:1280,height:900},locale:'en-GB'},opts));
  const p=await ctx.newPage(); p.setDefaultTimeout(6000); p.errs=[]; p.on('pageerror',e=>p.errs.push(String(e)));
  await p.addInitScript({path:SCRATCH+'fakeapi.js'});
  await p.addInitScript(setup||'');
  return p;
}
const db=(p,f)=>p.evaluate(f);
const closeDlg=async p=>{ if(await p.locator('.scrim').count()) await p.locator('.scrim').click({position:{x:4,y:4}}); await sleep(200); };


(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());
  const two=x=>('0'+x).slice(-2), n0=new Date(), D=k=>{ const d=new Date(n0.getFullYear(),n0.getMonth(),n0.getDate()+k); return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate()); };
  const wd=(new Date(n0.getFullYear(),n0.getMonth(),n0.getDate()+1).getDay()+6)%7;   /* the class runs tomorrow */
  const per=D(0).slice(0,7), days=new Date(n0.getFullYear(),n0.getMonth()+1,0).getDate();
  const nx=new Date(n0.getFullYear(),n0.getMonth()+1,1), NP=nx.getFullYear()+'-'+two(nx.getMonth()+1), nd=new Date(nx.getFullYear(),nx.getMonth()+1,0).getDate();
  const SEED=`var D=window.__API.db; Object.assign(window.__API.academy.rules,{feeByWeekly:{1:60},feeCurrency:'EUR',feeDueDay:8});
    D.venues.push({id:'1',name:'Riverside',courts:3});
    D.coaches.push({id:'2',name:'Nina Hart',certLevel:3,venueIds:['1'],email:'n@x.pt'});
    D.players.push({id:'10',name:'Ana Lima',level:3,contact:'912000000'},{id:'11',name:'Tom Reis',level:3,contact:'912000111'},{id:'12',name:'Eva Dias',level:3,contact:'912000222'});
    D.classes.push({id:'20',venueId:'1',coachId:'2',day:${wd},start:'18:00',duration:90,level:3,capacity:2,playerIds:['10','11']});
    D.charges.push({id:'90',playerId:'10',playerName:'Ana Lima',period:'${NP}',kind:'monthly',description:'1x/week',amount:60,status:'due',dueOn:'${NP}-08',paidOn:'',method:'',note:''});`;
  const db=(p,f,a)=>p.evaluate(f,a), modal=p=>p.locator('#modalBox'), text=p=>modal(p).innerText();
  const goPlayers=async p=>{ await p.locator('[data-act="tab"][data-id="manage"]').locator('visible=true').first().click(); await sleep(200); await p.locator('.sub [data-id="players"]').click(); await sleep(250); };
  let p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);

  console.log('\npausing from the player card');
  await goPlayers(p);
  await p.locator('#plist .plink, main .plink',{hasText:'Ana Lima'}).first().click(); await sleep(500);
  await modal(p).locator('[data-act="newPause"]').click(); await sleep(200);
  ok('it says what happens to the seat and the fee', /weekly seat stays theirs/.test(await text(p))&&/taken off the monthly fee/.test(await text(p)), await text(p));
  await p.fill('#psFrom',NP+'-11'); await p.fill('#psTo',NP+'-01');
  await modal(p).locator('.mfoot .primary').click(); await sleep(150);
  ok('an end before the start is refused', await db(p,()=>window.__API.db.pauses.length)===0&&await p.locator('#psFrom').count()===1);
  await p.fill('#psFrom',D(0)); await p.fill('#psTo',NP+'-10');
  await p.screenshot({path:`${OUT}/pause-form.png`});
  await modal(p).locator('.mfoot .primary').click(); await sleep(700);
  ok('saved', await db(p,([a,b])=>{const x=window.__API.db.pauses[0]; return x.playerId==='10'&&x.from===a&&x.to===b;},[D(0),NP+'-10']));
  const due=(60*(nd-10)/nd).toFixed(2);
  ok('a fee already created is offered at its new amount', /Fees already created/.test(await text(p))&&(await text(p)).includes(due), await text(p));
  await p.screenshot({path:`${OUT}/pause-fees.png`});
  await modal(p).locator('[data-act="pauseFix"]').click(); await sleep(700);
  ok('and changed when asked', await db(p,([a,b])=>{const c=window.__API.db.charges[0]; return c.amount===+a&&c.description===b;},[due,`1x/week ${nd-10}/${nd}`]), await db(p,()=>window.__API.db.charges[0]));
  ok('then nothing is left to ask', await modal(p).count()===0);
  ok('the list shows who is paused', /Pauses · 1/.test(await p.locator('#pauses').innerText())&&/Paused until/.test(await p.locator('#pauses').innerText()));
  await p.screenshot({path:`${OUT}/pauses.png`});

  console.log('\nthe session');
  const openClass=async()=>{ await p.locator('#tabs [data-id="calendar"]').click(); await sleep(300);
    if(!await p.locator('.ev[data-id="20"]').count()){ await p.locator('[data-act="weekNext"]').click(); await sleep(300); }
    await p.locator('.ev[data-id="20"]').first().click(); await sleep(300);
    if(!/Trial class|Upcoming/.test(await text(p))){ await modal(p).locator('[data-act="sessNext"]').click(); await sleep(250); } };
  await openClass();
  ok('one seat is free that day, two are kept', /1 of 2 seat/.test(await text(p))&&/Paused until/.test(await text(p))&&/2 of 2/.test(await text(p)), await text(p));
  ok('no attendance is asked of them', await modal(p).locator('.prow',{hasText:'Ana Lima'}).locator('.seg').count()===0);
  await p.screenshot({path:`${OUT}/pause-session.png`});
  await modal(p).locator('[data-act="msgSession"]').click(); await sleep(250);
  ok('messages for the session skip them', /Tom Reis/.test(await text(p))&&!/Ana/.test(await text(p)), await text(p));
  await modal(p).locator('[data-act="closeModal"]').first().click(); await sleep(150);
  await openClass(); await modal(p).locator('[data-act="trialHere"]').click(); await sleep(200);
  await p.fill('#tName','Eva Dias'); await modal(p).locator('.mfoot .primary').click(); await sleep(200);
  await modal(p).locator('[data-act="whoSame"]').click(); await sleep(700);
  ok('someone can try the class in that seat', await db(p,()=>window.__API.db.trials.length)===1);
  if(await modal(p).count()) await modal(p).locator('[data-act="closeModal"]').first().click(); await sleep(150);

  console.log('\ncoming back early');
  await goPlayers(p);
  await p.locator('#pauses [data-act="endPause"]').click(); await sleep(800);
  ok('a pause that starts today is simply gone', await db(p,()=>window.__API.db.pauses.length)===0);
  ok('the fee can go back to whole', /Fees already created/.test(await text(p))&&/60/.test(await text(p)), await text(p));
  await modal(p).locator('[data-act="pauseFix"]').click(); await sleep(700);
  ok('and does', await db(p,()=>window.__API.db.charges[0].amount===60&&window.__API.db.charges[0].description==='1x/week'));
  await p.locator('#tabs [data-id="home"]').click(); await sleep(250);
  ok('Home warns that the session is now over its seats', /1 session with more people than seats/.test(await p.locator('main').innerText()), await p.locator('main').innerText());
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nthe month');
  p=await page(SEED+`D.charges=[]; D.pauses.push({id:'70',playerId:'10',from:'${per}-01',to:''},{id:'71',playerId:'11',from:'${D(-40)}',to:'${per}-05'},{id:'72',playerId:'12',from:'${D(-3)}',to:'${D(3)}'});`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  ok('Home says who is about to be back', /back from a pause in the next week/.test(await p.locator('main').innerText()));
  await p.locator('#tabs [data-id="payments"]').click(); await sleep(250);
  const v=(60*(days-5)/days).toFixed(2);
  ok('one is not charged, the other for the days left', /1 player without/.test(await p.locator('#feeGenerate').innerText())&&(await p.locator('#feeGenerate').innerText()).includes(v), await p.locator('#feeGenerate').innerText());
  await p.locator('[data-act="genFees"]').click(); await sleep(700);
  ok('the fees match what was shown', await db(p,()=>window.__API.db.charges.length)===1&&await db(p,()=>window.__API.db.charges[0].amount)===+v);
  ok('and say why', (await p.locator('.payrow').innerText()).includes(`${days-5} of ${days} days`), await p.locator('.payrow').innerText());
  await goPlayers(p);
  await p.locator('#pauses .listrow',{hasText:'Eva Dias'}).locator('[data-act="endPause"]').click(); await sleep(700);
  ok('"Back today" keeps the days already away', await db(p,(y)=>window.__API.db.pauses.some(x=>x.id==='72'&&x.to===y),D(-1)));
  await p.locator('.sub [data-id="academy"]').click(); await sleep(200); await p.locator('[data-act="editAcademy"]').first().click(); await sleep(250);
  await p.selectOption('#acPause','full'); await modal(p).locator('.mfoot .primary').click(); await sleep(700);
  ok('the academy can charge part months whole', await db(p,()=>window.__API.academy.rules.pauseFee)==='full');
  ok('no errors here', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\non a phone, in Portuguese; and who sees it');
  const P1=`D.pauses.push({id:'70',playerId:'10',from:'${D(-2)}',to:'${D(20)}'});`;
  p=await page(SEED+P1+`window.__API.academy.language='pt';`,{viewport:{width:360,height:780},isMobile:true,hasTouch:true});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900); await goPlayers(p);
  ok('it fits', /Pausas · 1/.test(await p.locator('main').innerText())&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), await p.locator('main').innerText());
  await p.screenshot({path:`${OUT}/pauses-phone.png`});
  await p.context().close();
  p=await page(SEED+P1+`window.__API.mode.role='viewer';`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900); await goPlayers(p);
  ok('a viewer sees it, with no buttons', /Paused until/.test(await p.locator('#pauses').innerText())&&await p.locator('#pauses button:visible:not(.plink)').count()===0);
  await p.context().close();
  p=await page(SEED+P1+`window.__API.mode.role='coach'; window.__API.mode.coachId='2';`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await openClass();
  ok('the coach sees who is paused in their class', /Paused until/.test(await text(p)), await text(p));
  ok('no errors for them', p.errs.length===0, p.errs);
  await p.context().close();

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
