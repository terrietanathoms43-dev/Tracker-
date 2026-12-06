// Verify independent date preferences through authenticated report navigation, using a disposable CI database.
import assert from "node:assert/strict";
import { closePool, openBrowser, query, sleep } from "./test-walkthrough/lib.mjs";
const url=new URL(process.env.DATABASE_URL??"");
const base=new URL(process.env.TEST_BASE_URL??"http://localhost:3015");
if(process.env.REPORT_TEST_ISOLATED!=="1"||!["localhost","127.0.0.1"].includes(url.hostname)||url.pathname!=="/report_ci"||!["localhost","127.0.0.1"].includes(base.hostname))throw Error("Use only a disposable local report_ci database.");
const browsers=[];
const check=(ok,message)=>{assert.ok(ok,message);console.log("PASS: "+message);};
const shift=(day,days)=>{const d=new Date(day+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
async function until(fn,message){for(let i=0;i<80;i++){if(await fn())return;await sleep(300);}throw Error(message);}
async function active(browser,label){await until(()=>browser.evaluate('document.querySelector(\'nav[aria-label="Date range"] a[aria-current="page"]\')?.textContent.trim() === '+JSON.stringify(label)), "Expected date preset "+label);}
async function switchTo(browser,label){check(await browser.click(label,{exact:true,within:'nav[aria-label="Report view"]'}),"Switch to "+label);await until(()=>browser.evaluate('document.querySelector(\'nav[aria-label="Report view"] a[aria-current="page"]\')?.textContent.trim() === '+JSON.stringify(label)),"Expected view "+label);}
async function pick(browser,label){check(await browser.click(label,{exact:true,within:'nav[aria-label="Date range"]'}),"Choose "+label);}
async function custom(browser,from,to){await pick(browser,"Custom");check(await browser.type("#report-from",from),"Enter custom start");if(to)check(await browser.type("#report-to",to),"Enter custom end");check(await browser.click("Apply",{exact:true}),"Apply custom range");await until(()=>browser.evaluate('new URLSearchParams(location.search).get("from") === '+JSON.stringify(from)),"Custom date did not apply");}
try{
 const [{day:today}]=await query("select to_char(now() at time zone 'America/Jamaica','YYYY-MM-DD') as day");
 const b=await openBrowser({role:"leader",width:1280,height:900});browsers.push(b);
 await b.goto("/reports?cut=leader",3000);
 await active(b,"Month");
 await pick(b,"3 months");await active(b,"3 months");
 await switchTo(b,"Active scope");
 await pick(b,"Daily");await active(b,"Daily");
 check(await b.click("Every day",{exact:true}),"Select Every day cadence");
 await until(()=>b.evaluate('document.querySelector("[data-cadence=daily]") !== null'),"Daily cadence not applied");
 await switchTo(b,"Workload");await active(b,"3 months");
 check(true,"Activity restores its previous range, not the daily scope");
 await pick(b,"Month");await active(b,"Month");
 await switchTo(b,"Active scope");await active(b,"Daily");
 check(await b.evaluate('document.querySelector("[data-cadence=daily]") !== null'),"Scope restores its daily cadence");
 check(await b.click("Weekdays",{exact:true}),"Select Weekdays cadence");
 await until(()=>b.evaluate('document.querySelector("[data-cadence=weekdays]") !== null'),"Weekdays not selected");
 await switchTo(b,"Executive health");await active(b,"Month");
 await switchTo(b,"Active scope");await active(b,"Daily");
 check(await b.evaluate('document.querySelector("[data-cadence=weekdays]") !== null'),"Weekdays restored after switching");
 const scopeFrom=shift(today,-11),activityFrom=shift(today,-19),activityTo=shift(today,-4);
 await custom(b,scopeFrom);
 await switchTo(b,"Workload");await active(b,"Month");
 await custom(b,activityFrom,activityTo);
 await switchTo(b,"Active scope");
 check(await b.evaluate('document.querySelector("#report-from")?.value === '+JSON.stringify(scopeFrom)),"Custom scope Since is independent");
 await switchTo(b,"My work");
 check(await b.evaluate('document.querySelector("#report-from")?.value === '+JSON.stringify(activityFrom)+' && document.querySelector("#report-to")?.value === '+JSON.stringify(activityTo)),"Custom activity dates are restored across activity views");
 await b.goto("/reports?cut=scope",3000);
 check(await b.evaluate('document.querySelector("#report-from")?.value === '+JSON.stringify(scopeFrom)),"Bare scope URL restores saved dates after reload");
 await b.goto("/reports?cut=leader",3000);
 check(await b.evaluate('document.querySelector("#report-from")?.value === '+JSON.stringify(activityFrom)+' && document.querySelector("#report-to")?.value === '+JSON.stringify(activityTo)),"Bare activity URL restores saved dates after reload");
 await b.goto("/reports?cut=scope&cadence=daily",3000);await active(b,"Daily");
 check(await b.evaluate('document.querySelector("[data-cadence=daily]") !== null'),"Explicit shared URL overrides remembered dates");
 const m=await openBrowser({role:"member",width:390,height:844});browsers.push(m);
 await m.goto("/reports?cut=member",3000);await active(m,"Month");
 await switchTo(m,"Active scope");await pick(m,"Daily");await active(m,"Daily");
 await switchTo(m,"My work");await active(m,"Month");
 await switchTo(m,"Active scope");await active(m,"Daily");
 check(true,"Independent memory also works on mobile member view");
 console.log("Independent report date memory regression passed.");
}finally{for(const b of browsers)await b.close();await closePool();}
