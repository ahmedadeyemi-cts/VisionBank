/* VisionBank integrated Chat views. Read-only, independently refreshed.
 * Load AFTER webex.js. Does not alter Voice reports or the Cisco chat widget.
 */
(() => {
  'use strict';
  const embedded=window.VBFramePolicy?.isAllowedEmbed()===true;
  const BUILD='2026.09.24-chat-integrated-2';
  const ownScript=document.currentScript;
  const origin=ownScript?.dataset.chatApi||'https://visionbank-security.ahmedadeyemi.workers.dev';
  if(!/^https:\/\/(?:[a-f0-9]{8}-)?visionbank-security\.ahmedadeyemi\.workers\.dev$/.test(origin)) return;
  const endpoint=origin+'/api/webex/chat-reports';
  const $=id=>document.getElementById(id);
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const approved=()=>window.VB_SECURITY?.allowed===true;
  const time=v=>Number.isFinite(v)&&v>0?new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZoneName:'short'}).format(new Date(v)):'Unavailable';
  const duration=v=>Number.isFinite(v)&&v>=0?[Math.floor(v/3600000),Math.floor(v/60000)%60,Math.floor(v/1000)%60].map(n=>String(n).padStart(2,'0')).join(':'):'Unavailable';
  const value=m=>m?.status==='ready'&&Number.isFinite(m.value)?m.value:'Unavailable';
  const fresh=(stamp,age)=>Number.isFinite(stamp)&&Date.now()-stamp>=-5000&&Date.now()-stamp<age;
  let live=null,daily=null,base=null,started=false,lastLiveAttempt=0,lastDailyAttempt=0,inLive=null,inDaily=null;
  // Preserve the displayed snapshot during a bounded foreground refresh, never as live data.
  let resumeUntil=0,hadVisibleSnapshot=false;
  function holdResumeSnapshot() {
    if(!approved())return false;
    if(document.hidden)return true;
    const hold=hadVisibleSnapshot&&Date.now()<resumeUntil&&base?.success===true&&
      fresh(base.generatedAtEpoch,300000)&&!fresh(base.generatedAtEpoch,45000);
    for(const id of ['queue-body','chat-agents-body'])$(id)?.setAttribute('aria-busy',String(hold));
    if(hold){
      const message=`Updating reports — showing the previous snapshot from ${time(base.generatedAtEpoch)}. These values are not live.`;
      if(typeof showWebexReportingStatus==='function')showWebexReportingStatus(message);
      if($('vb-queue-note'))$('vb-queue-note').textContent=message;
      if($('chat-agents-meta'))$('chat-agents-meta').textContent=message;
      if($('chat-agents-export'))$('chat-agents-export').disabled=true;
      $('queue-panel')?.classList.remove('queue-alert-active');
      for(const row of $('queue-body')?.querySelectorAll('.queue-hot,.queue-critical')||[])row.classList.remove('queue-hot','queue-critical');
    }
    return hold;
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){resumeUntil=0;return;}
    resumeUntil=Date.now()+30000;
    // Do not reset server backoff windows; tick starts every eligible request immediately.
    tick();
  },true);
  const tables=new Map();
  const customerNames=new Map();let namesInFlight=null,nextNameAttempt=0,namesController=null;
  const nameFor=r=>{
    const entry=customerNames.get(r.contactId);
    if(!entry)return 'Loading…';
    if(entry.status==='reported'&&entry.name)return entry.name;
    if(entry.status==='not-reported')return 'Not reported';
    if(entry.status==='error')return 'Temporarily unavailable';
    return 'Loading…';
  };
  const retryAfterMs=value=>{
    const seconds=Number(value);
    if(Number.isFinite(seconds)&&seconds>=0)return Math.max(1000,seconds*1000);
    const at=Date.parse(value||'');
    return Number.isFinite(at)?Math.max(1000,at-Date.now()):5000;
  };
  async function requestCustomerNames() {
    if(embedded||!approved()||document.hidden||namesInFlight||Date.now()<nextNameAttempt)return;
    const now=Date.now(),records=[...(daily?.rows||[]),...(daily?.completedRows||[]),...(live?.liveRows||[])];
    const ids=[...new Set(records.map(r=>r.contactId).filter(id=>typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id)))].filter(id=>{
      const entry=customerNames.get(id);
      return !entry||entry.expires<=now;
    }).sort().slice(0,50);
    if(!ids.length)return;
    for(const id of ids)if(!customerNames.has(id))customerNames.set(id,{name:null,status:'loading',expires:now+10000});
    render();
    const controller=new AbortController();namesController=controller;
    const timer=setTimeout(()=>controller.abort(),6500);
    namesInFlight=(async()=>{
      let retryMs=5000;
      try {
        const res=await fetch(origin+'/api/webex/chat-customer-names?ids='+encodeURIComponent(ids.join(',')),{
          method:'GET',mode:'cors',credentials:'omit',cache:'no-store',signal:controller.signal,headers:{Accept:'application/json'}});
        retryMs=retryAfterMs(res.headers.get('Retry-After'));
        if(!res.ok)throw new Error('optional-name-lookup');
        const data=await res.json();if(!approved())return;
        if(data.success!==true||data.schemaVersion!==1||!Array.isArray(data.rows)||data.rows.length!==ids.length)throw new Error('invalid-names');
        const seen=new Set();
        for(const row of data.rows){if(!ids.includes(row.contactId)||seen.has(row.contactId)||!(row.customerName===null||typeof row.customerName==='string'&&row.customerName.length<=160)||!['reported','not-reported'].includes(row.nameStatus))throw new Error('invalid-name-row');seen.add(row.contactId);}
        for(const row of data.rows)customerNames.set(row.contactId,{name:row.customerName,status:row.nameStatus,expires:Date.now()+300000});
        while(customerNames.size>10000)customerNames.delete(customerNames.keys().next().value);
        nextNameAttempt=Date.now()+5000;
      } catch {
        const until=Date.now()+Math.min(30000,Math.max(3000,retryMs));
        for(const id of ids){
          const entry=customerNames.get(id);
          if(!entry||entry.status==='loading')customerNames.set(id,{name:null,status:'error',expires:until});
        }
        nextNameAttempt=until;
      }
      finally {clearTimeout(timer);namesController=null;namesInFlight=null;render();}
    })();
    await namesInFlight;
  }

  function appendPanel(id,title,anchor,inside=false) {
    if($(id))return $(id);
    if(!anchor)return null;
    const el=document.createElement('section');el.id=id;el.className='vb-ops'+(inside?' vb-ops-inner':' panel');
    const h=document.createElement('h2');h.textContent=title;el.append(h);
    if(inside)anchor.append(el);else anchor.insertAdjacentElement('afterend',el);
    return el;
  }
  function table(panel,id,columns,choices=[],groups=null) {
    if(!panel)return;
    const container=document.createElement('div');container.className='vb-ops-table-block';
    container.innerHTML=`<p class="vb-ops-meta" id="${id}-meta" role="status">Waiting for reporting data.</p>
      <div class="vb-ops-tools"><label>Search <input type="search" id="${id}-search" aria-label="Search ${esc(panel.querySelector('h2').textContent)}" autocomplete="off"></label>
      ${choices.length?`<label>View <select id="${id}-filter">${choices.map(c=>`<option value="${esc(c[0])}">${esc(c[1])}</option>`).join('')}</select></label>`:''}
      <button type="button" id="${id}-export" disabled>Export CSV</button></div>
      <div class="vb-ops-scroll"><table${groups?' class="wxcc-comparison"':''}>${groups?'<colgroup><col style="width:16%"><col style="width:11%"><col style="width:8%"><col style="width:14%"><col style="width:8%"></colgroup><colgroup><col span="4" style="width:10.75%"></colgroup>':''}<thead>${groups?'<tr class="wxcc-metric-groups">'+groups.map(g=>`<th scope="colgroup" colspan="${g[1]}">${esc(g[0])}</th>`).join('')+'</tr>':''}<tr>${columns.map((c,i)=>`<th scope="col"${c[0]==='Customer Name'?' title="Name reported for this chat contact; self-entered, not a verified banking identity. Missing names do not block reporting."':''}><button type="button" data-col="${i}" aria-label="Sort by ${esc(c[0])}">${esc(groups?c[0].replace(/^(Calls|Chats): /,''):c[0])}</button></th>`).join('')}</tr></thead><tbody id="${id}-body"></tbody></table></div>
      <div class="vb-ops-tools vb-ops-paging"><button type="button" id="${id}-prev">Previous</button><span id="${id}-page">Unavailable</span><button type="button" id="${id}-next">Next</button></div>`;
    panel.append(container);
    const state={id,columns,rows:[],ready:false,page:1,sort:0,desc:false,filter:'all',filtered:[]};tables.set(id,state);
    $(id+'-search').addEventListener('input',()=>{state.page=1;renderTable(state);});
    $(id+'-filter')?.addEventListener('change',()=>{state.filter=$(id+'-filter').value;state.page=1;render();});
    $(id+'-prev').addEventListener('click',()=>{state.page=Math.max(1,state.page-1);renderTable(state);});
    $(id+'-next').addEventListener('click',()=>{state.page++;renderTable(state);});
    container.querySelectorAll('th button').forEach(b=>b.addEventListener('click',()=>{const i=Number(b.dataset.col);state.desc=state.sort===i?!state.desc:false;state.sort=i;renderTable(state);}));
    $(id+'-export').addEventListener('click',()=>{
      if(!approved()||!state.ready)return;
      const cell=v=>{let s=String(v??'');if(/^[\s]*[=+@-]|^[\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
      const lines=[columns.map(c=>cell(c[0])).join(','),...state.filtered.map(r=>columns.map(c=>cell(c[1](r))).join(','))];
      const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
      const a=document.createElement('a');a.href=url;a.download=`VisionBank_${id}_${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    renderTable(state);
  }
  function renderTable(s) {
    const ready=s.ready&&approved(), term=$(s.id+'-search')?.value.trim().toLowerCase()||'';
    const rows=ready?s.rows.filter(r=>s.columns.some(c=>String(c[1](r)??'').toLowerCase().includes(term))):[];
    const getter=s.columns[s.sort][2]||s.columns[s.sort][1];
    rows.sort((a,b)=>{let x=getter(a),y=getter(b);const v=typeof x==='number'&&typeof y==='number'?x-y:String(x??'').localeCompare(String(y??''),undefined,{numeric:true});return s.desc?-v:v;});
    s.filtered=rows;const pages=Math.max(1,Math.ceil(rows.length/25));s.page=Math.max(1,Math.min(s.page,pages));
    $(s.id+'-body').innerHTML=rows.length?rows.slice((s.page-1)*25,s.page*25).map(r=>`<tr${s.id==='chat-agents'?` data-vb-agent-id="${esc(r.agentId)}"`:''}>`+s.columns.map(c=>{if(c[4]==='state-channels')return `<td class="wxcc-agent-status"><div class="wxcc-state-label" data-vb-overall-state="true">${esc(c[1](r))}</div><div data-vb-channel-cell="true"></div></td>`;const tone=typeof c[3]==='function'?c[3](r):null;const attr=['available','engaged','wrapup','idle','unknown'].includes(tone)?` class="vb-agent-state" data-state="${tone}"`:'';const marker=c[0]==='Agent state'?' data-vb-overall-state="true"':c[4]==='metric'?' data-vb-metric="true"':c[4]==='channel'?' data-vb-channel-cell="true"':c[4]==='missed'?` data-vb-chat-missed="${Number(r.performanceMissed)>0?'true':'false'}"`:c[4]==='offered'?' data-vb-chat-offered="true"':'';return `<td${attr}${marker}>${esc(c[1](r)??'Unavailable')}</td>`;}).join('')+'</tr>').join(''):`<tr><td colspan="${s.columns.length}" class="vb-ops-empty">${ready?'No matching records in the stated reporting scope.':'Unavailable — no zero totals have been substituted.'}</td></tr>`;
    if(s.id==='chat-agents' && window.VB_CHANNEL_ACTIVITY){
      const byId=new Map(rows.map(r=>[String(r.agentId),r]));
      for(const tr of $(s.id+'-body').querySelectorAll('tr[data-vb-agent-id]'))window.VB_CHANNEL_ACTIVITY.render(tr.querySelector('[data-vb-channel-cell]'),byId.get(tr.dataset.vbAgentId)?.channelActivity);
      if($(s.id+'-body').closest('.wxcc-comparison'))for(const item of $(s.id+'-body').querySelectorAll('.vb-channel')){item.tabIndex=0;item.setAttribute('role','img');const slots=item.querySelector('.vb-channel-slots');if(slots)slots.textContent=slots.textContent.replace(/\s/g,'');}
    }
    $(s.id+'-page').textContent=ready?`${rows.length} records · Page ${s.page} of ${pages}`:'Unavailable';
    $(s.id+'-prev').disabled=!ready||s.page<=1;$(s.id+'-next').disabled=!ready||s.page>=pages;
    $(s.id+'-export').disabled=!ready||!rows.length;
    $(s.id+'-body').closest('table').querySelectorAll('thead tr:last-child th').forEach((th,i)=>th.setAttribute('aria-sort',i===s.sort?(s.desc?'descending':'ascending'):'none'));
  }
  function fill(id,rows,ready,meta) {
    const t=tables.get(id);if(!t)return;t.rows=rows;t.ready=ready;$(id+'-meta').textContent=meta;renderTable(t);
  }
  // Presentation only: missing reporting fields never assert an agent is unavailable.
  function buildChatAgentPresentation(dashboard, liveReport, dailyReport, now = Date.now()) {
    const recent = (stamp, limit) => Number.isFinite(stamp) && now - stamp >= -5000 && now - stamp < limit;
    const text = v => typeof v === 'string' ? v.trim() : '';
    const sessionFresh = dashboard?.success === true && Array.isArray(dashboard.agents) && recent(dashboard.generatedAtEpoch, 45000);
    const liveFresh = liveReport?.liveStatus === 'ready' && Array.isArray(liveReport.liveRows) && recent(liveReport.liveObservedAt, 45000);
    const dailyFresh = dailyReport?.dailyStatus === 'ready' && Array.isArray(dailyReport.rows) && recent(dailyReport.dailyObservedAt, 150000);
    const activeRows = liveFresh ? liveReport.liveRows.filter(r => ['Active', 'Wrap-up'].includes(r.status)) : [];
    const ownershipKnown = liveFresh && activeRows.every(r => text(r.agentId)) &&
      ['active', 'wrapup'].every(k => liveReport.summary?.[k]?.status === 'ready' && Number.isInteger(liveReport.summary[k].value) && liveReport.summary[k].value >= 0) &&
      liveReport.summary.active.value === activeRows.filter(r => r.status === 'Active').length &&
      liveReport.summary.wrapup.value === activeRows.filter(r => r.status === 'Wrap-up').length;
    const agents = new Map();
    const get = (id, name) => {
      id = text(id); if (!id) return null;
      if (!agents.has(id)) agents.set(id, {agentId:id, name:text(name)||id, sessionReported:false,
        staleSession:false, liveRecord:false, history:false, rawRouting:'', activeCount:0, wrapupCount:0,
        lastHandlerContactsToday:dailyFresh?0:null, lastHandlerCompletedStartedToday:dailyFresh?0:null});
      return agents.get(id);
    };
    for (const a of Array.isArray(dashboard?.agents) ? dashboard.agents : []) {
      const row = get(a.agentId, a.name); if (!row) continue;
      row.sessionReported = sessionFresh; row.staleSession = !sessionFresh;
      row.rawRouting = sessionFresh ? text(a.chatChannel?.routingState) : '';
      row.overall = sessionFresh && recent(a.agentStatus?.observedAt,45000) ? text(a.agentStatus.state) : '';
      row.overallTone = sessionFresh && ['available','engaged','wrapup','idle','unknown'].includes(a.agentStatus?.tone) ? a.agentStatus.tone : 'unknown';
      row.slotLimit = sessionFresh && a.chatCapacity?.status==='ready' && a.chatCapacity.source==='webex-multimedia-profile' && recent(a.chatCapacity.observedAt,120000) && Number.isSafeInteger(a.chatCapacity.limit) && a.chatCapacity.limit>=0 ? a.chatCapacity.limit : null;
      row.reportedSlots = sessionFresh && Number.isInteger(a.chatChannel?.reportedSlotCount) ? a.chatChannel.reportedSlotCount : null;
      row.slotActive = sessionFresh && Number.isInteger(a.chatChannel?.activeSlots) ? a.chatChannel.activeSlots : null;
      row.slotWrapup = sessionFresh && Number.isInteger(a.chatChannel?.wrapupSlots) ? a.chatChannel.wrapupSlots : null;
      row.offeredSession = sessionFresh && Number.isSafeInteger(a.chatChannel?.offeredCount) && a.chatChannel.offeredCount>=0 ? a.chatChannel.offeredCount : null;
      row.missedSession = sessionFresh && Number.isSafeInteger(a.chatChannel?.missedCount) && a.chatChannel.missedCount>=0 ? a.chatChannel.missedCount : null;
      row.ronaSession = sessionFresh && Number.isSafeInteger(a.chatChannel?.ronaCount) && a.chatChannel.ronaCount>=0 ? a.chatChannel.ronaCount : null;
      row.slotNewer = sessionFresh && recent(a.chatChannel?.observedAt,45000) && a.chatChannel.observedAt >= (liveReport?.liveObservedAt || 0);
      row.slotCountsKnown = row.slotNewer && a.chatChannel?.source==='agentSession.channelInfo' && !text(a.chatChannel.reason) && [row.slotActive,row.slotWrapup].every(n=>Number.isSafeInteger(n)&&n>=0) && Number.isSafeInteger(row.reportedSlots)&&row.reportedSlots>0&&row.slotActive+row.slotWrapup<=row.reportedSlots;
    }
    if (dailyFresh) for (const r of dailyReport.rows) {
      if (r.handled !== true) continue;
      const row = get(r.agentId, r.agent); if (!row) continue;
      row.history = true; row.lastHandlerContactsToday++;
      if (r.isActive === false) row.lastHandlerCompletedStartedToday++;
    }
    for (const r of activeRows) {
      const row = get(r.agentId, r.agent); if (!row) continue;
      row.liveRecord = true;
      if (ownershipKnown) { if (r.status === 'Active') row.activeCount++; else row.wrapupCount++; }
    }
    const reportedNames = {available:'Available', idle:'Idle', engaged:'Engaged', busy:'Busy',
      unavailable:'Unavailable', wrapup:'Wrap-up', 'wrap-up':'Wrap-up', 'engagedother':'Engaged other'};
    const rows = [...agents.values()].map(row => {
      const current = row.sessionReported || row.liveRecord;
      const active = row.slotCountsKnown && current ? row.slotActive : ownershipKnown && current ? row.activeCount : null;
      const wrapup = row.slotCountsKnown && current ? row.slotWrapup : ownershipKnown && current ? row.wrapupCount : null;
      const raw = row.rawRouting, key = raw.toLowerCase();
      const routingState = raw ? (reportedNames[key] || raw) : (row.staleSession && !row.liveRecord ? 'Stale data' : 'Not reported');
      const routingTone = !raw ? 'unknown' : key === 'available' ? 'available' :
        ['engaged','busy','engagedother'].includes(key) ? 'engaged' : ['wrapup','wrap-up'].includes(key) ? 'wrapup' : 'idle';
      const activity = active > 0 ? 'Engaged — Chat' : wrapup > 0 ? 'Wrap-up — Chat' :
        ownershipKnown && current ? 'No active chat reported' : row.history && !current ? 'History only' : 'Not reported';
      const missedDisplay=row.missedSession===null?'Not reported':
        row.ronaSession>0?`${row.missedSession} (RONA ${row.ronaSession})`:String(row.missedSession);
      return {...row, active, wrapup, routingState, routingTone, activity, missedDisplay,
        activityTone:active>0?'engaged':wrapup>0?'wrapup':'unknown',
        dataSource:row.sessionReported?'Live session':row.liveRecord?'Live Chat record':row.history?'History only':'Stale session data'};
    });
    return {rows, sessionFresh, liveFresh, dailyFresh};
  }
  function renderAgentActivity(presentation) {
    const body = $('agent-body'), table = body?.closest('table'); if (!table) return;
    const header = table.querySelector('thead tr'); if (!header) return;
    const availability = header.children[3];
    if (availability) {
      availability.textContent = 'Agent state';
      availability.title = 'Overall agent activity from reported Voice and Chat slots, shared by both agent views. Specific Chat workload is separate.';
    }
    if (!header.querySelector('[data-vb-chat-activity]') && availability) {
      const th = document.createElement('th'); th.dataset.vbChatActivity = 'true';
      th.textContent = 'Channel activity'; th.scope = 'col'; th.className='vb-channel-heading'; th.title='Phone and Chat activity, independent of the shared Agent State.'; availability.insertAdjacentElement('afterend', th);
    }
    table.classList.add('vb-agent-table');
    if (!table.parentElement.classList.contains('vb-agent-scroll')) {
      const wrap = document.createElement('div'); wrap.className = 'vb-agent-scroll';
      table.before(wrap); wrap.append(table);
    }
    const byId = new Map(presentation.rows.map(a => [a.agentId, a]));
    for (const tr of body.querySelectorAll('tr')) {
      const routing = tr.querySelector('.availability-cell');
      if (!routing) { const cell = tr.querySelector('td[colspan]'); if (cell) cell.colSpan = header.children.length; continue; }
      let cell = tr.querySelector('[data-vb-chat-activity]');
      if (!cell) { cell = document.createElement('td'); cell.dataset.vbChatActivity = 'true'; cell.className = 'vb-agent-activity'; routing.after(cell); }
      const a = byId.get(tr.dataset.vbAgentId);
      const provider = base?.agents?.find(x=>String(x.agentId)===tr.dataset.vbAgentId);
      const raw = fresh(base?.generatedAtEpoch,45000) ? String(provider?.status||'').trim() : '';
      const key = raw.toLowerCase();
      const busy = ['connected','engaged','hold','held','on-hold','consulting','conferencing'].includes(key);
      const wrapup = ['wrapup','wrap-up'].includes(key);
      routing.textContent = busy ? 'Engaged' : wrapup ? 'Wrap-up' : key==='available' ? 'Available' : raw||'Not reported';
      routing.dataset.vbState = busy?'engaged':wrapup?'wrapup':key==='available'?'available':raw?'idle':'unknown';
      routing.title = raw ? 'Reported Voice state: '+raw : 'Current Voice state was not reported.';
      if(a?.overall){routing.textContent=a.overall;routing.dataset.vbState=a.overallTone;}
      if(window.VB_CHANNEL_ACTIVITY)window.VB_CHANNEL_ACTIVITY.render(cell,a?.channelActivity);
      else cell.textContent='Phone: Not reported; Chat: Not reported';
    }
  }
  function enrichAgentPresentation(presentation) {
    const access=approved(), current=access?base:null, chat=access?live:null;
    const agents=new Map((current?.agents||[]).map(a=>[String(a.agentId),a]));
    for(const row of presentation.rows){
      const agent=agents.get(String(row.agentId));
      if(window.VB_AGENT_INDICATORS && access && row.sessionReported){
        const indicator=window.VB_AGENT_INDICATORS.stateFor(agent,row,current,chat);
        row.overall=indicator.label;row.overallTone=indicator.category;
      }
      row.channelActivity=window.VB_CHANNEL_ACTIVITY?.model(agent,current,chat,row.agentId);
    }
  }
  function bootstrap() {
    if(started)return;started=true;
    const agentPanel=$('agent-body')?.closest('.panel'), globalPanel=$('global-error')?.closest('.panel');
    if(globalPanel?.querySelector('h2'))globalPanel.querySelector('h2').textContent='Voice Statistics';
    const agent=appendPanel('vbChatAgents','Calls and Chats',agentPanel,true);
    if(agentPanel){
      agentPanel.classList.add('vb-combined-agent-panel');
      const old=$('agent-body')?.closest('table');if(old)old.classList.add('vb-legacy-agent-table');
      agentPanel.querySelector('h2').textContent='Agent Performance — Calls & Chats';
      agent.querySelector('h2').hidden=true;
    }
    const wxcc = document.body.classList.contains('wxcc-layout');
    const total=(r,k)=>r.voice?.retainedAt ? r.voice[k]+' (as of '+new Date(r.voice.retainedAt).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit'})+' CT)' : r.voice?.[k]??'Not reported';
    const combinedColumns=[
      ['Agent',r=>[r.name||r.agentId,r.voice?.team,r.voice?.number].filter(Boolean).join('\n')],
      ['Agent state',r=>r.overall||'Not reported',null,r=>r.overallTone||'unknown'],
      ['Channel activity',r=>window.VB_CHANNEL_ACTIVITY?.summary(r.channelActivity)||'Phone: Not reported; Chat: Not reported',null,null,'channel'],
      ['Time in state',r=>r.currentVoice?r.voice?.duration||'Not reported':'Not reported'],
      ['Calls',r=>`Inbound: ${total(r,'inbound')}\nMissed: ${total(r,'missed')}\nOutbound: ${total(r,'outbound')}\nTransferred: ${total(r,'transferred')}\nAvg handle: ${r.voice?.avgHandle??'Not reported'}`,r=>r.voice?.inbound??-1],
      ['Chats',r=>`Offered: ${r.performanceOffered??'Not reported'}\nMissed / RONA: ${r.performanceMissedDisplay??'Not reported'}\nHandled today: ${r.lastHandlerContactsToday??'Not reported'}\nCompleted today*: ${r.lastHandlerCompletedStartedToday??'Not reported'}\nWrap-up now: ${r.wrapup??'Not reported'}`,r=>r.performanceOffered??-1,null,'missed'],
      ['Start time (Central)',r=>r.currentVoice?(document.querySelector('input[name="startDateMode"]:checked')?.value==='reporting'&&r.voice?.sessionRolledOver?r.voice.reportingStartCentral:r.voice?.sessionStartCentral)||'Not reported':'—']
    ];
    const comparisonColumns=[
      ['Agent',r=>r.name||r.agentId],
      ['Team',r=>r.voice?.team||'Not reported'],
      ['Number',r=>r.voice?.number||'Not reported'],
      ['Agent state',r=>r.overall||'Not reported',null,null,'state-channels'],
      ['Duration',r=>r.currentVoice?r.voice?.duration||'Not reported':'Not reported'],
      ['Calls: Inbound',r=>total(r,'inbound'),r=>r.voice?.inbound??-1,null,'metric'],
      ['Calls: Missed',r=>total(r,'missed'),r=>r.voice?.missed??-1,null,'metric'],
      ['Calls: Transferred',r=>total(r,'transferred'),r=>r.voice?.transferred??-1,null,'metric'],
      ['Calls: Outbound',r=>total(r,'outbound'),r=>r.voice?.outbound??-1,null,'metric'],
    ];
    const separateColumns=[
      ['Agent',r=>r.name||r.agentId],
      ['Agent state',r=>r.overall||'Not reported',null,r=>r.overallTone||'unknown'],
      ['Channel activity',r=>window.VB_CHANNEL_ACTIVITY?.summary(r.channelActivity)||'Phone: Not reported; Chat: Not reported',null,null,'channel'],
      ['Active chats / configured limit',r=>r.slotLimit ? `${r.active??'—'} / ${r.slotLimit}` : r.active??'—'],['Wrap-up',r=>r.wrapup??'—'],
      ['Offered (selected period)',r=>r.performanceOffered??'Not reported',r=>r.performanceOffered??-1,null,'offered'],
      [wxcc?'Missed (selected period)':'Missed / RONA (selected period)',r=>r.performanceMissedDisplay??'Not reported',r=>r.performanceMissed??-1,null,'missed'],
      ['Handled today (last agent)',r=>r.lastHandlerContactsToday??'Not reported'],
      ['Completed (started today)',r=>r.lastHandlerCompletedStartedToday??'Not reported'],['Data source',r=>r.dataSource],['Chat slot state (reported)',r=>r.routingState]
    ];
    let performanceView='combined';
    try{if(localStorage.getItem('vb-agent-performance-view')==='separate')performanceView='separate';}catch{}
    const viewLabel=document.createElement('label');viewLabel.className='vb-performance-period';
    viewLabel.innerHTML='<span>Performance view:</span><select id="agent-performance-view" aria-describedby="agent-performance-view-note"><option value="combined">Calls & Chats together</option><option value="separate">Separate Calls and Chats</option></select>';
    agentPanel?.querySelector('.vb-performance-controls')?.prepend(viewLabel);
    const viewNote=document.createElement('p');viewNote.id='agent-performance-view-note';viewNote.className='vb-ops-meta';
    viewNote.textContent='Choose one combined table or separate call and chat tables. Your choice is saved in this browser. The performance period and logged-out filter apply to both.';
    agentPanel?.querySelector('.vb-performance-controls')?.insertAdjacentElement('afterend',viewNote);
    function applyPerformanceView(){
      const separate=performanceView==='separate';
      const search=$('chat-agents-search')?.value||'';
      agentPanel?.classList.toggle('vb-combined-agent-panel',!separate);
      agentPanel?.classList.toggle('vb-separated-agent-panel',separate);
      agentPanel.querySelector('h2').textContent=separate?'Agent Performance — Calls':'Agent Performance — Calls & Chats';
      agent.querySelector('h2').textContent=separate?'Chat Agent Performance':'Calls and Chats';
      agent.querySelector('h2').hidden=!separate;
      $('chat-agents-meta')?.remove();
      $('chat-agents-search')?.closest('.vb-ops-tools')?.remove();
      agent.querySelector('.vb-ops-table-block')?.remove();
      table(agent,'chat-agents',separate?separateColumns:wxcc?comparisonColumns:combinedColumns,[],wxcc&&!separate?[['Agent status',5],['Calls',4]]:null);
      const note=agent.querySelector('.vb-chat-session-note');
      if(note)agent.insertBefore(agent.querySelector('.vb-ops-table-block'),note);
      const options=$('agent-performance-options');
      if(options){options.append($('chat-agents-meta'),$('chat-agents-search').closest('.vb-ops-tools'));}
      $('chat-agents-search').value=search;
      $('agent-performance-view').value=performanceView;
    }
    $('agent-performance-view').addEventListener('change',event=>{
      performanceView=event.target.value==='separate'?'separate':'combined';
      try{localStorage.setItem('vb-agent-performance-view',performanceView);}catch{}
      applyPerformanceView();render();
    });
    applyPerformanceView();
    agent?.insertAdjacentHTML('beforeend','<p class="vb-ops-meta vb-chat-session-note">The performance period applies to call totals and chat offered/missed totals. Chat handled and completed always cover today and count toward the last agent. *Completed includes chats started today. RONA means an offered chat was not accepted. Live activity and time in state remain current.</p>');
    window.VB_CHANNEL_ACTIVITY?.legend(agent);
    const options=$('agent-performance-options');
    for(const node of agent.querySelectorAll('.vb-chat-session-note,.vb-channel-legend'))options?.append(node);
    if(!embedded){
    if(!wxcc){
      const stats=appendPanel('vbChatStats','Chat Statistics',globalPanel,true);
      if(stats)stats.insertAdjacentHTML('beforeend',`<p class="vb-ops-meta" id="chat-freshness" role="status"></p><div class="vb-ops-cards" id="chat-cards"></div><p class="vb-ops-meta" id="chat-mean-note"></p>`);
      const fields=[['Customer Name',nameFor],['Contact ID',r=>r.contactId],['Queue',r=>r.queue||'Unavailable'],['Agent (reported)',r=>r.agent||'Unavailable'],
        ['Started (CST/CDT)',r=>time(r.startedAt),r=>r.startedAt||0],['First accepted (CST/CDT)',r=>time(r.connectedAt),r=>r.connectedAt||0],
        ['Ended (CST/CDT)',r=>time(r.endedAt),r=>r.endedAt||0],['Recorded queue duration',r=>duration(r.queueWaitMs),r=>r.queueWaitMs??-1],['Status',r=>r.status]];
      table(appendPanel('vbHandledChats',"Today's Handled Chats",$('answeredCallsPanel')),'chat-handled',fields,[['all','Handled contacts started today'],['active','Active now (30-day snapshot)'],['completed','Completed today (including earlier starts)']]);
      table(appendPanel('vbAbandonedChats',"Today's Abandoned Chats",$('abandonedCallsPanel')),'chat-abandoned',fields.concat([['Reported reason',r=>r.abandonmentType||'Not supplied']]));
    }
    const callbackPanel=appendPanel('vbCallbacks','Webex Callback Call History', $('vbAbandonedChats')||$('abandonedCallsPanel'));
    if(callbackPanel)callbackPanel.insertAdjacentHTML('beforeend','<p class="vb-ops-warning">Provider-reported callback interactions, including callbacks created outside this dashboard. Use Callback Workspace for dashboard-scheduled requests. Call history is not pending schedule inventory.</p>');
    table(callbackPanel,'callback-history',[
      ['Callback contact / attempt ID',r=>r.contactId],['Origin',r=>r.origin||'Unavailable'],['Type',r=>r.type||'Unavailable'],
      ['Requested',r=>time(r.requestedAt),r=>r.requestedAt||0],['Connected',r=>time(r.connectedAt),r=>r.connectedAt||0],
      ['Queue',r=>r.queue||'Unavailable'],['Agent',r=>r.agent||'Unavailable'],['Reported outcome',r=>r.status||'Not reported'],
      ['Reported retries',r=>r.reportedRetryCount??'Unavailable'],['Source interaction link',()=> 'Not available in history response']
    ]);
    }
    render();tick();setInterval(tick,1000);
  }
  function renderQueues() {
    if(holdResumeSnapshot())return;
    const body=$('queue-body');if(!body||!Array.isArray(base?.queues))return;
    const table=body.closest('table');if(!table)return;
    const current=approved()&&fresh(base.generatedAtEpoch,45000);
    table.classList.add('vb-ops-queue');
    table.querySelector('thead tr').innerHTML=['Queue','Channel','Waiting','Offered','Active','Wrap-up','Agents reported','Max wait','Avg wait'].map(x=>`<th>${esc(x)}</th>`).join('');
    body.innerHTML=base.queues.map(q=>{
      const known=current&&q.operationsRevision===3&&q.countStatus==='ready';
      const n=k=>known&&Number.isInteger(q[k])&&q[k]>=0?q[k]:'Not reported';
      const label=String(q.channelType).toLowerCase()==='chat'?'Chat':'Voice';
      const waiting=known&&Number.isInteger(q.waiting)&&q.waiting>=0?q.waiting:null;
      const waitingClass=waiting===null?'queue-calls-unknown':waiting===0?'queue-calls-green':waiting===1?'queue-calls-yellow':'queue-calls-red';
      const rowClass=waiting!==null&&waiting>0?'queue-hot':'';
      const criticalClass=waiting!==null&&waiting>=2?' queue-critical':'';
      const waitingLabel=waiting===null?'Waiting contacts not reported':`${waiting} contact${waiting===1?'':'s'} waiting`;
      return `<tr class="${rowClass}${criticalClass}"><td>${esc(q.name)}</td><td>${label}</td><td class="numeric vb-queue-waiting"><span class="queue-calls-badge ${waitingClass}" aria-label="${esc(waitingLabel)}" title="${esc(waitingLabel)}">${esc(waiting===null?'Not reported':waiting)}</span></td><td>${esc(n('offered'))}</td><td>${esc(n('active'))}</td><td>${esc(n('wrapup'))}</td><td>${esc(current&&Number.isSafeInteger(q.agents)&&q.agents>=0?q.agents:'Not reported')}</td><td>${esc(known?q.maxWait:'Not reported')}</td><td>${esc(known?q.avgWait:'Not reported')}</td></tr>`;
    }).join('');
    let note=$('vb-queue-note');if(!note){note=document.createElement('p');note.id='vb-queue-note';note.className='vb-ops-meta';table.insertAdjacentElement('afterend',note);}
    note.textContent=current?`Voice and Chat snapshot: ${time(base.generatedAtEpoch)}. Only Waiting contacts trigger queue alerts. Offered, Active and Wrap-up are separate. Timers require a current queue-entry event.`:'Current queue snapshot is stale or unavailable; no zero counts are inferred.';
    $('queue-panel')?.classList.toggle('queue-alert-active',current&&base.queues.some(q=>q.operationsRevision===3&&q.countStatus==='ready'&&q.waiting>0));
  }
  function render() {
    if(!started||holdResumeSnapshot())return;
    if(approved()&&fresh(base?.generatedAtEpoch,45000))hadVisibleSnapshot=true;
    window.VB_VOICE_STATS?.render(approved()?base?.statistics?.voicePerformance:null,approved()?base:null);
    const liveOK=approved()&&live?.liveStatus==='ready'&&fresh(live.liveObservedAt,45000);
    const dailyOK=approved()&&daily?.dailyStatus==='ready'&&fresh(daily.dailyObservedAt,150000);
    const completedOK=approved()&&daily?.completedStatus==='ready'&&fresh(daily.completedObservedAt,150000);
    const l=liveOK?live.summary:{},d=dailyOK?daily.summary:{};
    const cards=[['Chats offered — started today',value(d.offered)],['Chats handled — started today',value(d.handled)],['Chats abandoned — started today',value(d.abandoned)],
      ['Chats waiting now',value(l.waiting)],['Offers awaiting acceptance',value(l.offeredNow)],['Active chats now',value(l.active)],['Chats in wrap-up',value(l.wrapup)],
      ['Handled chats completed today',completedOK?value(daily.summary.completedToday):'Unavailable'],['Average recorded queue duration — completed',duration(d.averageQueueWaitMs?.status==='ready'?d.averageQueueWaitMs.value:null)]];
    if($('chat-cards'))$('chat-cards').innerHTML=cards.map(([label,v])=>`<div class="vb-ops-card"><strong>${esc(v)}</strong><span>${esc(label)}</span></div>`).join('');
    if($('chat-freshness'))$('chat-freshness').textContent=`Live: ${liveOK?time(live.liveObservedAt):'Unavailable / stale'} · Daily: ${dailyOK?time(daily.dailyObservedAt):'Unavailable / stale'}. Search data can lag. Live window: 30 days.${chatRefreshErrors.live||chatRefreshErrors.daily?' Refresh delayed; retrying automatically. Last valid snapshots expire normally.':''}`;
    const m=d.averageQueueWaitMs;
    if($('chat-mean-note'))$('chat-mean-note').textContent=dailyOK?`Queue-duration mean: ${m?.sampleCount??'unknown'} ended, handled contacts started today; ${m?.activeContactsExcluded??'unknown'} active handled contact(s) excluded. Recorded zero is not an estimated wait to acceptance.`:'Historical queue-duration samples unavailable.';
    const presentation = buildChatAgentPresentation(base, live, daily);
    window.VB_AGENT_PERFORMANCE?.chat(presentation);
    const voices=window.VB_AGENT_PERFORMANCE?.voice(Array.isArray(base?.agents)?base.agents:[])||[];
    const byId=new Map(presentation.rows.map(r=>[String(r.agentId),r]));
    for(const voice of voices){
      const key=String(voice.agentId);let row=byId.get(key);
      if(!row){row={agentId:key,name:voice.name,history:true};byId.set(key,row);}
      row.voice=voice;row.currentVoice=presentation.sessionFresh&&(base?.agents||[]).some(a=>String(a.agentId)===key);
      if(!row.currentVoice&&window.VB_AGENT_PERFORMANCE?.mode()==='session')row.voice=null;
    }
    presentation.rows=[...byId.values()];
    enrichAgentPresentation(presentation);
    fill('chat-agents', window.VB_AGENT_PERFORMANCE?.filterRows(presentation.rows,base)||presentation.rows, approved() && (presentation.liveFresh || presentation.dailyFresh || presentation.sessionFresh || window.VB_AGENT_PERFORMANCE?.ready()),
      `${window.VB_AGENT_PERFORMANCE?.filterMessage(base)||''} Reported sessions: ${presentation.sessionFresh?time(base.generatedAtEpoch):'Not reported / stale'} · Chat workload: ${liveOK?time(live.liveObservedAt):'Not reported / stale'}. “Not reported” is missing data, not an unavailable agent. History-only rows show past work, not current sign-in. ${$('agent-performance-view')?.value==='separate'?'Calls and chats appear in separate tables.':'Calls and chats share one agent row.'} A free chat slot does not guarantee that Webex will route a chat to the agent.`);
    renderAgentActivity(presentation);
    if(embedded){renderQueues();window.VB_AGENT_INDICATORS?.decorate(presentation,approved()?base:null,approved()?live:null);return;}
    if(tables.has('chat-handled')){
      const filter=tables.get('chat-handled')?.filter||'all';let handled=[],handledOK=false,note='';
      if(filter==='active'){handled=(live?.liveRows?.filter(r=>r.status==='Active')||[]).map(r=>({...r,connectedAt:daily?.rows?.find(d=>d.contactId===r.contactId)?.connectedAt??null}));handledOK=liveOK;note=`Currently connected contacts from the 30-day snapshot · ${time(live?.liveObservedAt)}`;}
      else if(filter==='completed'){handled=daily?.completedRows?.filter(r=>r.handled===true)||[];handledOK=completedOK;note=`Handled contacts ending today, including starts in prior 30 days · ${time(daily?.completedObservedAt)}`;}
      else{handled=daily?.rows?.filter(r=>r.handled===true)||[];handledOK=dailyOK;note=`Handled contacts STARTED today, including ongoing conversations · ${time(daily?.dailyObservedAt)}`;}
      fill('chat-handled',handled,handledOK,note);
      fill('chat-abandoned',daily?.completedRows?.filter(r=>r.status==='Abandoned')||[],completedOK,`Provider-marked abandonment before handling, contacts ENDING today · ${time(daily?.completedObservedAt)}. No browser-close inference.`);
    }
    const cb=daily?.callbacks;fill('callback-history',cb?.rows||[],approved()&&cb?.status==='ready'&&fresh(cb.observedAt,150000),cb?.status==='ready'?`Provider-reported callback interactions · ${time(cb.observedAt)}. Retry counts are reported retries, not a count of confirmed customer-dial attempts.`:'Callback call history is unavailable. Use Callback Workspace for saved plans and schedule confirmations.');
    window.VB_DAILY_REPORT_STATUS?.refresh();
    renderQueues();
    window.VB_AGENT_INDICATORS?.decorate(presentation,approved()?base:null,approved()?live:null);
  }
  const nextChatAttempt={live:0,daily:0};
  const chatRefreshFailures={live:0,daily:0};
  const chatRefreshErrors={live:false,daily:false};
  async function request(view) {
    if(!approved()||document.hidden)return;
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),45000);
    let retryMs=0,clear=false;
    try {
      const res=await fetch(endpoint+(view==='live'?'?view=live':''),{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',signal:controller.signal,headers:{Accept:'application/json'}});
      if(typeof reportingRetryMs==='function')retryMs=reportingRetryMs(res.headers.get('Retry-After'));
      if([401,403].includes(res.status))clear=true;
      if(!res.ok)throw new Error('unavailable');
      if(!/^application\/(?:[a-z0-9.-]+\+)?json(?:;|$)/i.test(res.headers.get('content-type')||'')){clear=true;throw new Error('wrong-content-type');}
      const x=await res.json();if(!approved())return;
      if(x?.schemaVersion!==2||x.build!==BUILD||x.success!==true||x.channel!=='chat'||x.timezone!=='America/Chicago'){clear=true;throw new Error('wrong-contract');}
      if(view==='live'){if(!Array.isArray(x.liveRows)||!x.queueSnapshot){clear=true;throw new Error('invalid-live');}live=x;}
      else{if(!Array.isArray(x.rows)||!Array.isArray(x.completedRows)||!x.summary){clear=true;throw new Error('invalid-daily');}daily=x;}
      chatRefreshFailures[view]=0;chatRefreshErrors[view]=false;
      nextChatAttempt[view]=Date.now()+(view==='live'?5000:60000);
    }catch{
      if(clear){if(view==='live')live=null;else daily=null;}
      // Last valid snapshots may remain only within the existing freshness limits.
      chatRefreshErrors[view]=true;chatRefreshFailures[view]++;
      nextChatAttempt[view]=Date.now()+Math.max(retryMs,Math.min(60000,5000*2**Math.min(4,chatRefreshFailures[view]-1)));
    }finally{clearTimeout(timeout);render();}
  }
  let agentRequest = null;
  let nextAgentCheck = 0;
  let latestAgents = null;

  function applyAgentSnapshot(report) {
    if (!report || !latestAgents || latestAgents.generatedAtEpoch <= report.generatedAtEpoch) return report;
    // A late full report must not roll a newer agent observation back, or inherit its timestamp.
    const updates = new Map(latestAgents.agents.map(a => [a.agentId, a]));
    const agents = report.agents.map(agent => {
      const update = updates.get(agent.agentId);
      if (!agent.sessionId || update?.sessionId !== agent.sessionId) return agent;
      return {...agent, ...update};
    });
    return {...report, agents};
  }

  async function refreshAgentStates(now) {
    if (!approved() || document.hidden || agentRequest || now < nextAgentCheck || !base?.agents?.length || !fresh(base.generatedAtEpoch,45000)) return;
    const newest = Math.max(base.generatedAtEpoch, latestAgents?.generatedAtEpoch || 0);
    if (now - newest < 3500) return;
    nextAgentCheck = now + 3000;
    const controller = new AbortController();
    agentRequest = controller;
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(origin+'/api/webex/agents?view=state', {
        cache:'no-store', credentials:'omit', signal:controller.signal
      });
      if (!approved() || agentRequest !== controller) return;
      if (response.status === 401 || response.status === 403) {
        latestAgents = base = null;
        resumeUntil = 0;
        render();
        return;
      }
      if (!response.ok) {
        const retry = Number(response.headers.get('Retry-After')) || 5;
        nextAgentCheck = Date.now() + Math.max(3, retry) * 1000;
        return;
      }
      const data = await response.json();
      if (!approved() || document.hidden || agentRequest !== controller || !base ||
          data.success !== true || data.view !== 'state' || !Array.isArray(data.agents) || !fresh(data.generatedAtEpoch, 10000) ||
          data.generatedAtEpoch <= Math.max(newest, base.generatedAtEpoch)) return;
      latestAgents = data;
      base = applyAgentSnapshot(base);
      render();
    } catch {
      nextAgentCheck = Date.now() + 5000;
    } finally {
      clearTimeout(timeout);
      if (agentRequest === controller) agentRequest = null;
    }
  }

  function clearAgentStates() {
    agentRequest?.abort();
    agentRequest = latestAgents = null;
    nextAgentCheck = 0;
  }

  function tick() {
    if(!approved()){clearAgentStates();base=null;live=null;daily=null;customerNames.clear();namesController?.abort();render();return;}
    if(document.hidden)return;
    const now=Date.now();
    void refreshAgentStates(now);
    if(!inLive&&now>=nextChatAttempt.live){lastLiveAttempt=now;inLive=request('live').finally(()=>{inLive=null;});}
    if(!inDaily&&now>=nextChatAttempt.daily){lastDailyAttempt=now;inDaily=request('daily').finally(()=>{inDaily=null;});}
    if(tables.has('chat-handled'))void requestCustomerNames();
    render();
  }
  if(typeof fetchWebexDashboard==='function') {
    const retained=fetchWebexDashboard;
    fetchWebexDashboard = async function(...args) {
      try {
        const data = await retained(...args);
        if (approved() && (!base || data.generatedAtEpoch >= base.generatedAtEpoch)) {
          if (latestAgents && data.generatedAtEpoch >= latestAgents.generatedAtEpoch) latestAgents = null;
          base = applyAgentSnapshot(data);
          if (started) render();
        }
        return data;
      } catch (error) {
        if ([401,403].includes(error?.httpStatus)) {
          clearAgentStates();
          base = null;
          resumeUntil = 0;
          hadVisibleSnapshot = false;
          render();
        }
        throw error;
      }
    };
  }
  if(typeof loadQueueStatus==='function') {
    const retained=loadQueueStatus;
    loadQueueStatus=async function(...args){const result=await retained(...args);if(started)renderQueues();return result;};
  }
  if(typeof loadAgentStatus==='function') {
    const retained=loadAgentStatus;
    loadAgentStatus=async function(...args){const result=await retained(...args);if(started&&!holdResumeSnapshot()){const p=buildChatAgentPresentation(base,live,daily);enrichAgentPresentation(p);renderAgentActivity(p);window.VB_AGENT_INDICATORS?.decorate(p,approved()?base:null,approved()?live:null);}return result;};
  }
  window.addEventListener('vb-performance-change',render);
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bootstrap,{once:true});else bootstrap();
})();
