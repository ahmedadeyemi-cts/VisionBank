import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
function once(s,anchor,addition){if(s.split(anchor).length!==2)throw Error('Unexpected production anchor: '+anchor.slice(0,90));return s.replace(anchor,addition);}
export function integrate(source){
 if(source.includes('VB_CEG_REPORT_V1'))throw Error('Already integrated');
 for(const required of ['async function vbRepSearch(','async function authorizeLegacySecurityRequest(','async function sendEmail(','ABANDONED_CALLBACK_SETTINGS','async function runAllScheduledTasks('])if(!source.includes(required))throw Error('Missing production anchor: '+required);
 const route='if (path === "/api/webex/daily-reports" && method === "GET") {';
 source=once(source,route,`if (path === "/api/webex/ceg-report" || path.startsWith("/api/webex/ceg-report/")) {
  return vbCegHandle(request, vbCegDeps(env), cors);
}
`+route);
 const cron='    ["fax", () => runFaxSchedule(env)]';
 source=once(source,cron,cron+',\n    ["ceg-performance-report", () => vbCegScheduled(vbCegDeps(env))]');
 return source+`
/* VB_CEG_REPORT_V1 -- aggregated report and manual callback reconciliation */
import {handle as vbCegHandle,scheduled as vbCegScheduled} from './ceg-reporting/service.mjs';
import {readFollowups as vbCegReadFollowups} from './callback-settings/followup.mjs';
function vbCegDeps(env){
 const ns=env.ABANDONED_CALLBACK_SETTINGS;
 const store=ns.get(ns.idFromName(env.WEBEX_ORG_ID+':ceg-reporting:v1'));
 const callbackStore=ns.get(ns.idFromName(env.WEBEX_ORG_ID+':settings:v1'));
 const deadline=Date.now()+90000;
 return {
  search:query=>vbRepSearch(env,query,deadline),
  followups:ids=>vbCegReadFollowups(callbackStore,ids),
  authorize:(request,admin)=>authorizeLegacySecurityRequest(request,env,{roles:['superadmin','admin'],session:admin}),
  store:async(op,body)=>{
    const res=await store.fetch(new Request('https://callback-settings.internal/ceg-reporting/'+op,{method:body?'POST':'GET',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})}));
    const data=await res.json();if(!res.ok||data.success!==true)throw Error('report-settings-storage-unavailable');return data;
  },
  send:options=>sendEmail(env,options)
 };
}
`;
}
export function integrateCompanion(source,relative='./ceg-reporting/service.mjs'){
 if(source.includes('VB_CEG_REPORT_STORE_V1'))throw Error('Already integrated');
 const anchor='if(u.pathname.startsWith(\'/directory/\'))return this.directory.fetch(request);';
 const alternatives=[anchor,'if (u.pathname.startsWith("/directory/")) return this.directory.fetch(request);'];
 const found=alternatives.filter(a=>source.split(a).length===2);if(found.length!==1)throw Error('Unexpected callback companion baseline');
 return "/* VB_CEG_REPORT_STORE_V1 */\nimport {reportingStore as vbCegReportingStore} from "+JSON.stringify(relative)+";\n"+once(source,found[0],"if(u.pathname.startsWith('/ceg-reporting/'))return await vbCegReportingStore(request,this.storage);\n      "+found[0]);
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const [mode,input,output]=process.argv.slice(2);if(!['main','companion'].includes(mode)||!input||!output)throw Error('Usage: integrate-ceg-reporting.mjs main|companion input output');
 fs.writeFileSync(output,(mode==='main'?integrate:integrateCompanion)(fs.readFileSync(input,'utf8')),{flag:'wx',mode:0o600});
}
