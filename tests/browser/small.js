/* Undoing a delete, early and late classes, the phone calendar. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8970, BASE=`http://localhost:${PORT}`;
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
  const wd=(new Date(n0.getFullYear(),n0.getMonth(),n0.getDate()+1).getDay()+6)%7, raw=s=>s.replace(/-/g,'');   /* the class runs tomorrow */
  const SEED=`var D=window.__API.db;
    D.venues.push({id:'1',name:'Riverside, North',courts:3},{id:'9',name:'Hillside',courts:1});
    D.coaches.push({id:'2',name:'Nina Hart',certLevel:3,venueIds:['1'],email:'n@x.pt'},{id:'3',name:'Rui Costa',certLevel:3,venueIds:['1'],email:'r@x.pt'});
    D.players.push({id:'10',name:'Ana Lima',level:3},{id:'11',name:'Tom Reis',level:3});
    D.classes.push({id:'20',venueId:'1',coachId:'2',day:${wd},start:'18:00',duration:90,level:3,capacity:2,playerIds:['10','11']},
      {id:'21',venueId:'1',coachId:'3',day:${wd},start:'19:30',duration:60,level:4,capacity:4,playerIds:['11']});
    D.requests.push({id:'30',name:'Eva Dias',level:3,venueId:'1',sessions:1,windows:[{day:1,from:'18:00',to:'20:00'}]});
    D.charges.push({id:'90',playerId:'10',playerName:'Ana Lima',period:'${D(0).slice(0,7)}',kind:'monthly',description:'',amount:60,status:'due',dueOn:'${D(0)}',paidOn:'',method:'',note:''});`;
  const start=async(setup,o)=>{ const p=await page(setup,o); await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900); return p; };
  const main=p=>p.locator('main').innerText(), modal=p=>p.locator('#modalBox');
  const tab=async(p,id)=>{ await p.locator(`[data-act="tab"][data-id="${id}"]`).locator('visible=true').first().click(); await sleep(250); };
  const sub=async(p,id)=>{ await tab(p,'manage'); await p.locator(`.sub [data-id="${id}"]`).click(); await sleep(250); };
  const sent=(p,x)=>p.evaluate(x=>window.__API.calls.filter(c=>c===x).length,x);
  const undo=p=>p.locator('.toast .tundo'), leave=async p=>{ await p.evaluate(()=>dispatchEvent(new Event('pagehide'))); await sleep(400); };
  const del=async(p,act,id)=>{ await p.locator(`[data-act="${act}"][data-id="${id}"]`).first().click(); await sleep(200); };
  const yes=async p=>{ await p.locator('[data-act="saveModal"]').click(); await sleep(250); };

  console.log('\nundoing a delete');
  let p=await start(SEED);
  await sub(p,'players'); await del(p,'delPlayer','10'); await yes(p);
  ok('the player is off the screen, nothing is sent yet', !/Ana Lima/.test(await main(p))&&await sent(p,'delete')===0&&/Ana Lima deleted/.test(await p.locator('.toast').innerText()));
  await p.screenshot({path:`${OUT}/undo.png`});
  await p.evaluate(()=>window.__in('loadAll()')); await sleep(300);
  ok('a reload meanwhile does not bring them back', !/Ana Lima/.test(await main(p)));
  await undo(p).click(); await sleep(200);
  ok('undo puts them back, seat included', /Ana Lima/.test(await main(p))&&await p.evaluate(()=>window.__in("byId(S.classes,'20').playerIds.join()"))==='10,11');
  await leave(p);
  ok('and nothing was ever sent', await sent(p,'delete')===0&&await db(p,()=>window.__API.db.players.length)===2);

  await sub(p,'coaches'); await del(p,'delCoach','2'); await yes(p);
  ok('a coach goes with their classes', await p.evaluate(()=>window.__in("S.classes.map(k=>k.id).join()"))==='21');
  await undo(p).click(); await sleep(200);
  ok('and comes back with them', await p.evaluate(()=>window.__in("S.classes.map(k=>k.id).sort().join()"))==='20,21'&&/Nina Hart/.test(await main(p)));
  await tab(p,'waitlist'); await del(p,'delRequest','30');
  ok('a request too, which asks nothing first', !/Eva Dias/.test(await main(p))&&await undo(p).count()===1);
  await undo(p).click(); await sleep(200); ok('back', /Eva Dias/.test(await main(p)));
  await tab(p,'payments'); await del(p,'editCharge','90'); await del(p,'delCharge','90'); await yes(p);
  ok('a charge', await db(p,()=>window.__API.db.charges.length)===1&&await p.locator('[data-act="editCharge"]').count()===0);
  await undo(p).click(); await sleep(200); ok('back', await p.locator('[data-act="editCharge"]').count()===1);

  console.log('\nwhen it is really deleted');
  await sub(p,'classes'); await p.evaluate(()=>{window.__API.calls.length=0;}); await p.evaluate(()=>window.__in("A.delClass('21')")); await yes(p);
  const t0=Date.now(); while(!await sent(p,'delete')&&Date.now()-t0<12000) await sleep(200);
  const took=Date.now()-t0; await sleep(300);
  ok('by itself, after some seconds', took>5000&&took<11000&&await db(p,()=>window.__API.db.classes.length)===1&&!await undo(p).isVisible(), took);
  await sub(p,'players'); await del(p,'delPlayer','11'); await yes(p); await p.evaluate(()=>{window.__API.calls.length=0;});
  await p.evaluate(()=>window.__in("put('requests',{id:uid('q'),name:'New One',level:3,venueId:'1',sessions:1,windows:[]})")); await sleep(500);
  ok('before anything else is saved', JSON.stringify(await p.evaluate(()=>window.__API.calls.filter(c=>c==='delete'||c==='save')))==='["delete","save"]', await p.evaluate(()=>window.__API.calls));
  await del(p,'delPlayer','10'); await yes(p); await leave(p);
  ok('when the page is left', await db(p,()=>window.__API.db.players.length)===0);
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nearly and late');
  p=await start(SEED+`D.venues[1].hours=[0,1,2,3,4,5,6].map(function(d){return {day:d,from:'06:30',to:'23:59',courts:1};});`);
  const labels=()=>p.locator('.gutlab').allInnerTexts();
  await tab(p,'calendar'); let l=await labels();
  ok('usually 08 to 22', l[0]==='08:00'&&l[l.length-1]==='21:00', l);
  const form=async(at,dur)=>{ await p.locator('[data-act="newClass"]').locator('visible=true').first().click(); await sleep(200); await p.selectOption('#kVenue','1'); await p.selectOption('#kDay',String((wd+1)%7)); await p.fill('#kStart',at); await p.selectOption('#kDur',String(dur)); await yes(p); };
  await form('23:00',90);
  ok('past midnight is refused', /by midnight/.test(await p.locator('.toast').innerText())&&await db(p,()=>window.__API.db.classes.length)===2);
  await p.fill('#kStart','22:30'); await yes(p); await sleep(200); await form('07:00',60); await sleep(300); l=await labels();
  ok('a class at 07:00 and one until midnight stretch the week', l[0]==='07:00'&&l[l.length-1]==='23:00'&&await db(p,()=>window.__API.db.classes.length)===4, l);
  const inside=await p.evaluate(()=>[...document.querySelectorAll('.daycol .ev')].every(e=>{ const a=e.getBoundingClientRect(), b=e.parentNode.getBoundingClientRect(); return a.top>=b.top-1&&a.bottom<=b.bottom+1; }));
  ok('and every class is inside it', inside);
  await p.screenshot({path:`${OUT}/long-day.png`,fullPage:true});
  const R=await p.evaluate(()=>window.__in("({r:dayRange('9'),late:courtRoom(byId(S.venues,'9'),2,22*60+30,90).free,early:courtRoom(byId(S.venues,'9'),2,6*60,60).free,t:allTimes({venueId:'9',duration:90}),h:hoursText(byId(S.venues,'9').hours)})"));
  ok('a court until midnight really is', R.r.join()==='360,1440'&&R.late===1&&R.early===0&&R.t.includes('22:30')&&R.t.includes('06:30')&&/06:30–24:00/.test(R.h), R);
  await p.context().close();

  console.log('\nthe phone calendar');
  /* tomorrow's class: closed in two weeks, given by the other coach in three */
  const CAL=SEED+`D.closures.push({id:'50',classId:null,venueId:null,from:'${D(15)}',to:'${D(15)}',reason:'',makeup:false}); D.substitutes.push({id:'60',classId:'20',date:'${D(22)}',coachId:'3'});`;
  p=await start(CAL); await tab(p,'calendar');
  const save=async()=>{ const w=p.waitForEvent('download'); await p.locator('[data-act="saveModal"]').click(); const f=await w; return {name:f.suggestedFilename(),text:fs.readFileSync(await f.path(),'utf8')}; };
  await p.locator('[data-act="calAll"]').click(); await sleep(200); await p.screenshot({path:`${OUT}/cal-dialog.png`});
  let f=await save(), ev=f.text.split('BEGIN:VEVENT').slice(1);
  ok('one entry per class', /\.ics$/.test(f.name)&&ev.length===2&&/^BEGIN:VCALENDAR\r\n/.test(f.text)&&/END:VCALENDAR\r\n$/.test(f.text), f.text);
  ok('at its hour, every week, for twelve weeks', ev[0].includes(`DTSTART:${raw(D(1))}T180000\r\nDTEND:${raw(D(1))}T193000`)&&ev[0].includes(`RRULE:FREQ=WEEKLY;UNTIL=${raw(D(78))}T180000`), ev[0]);
  ok('without the closed day', ev.every(e=>e.includes(`EXDATE:${raw(D(15))}T`)));
  ok('the club is there, no player is', /LOCATION:Riverside\\, North/.test(f.text)&&!/Ana|Tom|Reis/.test(f.text));
  ok('no line is too long', f.text.split('\r\n').every(x=>Buffer.byteLength(x)<=75));
  await p.locator('[data-act="calAll"]').click(); await sleep(200); await p.selectOption('#calWho','2'); f=await save();
  ok('one coach: not the day someone stands in', f.text.split('BEGIN:VEVENT').length===2&&f.text.includes(`EXDATE:${raw(D(22))}T180000`), f.text);
  await p.locator('[data-act="calAll"]').click(); await sleep(200); await p.selectOption('#calWho','3'); f=await save();
  ok('and the other has that day, once', f.text.includes(`UID:20-${D(22)}@bandeja`)&&/Substitute/.test(f.text)&&(f.text.match(/RRULE/g)||[]).length===1, f.text);
  await p.locator('.ev[data-id="20"]').first().click(); await sleep(300); await p.locator('[data-act="calClass"]').click(); await sleep(200); f=await save();
  ok('or a single class, from its window', f.text.split('BEGIN:VEVENT').length===2&&/UID:20@/.test(f.text));
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  p=await start(CAL+`window.__API.mode.role='coach'; window.__API.mode.coachId='3'; window.__API.academy.language='pt';`,{viewport:{width:360,height:780},isMobile:true,hasTouch:true});
  await tab(p,'calendar'); await p.screenshot({path:`${OUT}/cal-phone.png`});
  await p.locator('[data-act="calAll"]').click(); await sleep(200);
  ok('a coach on the phone is not asked whose', await p.locator('#calWho').count()===0&&/Todas as aulas que dá/.test(await modal(p).innerText())&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  f=await save(); ok('and gets their own', /UID:21@/.test(f.text)&&!/UID:20@/.test(f.text), f.text);
  await p.context().close();

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
