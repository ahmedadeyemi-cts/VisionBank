// The existing agents route can refresh session state independently of queue and task reports.
const vbAgentSnapshots = new Map();
async function vbAgentSnapshot(env) {
  const org = env.WEBEX_ORG_ID;
  if (!org) throw vbRepError('report-organization-unavailable');
  const now = Date.now();
  const day = getCentralDayStartEpochMs(now);
  const previous = vbAgentSnapshots.get(org);
  if (previous?.day === day && previous.expires > now) {
    if (previous.data) return previous.data;
    throw vbRepError('agent-refresh-pending', 503, 2);
  }
  // Store only a bounded lease and completed JSON across Worker requests.
  const entry = {day, expires: now + 8000};
  vbAgentSnapshots.set(org, entry);
  try {
    const sessions = await vbRepBound(vbRepFetchAgents(env, now - 30 * 86400000, now), entry.expires);
    const agents = buildWebexAgentRows(sessions, now, day);
    if (agents.vbOpsUnavailable || !Array.isArray(agents)) throw vbRepError('agents-unavailable');
    entry.data = {success: true, view: "state", generatedAtEpoch: now, agents: agents.map(agent => ({
      agentId: agent.agentId, sessionId: agent.sessionId, stateIndicator: agent.stateIndicator,
      status: agent.status, state: agent.state, duration: agent.duration, durationMs: agent.durationMs,
      stateChangedAtEpoch: agent.stateChangedAtEpoch, stateChangedAtCentral: agent.stateChangedAtCentral,
      voiceChannel: agent.voiceChannel, chatChannel: agent.chatChannel, agentStatus: agent.agentStatus
    }))};
    entry.expires = now + 2000;
    return entry.data;
  } catch (error) {
    if (vbAgentSnapshots.get(org) === entry) vbAgentSnapshots.delete(org);
    throw error;
  }
}
const vbFullAgentReport = handleWebexAgents;
handleWebexAgents = async function(request, env, cors) {
  if (new URL(request.url).searchParams.get('view') !== 'state') return vbFullAgentReport(request, env, cors);
  const headers = {...cors, 'Cache-Control': 'no-store'};
  try {
    const access = await checkAccess(request, env);
    if (!access.allowed) return json({success:false, error:'access-denied'}, headers, 403);
    return json(await vbAgentSnapshot(env), headers);
  } catch (error) {
    const retryAfterSeconds = error.retryAfter || 5;
    return json({success:false, error:'agent-refresh-delayed', retryAfterSeconds},
      {...headers, 'Retry-After': String(retryAfterSeconds)}, error.http === 429 ? 429 : 503);
  }
};
