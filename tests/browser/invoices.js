/* The academy's own invoicing app: connecting it, choosing the VAT, an invoice
   for each payment, what went wrong, and undoing. Invented names only. */
const { chromium } = require('playwright');
const http=require('http'), fs=require('fs'), path=require('path');
const SCRATCH=path.join(__dirname,'..','fake')+path.sep;
const root=process.env.APP_DIR||path.join(__dirname,'..','..','client');
const OUT=path.join(__dirname,'..','out'); fs.mkdirSync(OUT,{recursive:true});
const PORT=8973, BASE=`http://localhost:${PORT}`;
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
async function page(setup,opts={},at='/',tab=true){
  const ctx=await browser.newContext(Object.assign({viewport:{width:1280,height:900},locale:'en-GB'},opts));
  await ctx.route(/^https:\/\/\w+\.exemplo\.pt\//,r=>r.fulfill({contentType:'text/html',body:'<title>elsewhere</title>'}));
  const p=await ctx.newPage(); p.setDefaultTimeout(5000); p.errs=[]; p.on('pageerror',e=>p.errs.push(String(e)));
  await p.addInitScript({path:SCRATCH+'fakeapi.js'});
  await p.addInitScript(`if(window.__API&&location.hostname==='localhost'){${setup||''}}`);
  await p.goto(BASE+at,{waitUntil:'load'}); await sleep(900);
  if(tab){ await p.locator('[data-act="tab"][data-id="payments"]:visible').first().click(); await sleep(300); }
  return p;
}
const D=new Date(), T=`${D.getFullYear()}-${('0'+(D.getMonth()+1)).slice(-2)}-${('0'+D.getDate()).slice(-2)}`, M=T.slice(0,7);
const SEED=`window.__API.mode.today='${T}'; const D=window.__API.db;
  D.players.push({id:'10',name:'Ana Lima',level:3,contact:'912 345 678'},{id:'12',name:'Bruno Sá',level:3,contact:'913 000 111'});
  const c=(id,pl,n,amt)=>D.charges.push({id,playerId:pl,playerName:n,period:'${M}',kind:'monthly',description:'1x/week',amount:amt,status:'due',dueOn:'${T}',paidOn:'',method:'',note:''});
  D.venues.push({id:'1',name:'Clube Norte',courts:3}); D.coaches.push({id:'2',name:'Rui Reis',certLevel:3,venueIds:['1'],email:'rui@exemplo.pt'});
  D.classes.push({id:'3',venueId:'1',coachId:'2',day:0,start:'19:00',duration:60,level:3,capacity:4,playerIds:['10','12']});
  c('90','10','Ana Lima',45); c('93','12','Bruno Sá',45);`;
const APP=`window.__API.db.invoicing={name:'InvoiceXpress',status:'ready',account:'Clube Exemplo, Lda',taxId:'500000000',series:'BDJ2026',warnings:[],options:{auto:true,email:true,item:'Aulas',tax:{name:'IVA23'}}};`;
const row=(p,n)=>p.locator('.payrow',{hasText:n});
const text=(p,s)=>p.locator(s).innerText();
const pay=async(p,n,amt)=>{ await row(p,n).locator('[data-act="payCharge"]').click(); await sleep(200); if(amt) await p.locator('#pyAmount').fill(amt); await p.locator('[data-act="saveModal"]').click(); await sleep(900); };
const db=(p,k)=>p.evaluate(x=>window.__API.db[x],k);

(async()=>{
  await new Promise(r=>srv.listen(PORT,r));
  browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}).catch(()=>chromium.launch());

  console.log('\nwithout an app');
  let p=await page(SEED);
  ok('Payments asks for the app', /Invoices are off/.test(await text(p,'#invBar')) && await p.locator('[data-act="invConnect"]').count()===1);
  await pay(p,'Ana Lima');
  ok('a payment is recorded all the same, with no invoice', (await db(p,'charges'))[0].status==='paid' && !(await db(p,'invoices')).length && await p.locator('[data-act="invList"]').count()===0);
  await p.locator('[data-act="tab"][data-id="home"]:visible').first().click(); await sleep(200);
  ok('Home says it too', /Connect your invoicing app/.test(await text(p,'.hgrid')));
  await p.locator('[data-act="tab"][data-id="payments"]:visible').first().click(); await sleep(200);
  await p.locator('[data-act="invConnect"]').click(); await sleep(200);
  ok('the test environment warns that invoices are real', /the invoices are real/.test(await text(p,'#modalBox')));
  await p.selectOption('#ivApp',''); await p.locator('[data-act="saveModal"]').click(); await sleep(150);
  ok('another app needs its address', await p.locator('#ivUrl').isVisible() && await p.locator('#modalBox').count()===1);
  await p.screenshot({path:OUT+'/invoices-connect.png'});
  await p.evaluate(()=>{window.__API.mode.invFail={'invoicing/connect':'app-unreachable'};});
  await p.locator('#ivUrl').fill('https://mcp.exemplo.pt/mcp'); await p.locator('[data-act="saveModal"]').click(); await sleep(300);
  ok('a refusal is explained and can be tried again', /did not answer/.test(await text(p,'#toastEl')) && await p.locator('#modalBox [data-act="saveModal"]').isEnabled());
  await p.evaluate(()=>{window.__API.mode.invFail=null;});
  await p.locator('[data-act="saveModal"]').click(); await p.waitForURL('https://login.exemplo.pt/**',{timeout:5000}).catch(()=>{});
  ok('then the app\'s own sign-in opens', p.url().startsWith('https://login.exemplo.pt/'), p.url());

  console.log('\ncoming back');
  await p.goto(BASE+'/?code=abc&state=bdj.777.xyz&iss=https%3A%2F%2Flogin.exemplo.pt',{waitUntil:'load'}); await sleep(1500);
  ok('the address is clean at once', !/code=|state=/.test(p.url()), p.url());
  ok('the answer went to the function', await p.evaluate(()=>{const f=window.__API.mode.finished; return f.code==='abc'&&f.state==='bdj.777.xyz'&&f.iss==='https://login.exemplo.pt';}));
  ok('and the VAT is asked for', /Clube Exemplo/.test(await text(p,'#modalBox')) && await p.locator('#ivTax').inputValue()==='');
  await p.locator('[data-act="saveModal"]').click(); await sleep(150);
  ok('nothing is chosen for the academy', await p.locator('#ivTax').count()===1 && (await db(p,'invoicing')).options===null);
  await p.selectOption('#ivTax','Isento');
  ok('no VAT asks why', await p.locator('#ivWhy').isVisible() && !(await p.locator('#ivWhy2').isVisible()));
  await p.screenshot({path:OUT+'/invoices-setup.png'});
  await p.locator('[data-act="saveModal"]').click(); await sleep(150);
  ok('…and waits for it', await p.locator('#ivTax').count()===1);
  await p.selectOption('#ivWhy','M10'); await p.locator('[data-act="saveModal"]').click(); await sleep(500);
  ok('the choice is saved', await db(p,'invoicing').then(x=>x.options.tax.exemption==='M10'&&x.options.auto&&!x.options.email&&x.options.otherTax===null));
  await p.reload({waitUntil:'load'}); await sleep(900);
  ok('a reload does not repeat it', await p.evaluate(()=>!window.__API.mode.finished));

  console.log('\nan invoice per payment');
  p=await page(SEED+APP);
  ok('the bar says which company', /InvoiceXpress · Clube Exemplo, Lda · automatic/.test(await text(p,'#invBar')));
  await pay(p,'Ana Lima','20'); await pay(p,'Ana Lima');
  let inv=await db(p,'invoices');
  ok('two payments, two invoices', inv.length===2 && inv.every(x=>x.status==='issued') && inv.map(x=>x.amount).join()==='20,25', inv);
  ok('their numbers are on the row', /FR BDJ2026\/\d+, FR BDJ2026\/\d+/.test(await row(p,'Ana Lima').innerText()), await row(p,'Ana Lima').innerText());
  await p.screenshot({path:OUT+'/invoices.png'});
  await row(p,'Ana Lima').locator('[data-act="invList"]').click(); await sleep(200);
  ok('each payment shows its own', await p.locator('.invrow').count()===2 && await p.locator('[data-act="invIssue"]').count()===0);
  await p.screenshot({path:OUT+'/invoices-list.png'});
  const [w]=await Promise.all([p.context().waitForEvent('page'),p.locator('[data-act="invOpen"]').first().click()]); await sleep(400);
  ok('it opens from the app', w.url().startsWith('https://files.exemplo.pt/'), w.url()); await w.close();
  await p.locator('#modalBox [data-act="closeModal"]').last().click(); await sleep(150);

  console.log('\nundoing');
  await row(p,'Ana Lima').locator('[data-act="unpayCharge"]').click(); await sleep(250);
  ok('it says a credit note will be issued, before anything', /credit note for €25\.00/.test(await text(p,'#modalBox')) && (await db(p,'charges'))[0].status==='paid', await text(p,'#modalBox'));
  await p.locator('[data-act="saveModal"]').click(); await sleep(1000);
  inv=await db(p,'invoices');
  ok('then both happen', (await db(p,'charges'))[0].status==='due' && inv.filter(x=>x.credit&&x.status==='issued').length===1, inv);

  console.log('\nwhen it does not go');
  await p.evaluate(()=>{window.__API.mode.invRefuse='Contribuinte inválido';});
  await pay(p,'Bruno Sá');
  ok('the payment stays, and the problem shows', (await db(p,'charges'))[1].status==='paid' && /1 invoice not issued/.test(await text(p,'#invFailed')));
  await p.locator('#invFailed [data-act="goInvoices"]').click(); await sleep(200);
  ok('with what the app said', /Contribuinte inválido/.test(await text(p,'.invrow')));
  await p.evaluate(()=>{window.__API.mode.invRefuse=null;});
  await p.locator('[data-act="invRetry"]').click(); await sleep(1000);
  ok('trying again issues it', await p.locator('#invFailed').count()===0 && /FR BDJ/.test(await row(p,'Bruno Sá').innerText()));
  ok('no page errors', !p.errs.length, p.errs);

  console.log('\nby hand, signed out, other roles');
  p=await page(SEED+APP+'window.__API.db.invoicing.options.auto=false;');
  await pay(p,'Bruno Sá');
  ok('by hand: none until asked', !(await db(p,'invoices')).length && /No invoice/.test(await row(p,'Bruno Sá').innerText()));
  await row(p,'Bruno Sá').locator('[data-act="invList"]').click(); await sleep(150); await p.locator('[data-act="invIssue"]').click(); await sleep(1000);
  ok('…then one', (await db(p,'invoices')).length===1 && (await db(p,'invoices'))[0].status==='issued');
  p=await page(SEED+APP+"window.__API.db.invoicing.status='signed-out'; window.__API.db.invoices.push({id:'5',chargeId:'90',partId:null,credit:false,forId:null,amount:45,status:'queued',number:'',emailed:false,issuedOn:'',problem:''});");
  ok('signed out: said, and nothing is tried', /no longer accepts the sign-in/.test(await text(p,'#invBar')) && !(await p.evaluate(()=>window.__API.calls.includes('invoice/run'))));
  p=await page(SEED+"window.__API.mode.role='coordinator';");
  ok('a coordinator sees it but cannot connect', /owner has to connect/.test(await text(p,'#invBar')) && await p.locator('[data-act="invConnect"]').count()===0);

  console.log('\nthe player form');
  p=await page(SEED+APP,{},'/',false);
  await p.locator('[data-act="tab"][data-id="manage"]:visible').first().click(); await p.locator('[data-act="sub"][data-id="players"]').first().click(); await p.locator('[data-act="editPlayer"][data-id="10"]').first().click(); await sleep(200);
  await p.locator('#pTaxId').fill('513171631'); await p.locator('[data-act="saveModal"]').click(); await sleep(200);
  ok('a wrong tax number is caught before saving', await p.locator('#pTaxId').count()===1 && /tax number/.test(await text(p,'#toastEl')));
  await p.locator('#pTaxId').fill('513 171 630'); await p.locator('#pInvName').fill('Empresa Exemplo, Lda'); await p.locator('[data-act="saveModal"]').click(); await sleep(500);
  ok('a right one is saved', await db(p,'players').then(l=>l[0].taxId==='513 171 630'&&l[0].invoiceName==='Empresa Exemplo, Lda'));

  p=await page(SEED+APP+"window.__API.academy.language='pt';",{viewport:{width:390,height:844}});
  await pay(p,'Ana Lima');
  ok('on a phone nothing runs off the side', await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), await p.evaluate(()=>document.documentElement.scrollWidth));
  await p.screenshot({path:OUT+'/invoices-phone.png'});
  ok('no page errors', !p.errs.length, p.errs);

  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close(); srv.close(); process.exit(fail?1:0);
})();
