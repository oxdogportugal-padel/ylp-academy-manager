/* Coach hours, through the real screens. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8966, BASE=`http://localhost:${PORT}`;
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
  /* last month: two weekly classes, one session cancelled, one with a substitute */
  const n0=new Date(), two=x=>('0'+x).slice(-2), first=new Date(n0.getFullYear(),n0.getMonth()-1,1);
  const per=first.getFullYear()+'-'+two(first.getMonth()+1), last=new Date(n0.getFullYear(),n0.getMonth(),0).getDate();
  const days=wd=>{ const o=[]; for(let d=1;d<=last;d++) if((new Date(first.getFullYear(),first.getMonth(),d).getDay()+6)%7===wd) o.push(per+'-'+two(d)); return o; };
  const mon=days(0), wed=days(2);
  const SEED=`var D=window.__API.db;
    D.venues.push({id:'1',name:'Riverside',courts:3},{id:'9',name:'Norte',courts:1});
    D.coaches.push({id:'2',name:'Nina Hart',certLevel:3,venueIds:['1'],email:'n@x.pt'},{id:'3',name:'=Rui; Costa',certLevel:3,venueIds:['1'],email:'r@x.pt'});
    D.players.push({id:'10',name:'Ana Lima',level:3});
    D.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:90,level:3,capacity:null,playerIds:['10']},
      {id:'21',venueId:'1',coachId:'3',day:2,start:'10:00',duration:60,level:3,capacity:null,playerIds:['10']});
    D.closures.push({id:'50',classId:'20',venueId:null,from:'${mon[0]}',to:'${mon[0]}',reason:'',makeup:false});
    D.substitutes.push({id:'70',classId:'20',date:'${mon[1]}',coachId:'3'});
    D.attendance.push({id:'80',classId:'20',date:'${mon[2]}',playerId:'10',status:'present'});`;
  const main=p=>p.locator('main').innerText(), lab=m=>Math.floor(m/60)+' h'+(m%60?' '+two(m%60):'');
  const ninaMin=(mon.length-2)*90, ruiMin=wed.length*60+90;
  let p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('#tabs [data-id="manage"]').click(); await sleep(200);
  await p.locator('.sub [data-id="hours"]').click(); await sleep(500);

  console.log('\nthis month');
  ok('it opens on this month, up to now', /until now/.test(await main(p))&&/still to come/i.test(await main(p)), await main(p));
  ok('no month after this one', await p.locator('[data-act="hrsNext"]').isDisabled());

  console.log('\nlast month');
  await p.locator('[data-act="hrsPrev"]').click(); await sleep(500);
  const rows=await p.locator('.hrsrow').allInnerTexts(), nina=rows.find(r=>/Nina/.test(r)), rui=rows.find(r=>/Rui/.test(r));
  ok('Nina: without the cancelled one and the one she missed', nina.includes(lab(ninaMin))&&nina.includes((mon.length-2)+' sessions'), {nina,want:lab(ninaMin)});
  ok('Rui: his own and the one he stood in for', rui.includes(lab(ruiMin))&&/1 as a substitute/.test(rui), {rui,want:lab(ruiMin)});
  ok('sessions without attendance are pointed out', nina.includes((mon.length-3)+' without attendance'), nina);
  ok('the total adds up', (await p.locator('.kpis').innerText()).includes(lab(ninaMin+ruiMin)), await p.locator('.kpis').innerText());
  await p.locator('.hrsrow',{hasText:'Rui'}).locator('[data-act="hrsOpen"]').click(); await sleep(200);
  ok('each session can be seen', await p.locator('.hrslist .row').count()===wed.length+1&&/instead of Nina Hart/.test(await p.locator('.hrslist').innerText()));
  await p.screenshot({path:`${OUT}/coach-hours.png`});
  const [dl]=await Promise.all([p.waitForEvent('download'),p.locator('[data-act="exportHours"]').click()]);
  const csv=fs.readFileSync(await dl.path(),'utf8'), lines=csv.replace('\ufeff','').split('\r\n');
  ok('the spreadsheet has a line per session given', lines.length===1+mon.length-1+wed.length&&/^Coach,Date,Time,Club,Hours/.test(lines[0])&&csv.includes('1.50'), lines.slice(0,3));
  ok('a name that looks like a formula stays text', csv.includes("'=Rui; Costa")&&!/(^|\n)"?=/.test(csv), lines[1]);
  ok('named by its month', dl.suggestedFilename()===`bandeja-hours-${per}.csv`, dl.suggestedFilename());

  console.log('\nwhen something changes or fails');
  await p.evaluate(m=>{ window.__API.db.closures.push({id:'51',classId:'21',venueId:null,from:m,to:m,reason:'',makeup:false}); window.__API.academy.revision='x1'; window.__API.mode.hoursIncomplete=true; },wed[0]);
  await p.evaluate(()=>window.dispatchEvent(new Event('focus'))); await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange'))); await sleep(900);
  ok('a change in the academy is counted at once', (await p.locator('.hrsrow',{hasText:'Rui'}).innerText()).includes(lab(ruiMin-60)), await p.locator('.hrsrow',{hasText:'Rui'}).innerText());
  ok('a month with missing history says so', /not complete/.test(await main(p)));
  await p.evaluate(()=>{ window.__API.mode.hoursFail=true; });
  await p.locator('[data-act="hrsPrev"]').click(); await sleep(500);
  ok('a failure is said, once', /could not be loaded/.test(await main(p)), await main(p));
  await p.locator('[data-act="hrsRetry"]').click(); await sleep(500);
  ok('and can be tried again', await p.locator('.hrsrow').count()===2);
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\non a phone, in Portuguese; and who sees it');
  p=await page(SEED+`window.__API.academy.language='pt';`,{viewport:{width:360,height:780},isMobile:true,hasTouch:true});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
  await p.locator('[data-act="tab"][data-id="manage"]').locator('visible=true').first().click(); await sleep(200);
  await p.locator('.sub [data-id="hours"]').click(); await sleep(400);
  await p.locator('[data-act="hrsPrev"]').click(); await sleep(400);
  await p.locator('[data-act="hrsOpen"]').first().click(); await sleep(200);
  ok('it fits', /Horas dadas/i.test(await main(p))&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), await main(p));
  await p.screenshot({path:`${OUT}/coach-hours-phone.png`});
  await p.context().close();
  for(const role of ['viewer','coach']){
    p=await page(SEED+`window.__API.mode.role='${role}'; window.__API.mode.coachId='2';`);
    await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
    await p.locator('#tabs [data-id="manage"]').click(); await sleep(200);
    ok(`a ${role} has no such screen`, await p.locator('.sub [data-id="hours"]').count()===0&&await p.locator('.sub [data-id="closures"]').count()===1);
    await p.context().close();
  }

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
