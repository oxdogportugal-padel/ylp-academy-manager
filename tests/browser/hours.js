/* Court hours and coach working hours, through the real screens. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8964, BASE=`http://localhost:${PORT}`;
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
  const SEED=`var D=window.__API.db;
    D.venues.push({id:'1',name:'Riverside',courts:3,hours:[]}); D.coaches.push({id:'2',name:'Nina',certLevel:5,venueIds:['1'],hours:[],email:'n@x.pt'});
    ['10','11','12'].forEach(function(i){ D.players.push({id:i,name:'P'+i,level:3}); });
    D.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:60,level:3,capacity:null,playerIds:['10','11']});
    ['A','B','C'].forEach(function(n,i){ D.requests.push({id:'3'+i,name:n,level:3,venueId:'1',sessions:1,windows:[{day:1,from:'18:00',to:'22:00'}],placed:[]}); });`;
  let p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);

  console.log('\nthe rules');
  const R=await p.evaluate(code=>window.__in(code), '('+(()=>{
    var h=(day,from,to,courts)=>({day,from,to,courts}), v=S.venues[0], co=S.coaches[0], out={};
    var K=(day,start,duration,id)=>({id:id||'x',venueId:'1',coachId:'2',day,start,duration,level:3,playerIds:[]});
    var first=()=>{ var f=formableNow()[0]; return f?String(f.start):null; };
    out.free=canSchedule(K(3,'10:00',90)); out.open0=formableNow().length;
    v.hours=[h(1,'19:15','22:00',1)];
    out.noCourt=canSchedule(K(3,'10:00',90)); out.before=canSchedule(K(1,'19:00',60)); out.inside=canSchedule(K(1,'19:15',60)); out.past=canSchedule(K(1,'21:30',60));
    out.f1=first();
    v.hours=[h(1,'18:00','20:00',3),h(1,'20:00','22:00',1)]; out.joined=canSchedule(K(1,'19:30',60));
    S.classes.push(Object.assign(K(1,'20:00',60,'21'),{coachId:'9'})); out.tight=canSchedule(K(1,'19:30',60)); S.classes.pop();
    /* two classes one after the other need one court, not two */
    v.hours=[h(1,'18:00','20:00',2)];
    S.classes.push(Object.assign(K(1,'18:00',60,'21'),{coachId:'9'}),Object.assign(K(1,'19:00',60,'22'),{coachId:'9'}));
    out.seq=canSchedule(K(1,'18:00',120)); S.classes.pop(); S.classes.pop();
    v.hours=[]; co.hours=[h(1,'18:00','19:00')]; out.coach=canSchedule(K(1,'18:30',60)); co.hours=[h(1,'18:00','18:30')]; out.coachF=formableNow().length;
    co.hours=[h(1,'20:00','22:00')]; out.f2=first(); co.hours=[];
    return out; })+')()');
  ok('no hours: as before', R.free.length===0&&R.open0===1, R);
  ok('no court that day', R.noCourt.length===1&&/no court at Riverside/.test(R.noCourt[0]), R.noCourt);
  ok('starting before or ending after is not enough', R.before.length===1&&R.past.length===1&&R.inside.length===0, R);
  ok('two lines back to back count as one', R.joined.length===0, R.joined);
  ok('the tighter of the two decides', /only court at Riverside is booked/.test(R.tight[0]||''), R.tight);
  ok('classes in sequence share a court', R.seq.length===0, R.seq);
  ok('a coach who is off is not free', R.coach.length===1&&/Nina does not work/.test(R.coach[0])&&R.coachF===0, R);
  ok('a new class is suggested when the court starts', /19:15|1155/.test(R.f1||''), R.f1);
  ok('…and when the coach starts', /20:00|1200/.test(R.f2||''), R.f2);

  console.log('\nentering court hours');
  await p.evaluate(()=>window.__in(`A.tab('manage'); A.sub('venues');`)); await sleep(250);
  await p.locator('[data-act="editVenue"]').click(); await sleep(250);
  ok('it says what no hours means', /every court, all week/.test(await p.locator('#hrsBox').innerText()));
  await p.locator('[data-act="addHours"]').click();
  await p.locator('[data-act="saveModal"]').click(); await sleep(250);
  ok('a line without a day is refused', await p.locator('#hrsBox').count()===1&&await db(p,()=>window.__API.db.venues[0].hours.length)===0);
  for(const d of [1,3]) await p.locator(`[data-multi="hrs0"][data-val="${d}"]`).click();
  await p.fill('#hrsC0','2');
  await p.locator('[data-act="addHours"]').click();
  ok('adding a line keeps the first', await p.locator('[data-multi="hrs0"].on').count()===2&&await p.inputValue('#hrsC0')==='2');
  await p.locator('[data-multi="hrs1"][data-val="3"]').click();
  await p.locator('[data-act="saveModal"]').click(); await sleep(250);
  ok('an overlap is refused', /overlap on Thursday/.test(await p.locator('body').innerText())&&await p.locator('#hrsBox').count()===1);
  await p.screenshot({path:`${OUT}/court-hours.png`});
  await p.locator('[data-act="dropHours"]').nth(1).click();
  await p.fill('#vCourts','1'); await p.locator('[data-act="saveModal"]').click(); await sleep(250);
  ok('more courts than the club has is refused', await p.locator('#hrsBox').count()===1);
  await p.fill('#vCourts','3'); await p.locator('[data-act="saveModal"]').click(); await sleep(500);
  ok('saved, one line per day', JSON.stringify(await db(p,()=>window.__API.db.venues[0].hours))===JSON.stringify([1,3].map(day=>({day,from:'18:00',to:'22:00',courts:2}))), await db(p,()=>window.__API.db.venues[0]));
  ok('the list shows them together', /Tue, Thu 18:00–22:00 · 2 courts/.test(await p.locator('main').innerText()), await p.locator('main').innerText());
  await p.locator('[data-act="editVenue"]').click(); await sleep(250);
  ok('and they open as one line', await p.locator('.hrsline').count()===1&&await p.locator('[data-multi="hrs0"].on').count()===2);
  await closeDlg(p);

  console.log('\nwhat they change');
  await p.evaluate(()=>window.__in(`A.sub('classes')`)); await sleep(250);
  ok('the Monday class is marked', /no court at Riverside/.test(await p.locator('main').innerText()));
  await p.evaluate(()=>window.__in(`A.tab('home')`)); await sleep(250);
  ok('Home says so', /1 class without a court or a working coach/.test(await p.locator('main').innerText()), await p.locator('main').innerText());
  ok('and the class itself was not touched', await db(p,()=>window.__API.db.classes.length===1&&window.__API.db.classes[0].start==='18:00'));
  await p.evaluate(()=>window.__in(`A.tab('calendar')`)); await sleep(250);
  ok('the calendar stripes the hours without a court', await p.locator('.nocourt').count()===7&&/Striped hours/.test(await p.locator('main').innerText()), await p.locator('.nocourt').count());
  await p.screenshot({path:`${OUT}/court-hours-calendar.png`});

  console.log('\nentering coach hours');
  await p.evaluate(()=>window.__in(`A.tab('manage'); A.sub('coaches');`)); await sleep(250);
  await p.locator('[data-act="editCoach"]').click(); await sleep(250);
  await p.locator('[data-act="addHours"]').click();
  ok('no courts to fill in for a coach', await p.locator('#hrsC0').count()===0);
  await p.locator('[data-multi="hrs0"][data-val="1"]').click();
  await p.locator('[data-act="saveModal"]').click(); await sleep(500);
  ok('saved', JSON.stringify(await db(p,()=>window.__API.db.coaches[0].hours))==='[{"day":1,"from":"18:00","to":"22:00"}]', await db(p,()=>window.__API.db.coaches[0]));
  ok('shown in the list', /Tue 18:00–22:00/.test(await p.locator('main').innerText()));
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\non a phone');
  p=await page(SEED+`D.venues[0].hours=[{day:1,from:'18:00',to:'22:00',courts:2}]; window.__API.academy.language='pt';`,{viewport:{width:360,height:780},isMobile:true,hasTouch:true});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.evaluate(()=>window.__in(`A.tab('calendar'); A.day(2);`)); await sleep(250);
  ok('a day without courts says so', /não tem campo nesse dia/.test(await p.locator('main').innerText()));
  await p.evaluate(()=>window.__in(`A.day(1);`)); await sleep(200);
  ok('a day with courts gives the hours', /Campos: 18:00–22:00/.test(await p.locator('main').innerText()));
  await p.evaluate(()=>window.__in(`A.tab('manage'); A.sub('venues');`)); await sleep(250);
  await p.locator('[data-act="editVenue"]').click(); await sleep(300);
  ok('the form fits', await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('.hrsline *')].every(e=>e.getBoundingClientRect().right<=innerWidth)));
  ok('the times are wide enough to read', await p.evaluate(()=>document.getElementById('hrsF0').offsetWidth>=120));
  await p.screenshot({path:`${OUT}/court-hours-phone.png`});
  ok('no errors on the phone', p.errs.length===0, p.errs);

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
