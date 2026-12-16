import {COLS,NOTES,display,attachment} from './ceg-reporting/exports.mjs?v=2';
import {central,addDays} from './ceg-reporting/metrics.mjs?v=2';
const $=id=>document.getElementById(id),base=window.VBPortalSession.workerOrigin+'/api/webex/ceg-report';let loaded=null,selection=null;
const today=central(Date.now()).date;$('from').value=$('to').value=addDays(today,-1);$('from').max=$('to').max=today;
function setStatus(id,text,error=false){const el=$(id);el.textContent=text;el.className=error?'error':'';}
async function api(path='',options={},admin=false){const headers=admin?window.VBPortalSession.authHeaders(options.headers):options.headers;const response=await fetch(base+path,{...options,headers,credentials:'omit',cache:'no-store'});const data=await response.json();if(!response.ok||data.success!==true)throw Error(data.error||'report-unavailable');return data;}
const params=()=>({from:$('from').value,to:$('to').value,group:$('group').value});
function cell(tag,value){const el=document.createElement(tag);el.textContent=value;return el;}
function render(r){const metrics=[['Inbound','inbound'],['Calls queued','queued'],['Total abandoned','totalAbandoned'],['Abandonment','abandonPct','pct'],['Under 15 seconds','short'],['Adjusted abandoned','adjusted'],['Called back and answered (official)','calledBack'],['Abandons after callbacks','remainingAbandoned'],['Adjusted after callbacks (15s+)','remainingAdjusted'],['Busiest hour(s)','busiestHours','peak'],['Highest abandonment hour(s)','highAbandonHours','peak'],['Average handle time','averageHandle','time'],['Additional IVR customer departures','ivrDepartures'],['Dashboard follow-up eligible','dashboardFollowups'],['Dashboard follow-ups completed','dashboardCompleted'],['Dashboard follow-ups pending','dashboardRemaining']];
 $('kpis').replaceChildren(...metrics.map(([label,key,type])=>{const x=document.createElement('div');x.className='kpi';x.append(cell('span',label),cell('strong',display(r.total[key],type)));return x;}));$('kpis').hidden=false;
 const head=document.createElement('thead'),hr=document.createElement('tr');hr.append(...COLS.map(c=>cell('th',c[0])));head.append(hr);const body=document.createElement('tbody');
 for(const row of [...r.rows,r.total]){const tr=document.createElement('tr');if(row===r.total)tr.className='total';tr.append(...COLS.map(c=>cell('td',display(row[c[1]],c[2]))));body.append(tr);}$('table').replaceChildren(head,body);$('detail').hidden=false;
 const max=Math.max(1,...r.total.volume);$('hours').replaceChildren(...r.total.volume.map((n,h)=>{const el=document.createElement('div');el.className='hour';const bar=cell('progress','');bar.max=max;bar.value=n;bar.title=n+' queued';el.append(cell('span',String(h).padStart(2,'0')+':00'),bar,cell('b',n+' / '+r.total.abandons[h]));return el;}));$('hours-panel').hidden=false;
 $('notes').replaceChildren(...NOTES.map(n=>cell('li',n)));$('quality').textContent='Reconciliation: '+r.total.active+' active; '+r.total.otherOutcome+' other outcomes; '+r.total.other+' other/unmapped handled; '+r.total.unknownElapsed+' missing elapsed; '+r.total.unknownQueue+' unknown queue; '+r.total.unknownWait+' missing wait; '+r.total.unknownHandle+' missing handle. Wait samples: '+r.total.waitSamples+'; handle samples: '+r.total.handleSamples+'.';$('definitions').hidden=false;
}
async function run(){const p=params();setStatus('status','Loading Webex and callback records…');$('pdf').disabled=$('xlsx').disabled=true;loaded=null;for(const id of ['kpis','detail','hours-panel','definitions'])$(id).hidden=true;
 try{const r=await api('?'+new URLSearchParams(p));selection=p;loaded=r;render(r);$('pdf').disabled=$('xlsx').disabled=false;setStatus('status','Report loaded · '+(r.partial?'Current day is partial · ':'')+(r.callbacksAvailable?'Callback updates included':'Callback storage unavailable; callback metrics are blank')+' · As of '+new Date(r.asOf).toLocaleString('en-US',{timeZone:'America/Chicago'}),!r.callbacksAvailable);}
 catch(e){setStatus('status','Unable to load report: '+e.message+'. No values were estimated.',true);}}
$('filters').addEventListener('submit',e=>{e.preventDefault();run();});
for(const f of ['pdf','xlsx'])$(f).addEventListener('click',()=>{if(!loaded)return;try{const file=attachment(loaded,f),url=URL.createObjectURL(new Blob([file.bytes],{type:file.mime})),a=document.createElement('a');a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{setStatus('status','Export failed; please retry.',true);}});
async function refreshDeliverySummary(){
 $('delivery-summary').hidden=true;setStatus('delivery-status','Loading email delivery settings…');
 try{
  const {delivery:d}=await api('/delivery-summary');
  $('delivery-enabled').textContent=d.enabled?'Enabled':'Disabled';
  $('delivery-enabled').className=d.enabled?'ok':'';
  $('delivery-frequency').textContent={daily:'Daily',weekly:'Weekly (Monday)',monthly:'Monthly (1st)'}[d.frequency]||d.frequency;
  $('delivery-time').textContent=d.time+' CT';
  $('delivery-formats').textContent=d.formats.map(f=>f==='xlsx'?'Excel (.xlsx)':'PDF').join(' + ');
  $('recipient-title').textContent=d.enabled?'Scheduled email recipients ('+d.recipients.length+')':'Configured email recipients ('+d.recipients.length+')';
  $('delivery-recipients').replaceChildren(...d.recipients.map(x=>cell('li',x)));
  $('recipient-empty').hidden=d.recipients.length>0;
  $('delivery-summary').hidden=false;
  setStatus('delivery-status',d.enabled?'Automatic email delivery is enabled.':'Automatic email delivery is disabled. No emails are currently scheduled.');
 }catch(e){setStatus('delivery-status','Unable to retrieve delivery settings: '+e.message,true);}
}
async function loadSettings(){
 $('settings-admin').hidden=false;$('manage-settings').setAttribute('aria-expanded','true');$('settings-form').hidden=true;$('delivery-history').hidden=true;setStatus('settings-status','Loading administrator settings…');
 try{
  const {settings:s}=await api('/settings',{},true);
  $('enabled').checked=s.enabled;$('frequency').value=s.frequency;$('time').value=s.time;$('recipients').value=s.recipients.join(', ');$('attach-pdf').checked=s.formats.includes('pdf');$('attach-xlsx').checked=s.formats.includes('xlsx');$('settings-form').hidden=false;$('send-test').disabled=!s.recipients.length;
  setStatus('settings-status','Settings loaded. Save changes before sending a test.');
  const {history}=await api('/history',{},true);$('delivery-history').hidden=false;
  $('history').replaceChildren(...(history.length?history.map(x=>cell('p',x.at+' · '+x.period+' · '+x.formats.join(', ')+' · '+x.status)):[cell('p','No delivery attempts yet.')]));
 }catch(e){
  setStatus('settings-status',e.message==='session-required'?'Sign in to the existing Security portal to change settings or send a test email. The schedule and recipients above stay visible.':'Unable to manage delivery: '+e.message,true);
  if(e.message==='session-required'){const a=cell('a','Open Security portal');a.href='security.html';$('settings-status').append(' ',a);}
 }
}
function closeSettings(){
 $('settings').hidden=true;$('settings-toggle').setAttribute('aria-expanded','false');$('settings-admin').hidden=true;$('manage-settings').setAttribute('aria-expanded','false');
}
$('settings-toggle').addEventListener('click',()=>{if(!$('settings').hidden){closeSettings();return;}$('settings').hidden=false;$('settings-toggle').setAttribute('aria-expanded','true');refreshDeliverySummary();});
$('close-settings').addEventListener('click',closeSettings);
$('manage-settings').addEventListener('click',()=>{if(!$('settings-admin').hidden){$('settings-admin').hidden=true;$('manage-settings').setAttribute('aria-expanded','false');}else loadSettings();});
$('settings-form').addEventListener('submit',async e=>{e.preventDefault();const s={enabled:$('enabled').checked,frequency:$('frequency').value,time:$('time').value,recipients:$('recipients').value.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean),formats:['pdf','xlsx'].filter(f=>$('attach-'+f).checked)};if(!s.formats.length){setStatus('settings-status','Select PDF, Excel, or both.',true);return;}try{await api('/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(s)},true);await Promise.all([loadSettings(),refreshDeliverySummary()]);setStatus('settings-status','Settings saved.');}catch(e){setStatus('settings-status','Unable to save: '+e.message,true);}});
$('send-test').addEventListener('click',async()=>{if(!selection||!loaded){setStatus('settings-status','Run a report before sending a test.',true);return;}if(!confirm('Send a real test email to the saved recipients, with the saved attachment formats?'))return;$('send-test').disabled=true;try{await api('/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(selection)},true);await Promise.all([loadSettings(),refreshDeliverySummary()]);setStatus('settings-status','Email accepted by provider. Check the recipient inbox.');}catch(e){setStatus('settings-status','Test not confirmed: '+e.message,true);$('send-test').disabled=false;}});
const observer=new MutationObserver(()=>{if(document.body.classList.contains('security-approved')){observer.disconnect();run();}});observer.observe(document.body,{attributes:true,attributeFilter:['class']});if(document.body.classList.contains('security-approved')){observer.disconnect();run();}
