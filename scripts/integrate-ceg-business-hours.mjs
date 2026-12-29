import fs from 'node:fs';import {fileURLToPath} from 'node:url';
function replaceOnce(source,key,value){if(source.split(key).length!==2)throw Error('Unexpected production anchor: '+key);return source.replace(key,value);}
export function integrateBusinessHours(source){
 if(source.includes('VB_CEG_BUSINESS_HOURS_V1'))throw Error('Already integrated');
 source=replaceOnce(source,'operational:true,\n  search:query=>vbRepSearch(env,query,deadline),','operational:true,\n  calendar:()=>vbCegReadBusinessCalendar(env),\n  search:query=>vbRepSearch(env,query,deadline),');
 return source+`
// VB_CEG_BUSINESS_HOURS_V1 -- read-only, independent of dashboard access rules.
// Verified VisionBank Webex schedule "BusinessHours", not the separate "Afterhours" schedule.
async function vbCegReadBusinessCalendar(env){
 const region=await getWebexRegionState(env),org=encodeURIComponent(env.WEBEX_ORG_ID);
 const root=region.baseUrl+'/organization/'+org;
 const read=async(path,id)=>{
  const response=await webexFetch(env,root+'/'+path+'/'+encodeURIComponent(id),{method:'GET'});
  if(!response.ok)throw Object.assign(Error('webex-business-calendar-unavailable'),{code:'webex-business-calendar-unavailable',status:503});
  return response.json();
 };
 const schedule=await read('business-hours','f2637e18-0c73-41cd-946c-bd7328d14afb');
 const [holidays,overrides]=await Promise.all([
  schedule.holidaysId?read('holiday-list',schedule.holidaysId):null,
  schedule.overridesId?read('overrides',schedule.overridesId):null
 ]);
 return {schedule,holidays,overrides,fetchedAt:new Date().toISOString()};
}
`;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){const [,,input,output]=process.argv;if(!input||!output)throw Error('Input and output paths required');fs.writeFileSync(output,integrateBusinessHours(fs.readFileSync(input,'utf8')),{mode:0o600,flag:'wx'});}
