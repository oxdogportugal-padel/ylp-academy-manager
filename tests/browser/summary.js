/* The monthly summary, through the real screens. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8969, BASE=`http://localhost:${PORT}`;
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
  const now=n0.getFullYear()+'-'+two(n0.getMonth()+1);
  const SEED=`var D=window.__API.db, M=window.__API.mode;
    D.venues.push({id:'1',name:'Riverside',courts:3});
    D.coaches.push({id:'2',name:'Nina Hart',certLevel:3,venueIds:['1'],email:'n@x.pt'});
    D.players.push({id:'10',name:'Ana Lima',level:3},{id:'11',name:'Tom Reis',level:3},{id:'12',name:'Eva Dias',level:3});
    D.classes.push({id:'20',venueId:'1',coachId:'2',day:0,start:'18:00',duration:90,level:3,capacity:4,playerIds:['10','11','12']});
    D.closures.push({id:'50',classId:'20',venueId:null,from:'${mon[0]}',to:'${mon[0]}',reason:'',makeup:false});
    D.attendance.push({id:'80',classId:'20',date:'${mon[1]}',playerId:'10',status:'present'},{id:'81',classId:'20',date:'${mon[1]}',playerId:'11',status:'present'},{id:'82',classId:'20',date:'${mon[1]}',playerId:'12',status:'excused'});
    D.charges.push({id:'90',playerId:'10',playerName:'Ana Lima',period:'${per}',kind:'monthly',description:'1x/week',amount:45,status:'paid',dueOn:'${per}-08',paidOn:'${per}-05',method:'mbway',note:''},
      {id:'91',playerId:'11',playerName:'Tom Reis',period:'${per}',kind:'monthly',description:'1x/week',amount:45,status:'due',dueOn:'${per}-08',paidOn:'',method:'',note:''});
    M.moves={'${per}':{joined:['12'],left:['999']}};`;
  const main=p=>p.locator('main').innerText(), given=mon.length-1;
  const go=async p=>{ await p.locator('[data-act="tab"][data-id="manage"]').locator('visible=true').first().click(); await sleep(200); await p.locator('.sub [data-id="summary"]').click(); await sleep(500); };
  const cells=(p,label)=>p.locator('.sumtab tbody tr',{hasText:label}).first().locator('td').allInnerTexts();
  let p=await page(SEED);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900); await go(p);

  console.log('\nthis month and the last');
  ok('it opens on this month, up to now', /until now/i.test(await main(p))&&/not over/.test(await main(p))&&await p.locator('[data-act="sumNext"]').isDisabled(), await main(p));
  await p.locator('[data-act="sumPrev"]').click(); await sleep(500);
  const k=await p.locator('.kpis').innerText();
  ok('the four numbers', k.includes(String(given))&&/1 cancelled/.test(k)&&/67%/.test(k)&&/75%/.test(k)&&/45\.00/.test(k), k);
  ok('who joined, by name; who was deleted, only counted', /Joined in the month · 1/.test(await p.locator('#sumPlayers').innerText())&&/Eva Dias/.test(await p.locator('#sumPlayers').innerText())&&/Left in the month · 1/.test(await p.locator('#sumPlayers').innerText())&&/1 since deleted/.test(await p.locator('#sumPlayers').innerText()), await p.locator('#sumPlayers').innerText());
  ok('next to the month before', (await cells(p,'Classes given'))[1]===String(given)&&(await p.locator('.sumtab th').count())===3, await cells(p,'Classes given'));
  ok('what is unpaid is said', /45\.00/.test((await cells(p,'still unpaid'))[1]));
  await p.screenshot({path:`${OUT}/summary.png`,fullPage:true});
  const dl=p.waitForEvent('download'); await p.locator('[data-act="exportSummary"]').click(); const f=await dl, csv=fs.readFileSync(await f.path(),'utf8');
  ok('it can be saved as a sheet', /monthly-summary/.test(f.suggestedFilename())&&/Classes given,/.test(csv), csv);
  await p.evaluate(()=>{ window.__printed=0; window.print=()=>{ window.__printed++; }; });
  await p.locator('[data-act="printPage"]').click();
  ok('and printed', await p.evaluate(()=>window.__printed)===1);
  await p.emulateMedia({media:'print',colorScheme:'dark'}); await sleep(150);
  ok('on paper there are no menus or buttons, and the ink is dark', !await p.locator('header.top').isVisible()&&!await p.locator('.sub').isVisible()&&!await p.locator('[data-act="printPage"]').isVisible()&&
    await p.evaluate(()=>getComputedStyle(document.querySelector('.sumtab td')).color)==='rgb(17, 17, 17)');
  const pdf=await p.pdf({path:`${OUT}/summary.pdf`,format:'A4',margin:{top:'12mm',bottom:'12mm',left:'12mm',right:'12mm'}});
  ok('it fits one page', (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length===1, (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length);
  await p.emulateMedia({media:'screen',colorScheme:'light'});
  await p.locator('#sumPlayers .plink').first().click(); await sleep(400);
  ok('a name opens the player', /Eva Dias/.test(await p.locator('#modalBox').innerText()));
  ok('no errors', p.errs.length===0, p.errs);
  await p.context().close();

  console.log('\nwhat is not known, and what fails');
  p=await page(SEED+`M.seatsSince='${now}-01'; M.sumFail=true;`);
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900); await go(p);
  ok('a failure is said, with a way to try again', /could not be loaded/.test(await main(p)));
  await p.locator('[data-act="sumRetry"]').click(); await sleep(500);
  await p.locator('[data-act="sumPrev"]').click(); await sleep(500);
  ok('before seats were kept: a dash and the reason', (await cells(p,'Joined in the month'))[1]==='—'&&(await cells(p,'Weekly seats filled'))[1]==='—'&&/Not known for this month/.test(await main(p))&&/counted from/.test(await main(p)), await main(p));
  await p.context().close();

  console.log('\non a phone, in Portuguese; and who sees it');
  p=await page(SEED+`window.__API.academy.language='pt';`,{viewport:{width:360,height:780},isMobile:true,hasTouch:true});
  await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900); await go(p); await p.locator('[data-act="sumPrev"]').click(); await sleep(500);
  ok('it fits, both months included', /Aulas dadas/.test(await main(p))&&await p.evaluate(()=>{const c=document.querySelector('.sumtab').parentNode; return c.scrollWidth<=c.clientWidth+1;})&&await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await p.screenshot({path:`${OUT}/summary-phone.png`,fullPage:true});
  await p.context().close();
  for(const role of ['viewer','coach']){
    p=await page(SEED+`M.role='${role}'; M.coachId='2';`);
    await p.goto(BASE+'/',{waitUntil:'load'}); await sleep(900);
    await p.locator('#tabs [data-id="manage"]').click(); await sleep(200);
    ok('not for a '+role, await p.locator('.sub [data-id="summary"]').count()===0);
    await p.context().close();
  }

  await browser.close(); srv.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail?1:0);
})();
