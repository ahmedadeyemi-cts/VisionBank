// Shared contact classification for the live dashboard and performance reporting.
// A connection wins over abandonment; an offer/attempt is not a connection.
const lower=v=>String(v??'').trim().toLowerCase();
const positive=v=>Number.isFinite(Number(v))&&Number(v)>0;
const connected=new Set(['connected','agent-connected','agent connected','connected-to-agent']);
export const connectedActivity=a=>[a?.eventName,a?.activityType,a?.activityName].some(v=>connected.has(lower(v)));
export function hasAnswer(task,legs=[],activities=[]){
 return task?.isContactHandled===true||positive(task?.connectedCount)||positive(task?.connectedDuration)
 ||activities.some(connectedActivity)||(task?.activities?.nodes||[]).some(connectedActivity)
 ||legs.some(l=>l?.isTaskLegHandled===true||positive(l?.connectedCount)||positive(l?.connectedDuration));
}
export function hasAbandon(task,legs=[]){
 return Boolean(String(task?.abandonedType??'').trim())||lower(task?.contactHandleType)==='abandoned'||positive(task?.abandonedSlCount)
 ||legs.some(l=>Boolean(String(l?.abandonedType??'').trim())||lower(l?.handleType)==='abandoned'||positive(l?.abandonedSlCount));
}
export function classify(task,legs=[],activities=[]){
 if(hasAnswer(task,legs,activities))return 'answered';
 if(task.isActive!==true&&hasAbandon(task,legs))return 'abandoned';
 return 'unresolved';
}
const id=v=>String(v??'').toLowerCase();
const epoch=v=>{const n=Number(v);return n>0&&n<1e12?n*1000:n;};
async function paged(search,root,collection,query){
 const all=[],seen=new Set();let cursor=null;
 for(let i=0;i<100;i++){
  const r=(await search(query(cursor)))?.[root];
  if(!Array.isArray(r?.[collection])||typeof r.pageInfo?.hasNextPage!=='boolean')throw Error('incomplete-operational-evidence');
  all.push(...r[collection]);if(!r.pageInfo.hasNextPage)return all;
  cursor=r.pageInfo.endCursor;if(!cursor||seen.has(cursor))throw Error('incomplete-operational-pagination');seen.add(cursor);
 }
 throw Error('operational-report-too-large');
}
const page=c=>c?' pagination: { cursor: '+JSON.stringify(c)+' }':'';
const attach=(m,k,v)=>{if(!k)return;if(!m.has(k))m.set(k,[]);m.get(k).push(v);};
// Query only aggregate classification evidence (no ANI, DNIS or person identifiers).
// AAR uses the dashboard's 29-day session lookback and non-overlapping <=30-day windows.
export async function enrichEvidence(search,tasks,start,end){
 const relevant=new Set(tasks.map(t=>id(t.id)));
 if(!relevant.size)return tasks;
 const legs=new Map(),activities=new Map();
 // A definite answer cannot be changed by a lower-level abandon signal. Fetch evidence
 // when a contact lacks task-level connection evidence or an attributed handling team.
 const uncertain=tasks.some(t=>!hasAnswer(t)||!t.lastTeam?.name);
 if(uncertain){
  const [legRows,carRows]=await Promise.all([
   paged(search,'taskLegDetails','taskLegs',c=>'{ taskLegDetails(from: '+start+' to: '+end+page(c)+') { taskLegs { taskId isTaskLegHandled connectedCount connectedDuration abandonedType handleType abandonedSlCount team { name } createdTime endedTime } pageInfo { hasNextPage endCursor } } }'),
   paged(search,'taskDetails','tasks',c=>'{ taskDetails(from: '+start+' to: '+end+page(c)+') { tasks { id activities(first: 100) { nodes { eventName activityType activityName teamName createdTime endedTime } pageInfo { hasNextPage endCursor } } } pageInfo { hasNextPage endCursor } } }')
  ]);
  for(const l of legRows)if(relevant.has(id(l.taskId)))attach(legs,id(l.taskId),l);
  for(const c of carRows)if(relevant.has(id(c.id)))for(const a of c.activities?.nodes||[])attach(activities,id(c.id),a);
  // Match the dashboard AAR adapter: only actual Connected state with a task ID,
  // in the requested activity-time range. Agent-level identity is never retained.
  const needAar=tasks.some(t=>!hasAnswer(t,legs.get(id(t.id))||[],activities.get(id(t.id))||[])||!t.lastTeam?.name);
  if(needAar){
   const span=30*86400000-1;
   for(let lo=Math.max(0,start-29*86400000);lo<=end;lo+=span+1){
    const hi=Math.min(end,lo+span);
    const sessions=await paged(search,'agentSession','agentSessions',c=>'{ agentSession(from: '+lo+' to: '+hi+page(c)+') { agentSessions { teamName channelInfo { channelType activities(first: 100) { nodes { taskId state startTime endTime } pageInfo { hasNextPage endCursor } } } } pageInfo { hasNextPage endCursor } } }');
    for(const s of sessions)for(const ch of s.channelInfo||[])if(lower(ch.channelType)==='telephony')for(const a of ch.activities?.nodes||[]){
     const k=id(a.taskId),time=epoch(a.startTime);
     if(relevant.has(k)&&lower(a.state)==='connected'&&time>=start&&time<=end)attach(activities,k,{eventName:'connected',teamName:s.teamName,createdTime:a.startTime,endedTime:a.endTime});
    }
   }
  }
 }
 return tasks.map(t=>{
  const l=legs.get(id(t.id))||[],a=activities.get(id(t.id))||[];
  const outcome=classify(t,l,a);
  // Last Webex handling team is authoritative where populated. If missing, use the
  // latest recorded connected activity or handled leg with a known team.
  const candidates=[...a.filter(x=>connectedActivity(x)&&x.teamName).map(x=>({name:x.teamName,at:epoch(x.endedTime||x.createdTime)||0})),...l.filter(x=>hasAnswer({},[x])&&x.team?.name).map(x=>({name:x.team.name,at:epoch(x.endedTime||x.createdTime)||0}))].sort((a,b)=>b.at-a.at);
  return {...t,operationalOutcome:outcome,operationalTeam:t.lastTeam?.name||candidates[0]?.name||null};
 });
}
