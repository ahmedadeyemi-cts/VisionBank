import {COLS,NOTES,HOURS_NOTES,HOURS_HEAD,hoursReconciliation,display,attachment,cacheNote} from './ceg-reporting/exports.mjs?v=7';
import {central,addDays,deliveryPeriod,deliveryPeriodLabel} from './ceg-reporting/metrics.mjs?v=5';
const $=id=>document.getElementById(id),base=window.VBPortalSession.workerOrigin+'/api/webex/ceg-report';let loaded=null,selection=null;
const today=central(Date.now()).date;$('from').value=$('to').value=today;$('from').max=$('to').max=today;
function setStatus(id,text,error=false){const el=$(id);el.textContent=text;el.className=error?'error':'';}
async function api(path='',options={},admin=false){const headers=admin?window.VBPortalSession.authHeaders(options.headers):options.headers;const response=await fetch(base+path,{...options,headers,credentials:'omit',cache:'no-store'});const data=await response.json();if(!response.ok||data.success!==true)throw Object.assign(Error(data.error||'report-unavailable'),{retryAfterSeconds:data.retryAfterSeconds||0});return data;}
const params=()=>({from:$('from').value,to:$('to').value,group:$('group').value});
function cell(tag,value){const el=document.createElement(tag);el.textContent=value;return el;}
function render(r){const metrics=[['Inbound','inbound'],['Calls queued','queued'],['Answered calls','handled'],['Total abandoned','totalAbandoned'],['Abandonment','abandonPct','pct'],['Under 15 seconds','short'],['Adjusted abandoned','adjusted'],['Called back and answered','calledBack'],['Abandons after callbacks','remainingAbandoned'],['Adjusted after callbacks (15s+)','remainingAdjusted'],['Busiest hour(s)','busiestHours','peak'],['Highest abandonment hour(s)','highAbandonHours','peak'],['Average handle time','averageHandle','time'],['CEG answered','ceg','team'],['Back-Up CEG answered','backup','team'],['Retail CEG answered','retail','team'],['Dashboard follow-up eligible','dashboardFollowups'],['Dashboard follow-ups completed','dashboardCompleted'],['Dashboard follow-ups pending','dashboardRemaining'],['Unresolved calls','unresolved']];
 const cardFor=(total)=>([label,key,type])=>{const x=document.createElement('div');x.className='kpi';x.append(cell('span',label),cell('strong',type==='team'?display(total[key])+' ('+display(total[key+'Pct'],'pct')+')':display(total[key],type)));return x;};
 $('audit-panel').hidden=!r.classification;$('audit-kpis').replaceChildren(...[['Analyzer handled','analyzerHandled'],['Analyzer abandoned','analyzerAbandoned'],['Analyzer abandonment','analyzerAbandonPct','pct'],['IVR departures (Analyzer category)','ivrDepartures']].map(cardFor(r.total)));
 $('kpis').replaceChildren(...metrics.map(cardFor(r.total)));$('kpis').hidden=false;
 function renderTable(id,columns,rows,total){
  const head=document.createElement('thead'),hr=document.createElement('tr');hr.append(...columns.map(c=>cell('th',c[0])));head.append(hr);const body=document.createElement('tbody');
  for(const row of [...rows,total]){const tr=document.createElement('tr');if(row===total)tr.className='total';tr.append(...columns.map(c=>cell('td',display(row[c[1]],c[2]))));body.append(tr);}$(id).replaceChildren(head,body);
 }
 function renderHours(id,t){const max=Math.max(1,...t.volume);$(id).replaceChildren(...t.volume.map((n,h)=>{const el=document.createElement('div');el.className='hour';const bar=cell('progress','');bar.max=max;bar.value=n;bar.title=n+' queued';el.append(cell('span',String(h).padStart(2,'0')+':00'),bar,cell('b',n+' / '+t.abandons[h]));return el;}));}
 renderTable('table',COLS,r.rows,r.total);$('detail').hidden=false;
 renderHours('hours',r.total);$('hours-panel').hidden=false;
 const split=!!r.afterHours;$('business-title').hidden=$('after-panel').hidden=$('calendar-panel').hidden=!split;
 if(split){
  $('after-kpis').replaceChildren(...metrics.map(cardFor(r.afterHours.total)));
  renderTable('after-table',COLS,r.afterHours.rows,r.afterHours.total);renderHours('after-hours',r.afterHours.total);
  $('calendar-source').textContent='Source: Webex '+r.hoursCalendar.name+' · '+r.hoursCalendar.timezone+' · fetched '+new Date(r.hoursCalendar.fetchedAt).toLocaleString('en-US',{timeZone:'America/Chicago'})+' CT. Dates use the current Webex calendar.';
  const head=document.createElement('thead'),hr=document.createElement('tr');hr.append(...HOURS_HEAD.map(x=>cell('th',x)));head.append(hr);const body=document.createElement('tbody');
  for(const row of hoursReconciliation(r)){const tr=document.createElement('tr');if(row[0]==='TOTAL')tr.className='total';tr.append(...row.map(x=>cell('td',display(x))));body.append(tr);}$('calendar-table').replaceChildren(head,body);
 }
 $('notes').replaceChildren(...[...NOTES,...(split?HOURS_NOTES:[])].map(n=>cell('li',n)));$('quality').textContent='Reconciliation: '+(r.total.activeContacts??r.total.active)+' active ('+(r.total.activeAnswered??0)+' answered); '+(r.total.unresolved??r.total.otherOutcome)+' unresolved; '+r.total.other+' other/unmapped handled; '+r.total.unknownElapsed+' missing elapsed; '+r.total.unknownQueue+' unknown queue; '+r.total.unknownWait+' missing wait; '+r.total.unknownHandle+' missing handle. Wait samples: '+r.total.waitSamples+'; handle samples: '+r.total.handleSamples+'.';$('definitions').hidden=false;
}
let reportRunning=false,retryUntil=0,retryTimer=null;
const runButton=$('filters').querySelector('button');
function sameRange(a,b){return a&&b&&a.from===b.from&&a.to===b.to&&a.group===b.group;}
function reportStatus(r){return 'Report loaded · '+(r.afterHours?'Business hours only in main KPIs · ':'')+(r.classification?'Dashboard-aligned operational counts · ':'Analyzer termination counts · ')+(r.partial?'Current day is partial · ':'')+(r.callbacksAvailable?'Callback updates included':'Callback storage unavailable; callback metrics are blank')+' · As of '+new Date(r.asOf).toLocaleString('en-US',{timeZone:'America/Chicago'})+(r.webexCache?' · '+cacheNote(r):'');}
async function run(){if(reportRunning||Date.now()<retryUntil)return;reportRunning=true;runButton.disabled=true;const p=params(),previous=sameRange(p,selection)?loaded:null;setStatus('status','Loading Webex and callback records…');$('pdf').disabled=$('xlsx').disabled=true;if(!previous){loaded=null;for(const id of ['business-title','kpis','audit-panel','detail','hours-panel','after-panel','calendar-panel','definitions'])$(id).hidden=true;}
 try{const r=await api('?'+new URLSearchParams(p));if(!r.afterHours||!r.hoursCalendar)throw Error('webex-business-calendar-unavailable');selection=p;loaded=r;render(r);$('pdf').disabled=$('xlsx').disabled=false;setStatus('status',reportStatus(r),!r.callbacksAvailable||!!r.webexCache?.stale);}
 catch(e){
  const limited=e.message==='upstream-rate-limited',busy=e.message==='report-busy',retry=Math.max(1,Math.ceil(e.retryAfterSeconds||((limited||busy)?10:0)));
  if(limited||busy){retryUntil=Date.now()+retry*1000;const update=()=>{const remaining=Math.max(0,Math.ceil((retryUntil-Date.now())/1000));setStatus('status',(limited?'Webex is temporarily limiting reporting requests.':'Another reporting request is in progress.')+(remaining?' Try again in '+remaining+'s.':' You can run the report again now.')+(previous?' Previous snapshot remains visible; it has not been refreshed.':' No values were estimated.'),true);if(!remaining){clearInterval(retryTimer);retryTimer=null;runButton.disabled=reportRunning;}};update();clearInterval(retryTimer);retryTimer=setInterval(update,1000);}
  else setStatus('status','Unable to load report: '+(['webex-business-calendar-unavailable','unsupported-webex-business-calendar'].includes(e.message)?'Webex operating hours could not be verified. No all-hours values are substituted.':e.message+'. ')+(previous?'Previous snapshot remains visible; it has not been refreshed.':'No values were estimated.'),true);
 }finally{reportRunning=false;if(Date.now()>=retryUntil)runButton.disabled=false;}}
$('filters').addEventListener('submit',e=>{e.preventDefault();run();});
for(const f of ['pdf','xlsx'])$(f).addEventListener('click',()=>{if(!loaded)return;try{const file=attachment(loaded,f),url=URL.createObjectURL(new Blob([file.bytes],{type:file.mime})),a=document.createElement('a');a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{setStatus('status','Export failed; please retry.',true);}});
const frequencies=['daily','weekly','monthly'],weekdays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const periodText=(range)=>range.from===range.to?range.from:range.from+' to '+range.to;
const titleCase=f=>f[0].toUpperCase()+f.slice(1);
let savedSchedules=[];
function scheduleLabel(d){return d.frequency==='daily'?'Every day':d.frequency==='weekly'?weekdays[d.sendDay-1]:'Day '+d.sendDay+' of each month';}
function scheduleCard(d){
 const card=cell('article','');card.className='schedule-card';
 const head=cell('div','');head.className='schedule-card-head';const status=cell('span',d.enabled?'Enabled':'Disabled');status.className='schedule-badge'+(d.enabled?' enabled':'');head.append(cell('h3',titleCase(d.frequency)+' report'),status);
 const detail=cell('p',scheduleLabel(d)+' · '+d.time+' CT');detail.className='schedule-time';
 const period=cell('p',deliveryPeriodLabel(d.frequency,d.periodMode||'current'));period.className='muted';
 const format=cell('p','Attachments: '+d.formats.map(f=>f==='xlsx'?'Excel (.xlsx)':'PDF').join(' + '));format.className='schedule-attachments';
 card.append(head,detail,period,format);
 for(const [label,addresses] of [['To — primary recipients',d.recipients],['CC — copy recipients',d.cc||[]]]){
  const title=cell('h4',label+' ('+addresses.length+')'),list=cell('ul','');list.className='recipient-list';
  list.append(...addresses.map(x=>cell('li',x)));const empty=cell('p','None configured.');empty.className='muted';card.append(title,addresses.length?list:empty);
 }return card;
}
async function refreshDeliverySummary(){
 $('delivery-summary').hidden=true;setStatus('delivery-status','Loading email delivery schedules…');
 try{
  const {schedules}=await api('/delivery-summary');
  if(!Array.isArray(schedules)||schedules.length!==3)throw Error('schedule-data-unavailable');
  $('delivery-summary').replaceChildren(...schedules.map(scheduleCard));$('delivery-summary').hidden=false;
  const enabled=schedules.filter(c=>c.enabled).length;
  setStatus('delivery-status',enabled?enabled+' of 3 automatic schedules enabled.':'All automatic schedules are disabled. No emails are currently scheduled.');
 }catch(e){setStatus('delivery-status','Unable to retrieve delivery settings: '+e.message,true);}
}
function updatePeriodPreview(f){const mode=$(f+'-period').value;$(f+'-period-preview').textContent='If sent now: '+periodText(deliveryPeriod(f,mode))+(mode==='current'?' · through send time (CT)':' · full closed dates (CT)');}
for(const f of frequencies)$(f+'-period').addEventListener('change',()=>updatePeriodPreview(f));
function fillSchedule(c){
 const f=c.frequency;
 $(f+'-period').value=c.periodMode||'current';updatePeriodPreview(f);$(f+'-enabled').checked=c.enabled;$(f+'-time').value=c.time;$(f+'-recipients').value=c.recipients.join(', ');$(f+'-cc').value=(c.cc||[]).join(', ');$(f+'-pdf').checked=c.formats.includes('pdf');$(f+'-xlsx').checked=c.formats.includes('xlsx');if(f!=='daily')$(f+'-day').value=c.sendDay;
 const button=document.querySelector('[data-test-frequency="'+f+'"]');button.disabled=!c.recipients.length;
}
async function loadSettings(){
 $('settings-admin').hidden=false;$('manage-settings').setAttribute('aria-expanded','true');$('settings-form').hidden=true;$('delivery-history').hidden=true;setStatus('settings-status','Loading delivery settings…');
 try{
  const {schedules}=await api('/schedules');savedSchedules=schedules;schedules.forEach(fillSchedule);$('settings-form').hidden=false;
  setStatus('settings-status','Edit any of the schedules below. Save changes before sending a test.');
  const {history}=await api('/history');$('delivery-history').hidden=false;
  $('history').replaceChildren(...(history.length?history.map(x=>cell('p',x.at+' · '+(x.frequency?titleCase(x.frequency)+' · ':'')+x.period+' · '+x.formats.join(', ')+' · To: '+x.recipientCount+' · CC: '+(x.ccCount||0)+' · '+x.status)):[cell('p','No delivery attempts yet.')]));
 }catch(e){
  setStatus('settings-status','Unable to manage delivery: '+e.message,true);
 }
}
function closeSettings(){
 $('settings').hidden=true;$('settings-toggle').setAttribute('aria-expanded','false');$('settings-admin').hidden=true;$('manage-settings').setAttribute('aria-expanded','false');
}
$('settings-toggle').addEventListener('click',()=>{if(!$('settings').hidden){closeSettings();return;}$('settings').hidden=false;$('settings-toggle').setAttribute('aria-expanded','true');refreshDeliverySummary();});
$('close-settings').addEventListener('click',closeSettings);
$('manage-settings').addEventListener('click',()=>{if(!$('settings-admin').hidden){$('settings-admin').hidden=true;$('manage-settings').setAttribute('aria-expanded','false');}else loadSettings();});
function readSchedule(f){return {enabled:$(f+'-enabled').checked,frequency:f,time:$(f+'-time').value,periodMode:$(f+'-period').value,recipients:$(f+'-recipients').value.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean),cc:$(f+'-cc').value.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean),formats:['pdf','xlsx'].filter(x=>$(f+'-'+x).checked),...(f==='daily'?{}:{sendDay:Number($(f+'-day').value)})};}
$('settings-form').addEventListener('submit',async e=>{
 e.preventDefault();const schedules=frequencies.map(readSchedule);
 for(const c of schedules){if(!c.formats.length){setStatus('settings-status','Select PDF, Excel, or both for the '+c.frequency+' schedule.',true);return;}if(c.enabled&&!c.recipients.length){setStatus('settings-status','Add at least one primary (To) recipient for the enabled '+c.frequency+' schedule.',true);return;}}
 const previouslyEnabled=new Set(savedSchedules.filter(x=>x.enabled).map(x=>x.frequency));
 const newlyEnabled=schedules.filter(x=>x.enabled&&!previouslyEnabled.has(x.frequency));
 if(newlyEnabled.length&&!confirm('Enable automated '+newlyEnabled.map(x=>x.frequency).join(', ')+' email delivery to the configured recipients?'))return;
 $('save-schedules').disabled=true;
 try{await api('/schedules',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({schedules})});await Promise.all([loadSettings(),refreshDeliverySummary()]);setStatus('settings-status','Schedules saved.');}catch(e){setStatus('settings-status','Unable to save: '+e.message,true);}finally{$('save-schedules').disabled=false;}
});
for(const button of document.querySelectorAll('[data-test-frequency]'))button.addEventListener('click',async()=>{
 const f=button.dataset.testFrequency;
 const saved=savedSchedules.find(x=>x.frequency===f);if(!saved?.recipients.length){setStatus('settings-status','Save recipients before sending a test.',true);return;}
 const mode=saved.periodMode||'current',range=deliveryPeriod(f,mode);
 if(!confirm('Send a real '+titleCase(f)+' test email?\nReporting period: '+periodText(range)+' (Central time)\nCoverage: '+deliveryPeriodLabel(f,mode)+'\nTo: '+saved.recipients.join(', ')+'\nCC: '+((saved.cc||[]).join(', ')||'None')+'\nAttachments: '+saved.formats.join(' and ')+'?'))return;
 button.disabled=true;
 try{const result=await api('/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({schedule:f})});await Promise.all([loadSettings(),refreshDeliverySummary()]);setStatus('settings-status',result.skipped?'A test was already attempted recently. Review delivery history before retrying.':'Email accepted by provider: '+titleCase(f)+' report for '+result.period+' ('+result.coverage+'). Check the recipient inbox.',!!result.skipped);}catch(e){setStatus('settings-status','Test not confirmed: '+e.message,true);button.disabled=false;}
});
const observer=new MutationObserver(()=>{if(document.body.classList.contains('security-approved')){observer.disconnect();run();}});observer.observe(document.body,{attributes:true,attributeFilter:['class']});if(document.body.classList.contains('security-approved')){observer.disconnect();run();}
