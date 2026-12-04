const $ = (id) => document.getElementById(id);
const state = { agents: [], citizens: [], capabilities: [], runs: [], runId: null, running: false, answer: '' };

function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove('show'), 3200);
}
function setConnection(ok, label) {
  $('health-dot').className = `dot ${ok ? 'ok' : 'bad'}`;
  $('connection-label').textContent = label;
}
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || body.error || `Request failed (${response.status})`);
  return body;
}
function node(tag, className, value) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (value !== undefined) item.textContent = String(value);
  return item;
}
function pill(value) {
  const p = node('span', `pill ${String(value || '').toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`, value || 'unknown');
  return p;
}
function renderMetrics() {
  $('metric-citizens').textContent = state.citizens.length;
  $('metric-active').textContent = state.citizens.filter((c) => c.status === 'active').length;
  $('metric-capabilities').textContent = state.capabilities.length;
  $('metric-approved').textContent = `Approved: ${state.capabilities.filter((c) => c.status === 'approved').length}`;
  $('metric-runs').textContent = state.runs.length;
  $('metric-running').textContent = `Running: ${state.runs.filter((r) => r.status === 'running').length}`;
  $('citizen-count').textContent = state.citizens.length;
  $('capability-count').textContent = state.capabilities.length;
}
function renderRoles() {
  const select = $('citizen-role');
  select.replaceChildren();
  for (const agent of state.agents) {
    const option = node('option', '', agent.id);
    option.value = agent.id;
    select.append(option);
  }
  select.value = state.agents.some((a) => a.id === 'builder') ? 'builder' : state.agents[0]?.id ?? '';
}
function renderCitizens() {
  const root = $('citizens');
  root.replaceChildren();
  if (!state.citizens.length) { root.append(node('p', 'empty', 'No citizens registered yet. Create the first citizen above.')); return; }
  for (const citizen of state.citizens) {
    const card = node('article', 'entity-card');
    const top = node('div', 'entity-top');
    const identity = node('div');
    identity.append(node('div', 'entity-name', citizen.name), node('div', 'entity-meta', `${citizen.id} · ${citizen.role}`));
    top.append(identity, pill(citizen.status));
    card.append(top);
    const skills = Object.values(citizen.skills || {});
    const detail = skills.length
      ? skills.map((skill) => `${skill.skillId || skill.capabilityId} · assigned, not yet proven`).join(' · ')
      : 'No capabilities assigned';
    card.append(node('div', 'entity-meta', detail));
    root.append(card);
  }
}
function renderCapabilities() {
  const root = $('capabilities');
  root.replaceChildren();
  if (!state.capabilities.length) { root.append(node('p', 'empty', 'No capability versions registered yet.')); return; }
  for (const capability of state.capabilities) {
    const card = node('article', 'entity-card');
    const top = node('div', 'entity-top');
    const identity = node('div');
    identity.append(node('div', 'entity-name', capability.name || capability.skillId), node('div', 'entity-meta', `${capability.id} · v${capability.version}`));
    top.append(identity, pill(capability.status));
    card.append(top, node('div', 'entity-meta', capability.description || 'No description supplied.'));
    if (capability.evaluation) {
      const result = capability.evaluation;
      card.append(node('div', 'entity-meta', `Evidence: ${result.heldOut?.passed ?? 0}/${result.heldOut?.total ?? 0} held-out cases · score ${Number(result.candidateScore ?? 0).toFixed(2)}`));
    }
    root.append(card);
  }
}
function renderRuns() {
  const root = $('runs');
  root.replaceChildren();
  if (!state.runs.length) { root.append(node('p', 'empty', 'No runs recorded yet. Launch a mission below.')); return; }
  for (const run of state.runs) {
    const row = node('article', 'run-row');
    const info = node('div');
    info.append(node('div', 'run-title', run.mission || `Run ${run.id.slice(0, 8)}`));
    info.append(node('div', 'run-meta', `${run.id.slice(0, 8)} · ${run.phase || 'queued'} · ${new Date(run.createdAt).toLocaleString()}`));
    row.append(info, pill(run.status), node('span', 'run-meta', run.provider || 'default provider'));
    root.append(row);
  }
}
async function refresh() {
  $('refresh').disabled = true;
  try {
    const [health, agents, citizens, capabilities, runs] = await Promise.all([
      api('/api/health'), api('/api/agents'), api('/api/citizens'),
      api('/api/capabilities'), api('/api/runs?limit=25'),
    ]);
    state.agents = agents.agents || [];
    state.citizens = citizens.citizens || [];
    state.capabilities = capabilities.capabilities || [];
    state.runs = runs.runs || [];
    setConnection(Boolean(health.ok), 'Runtime online');
    renderRoles(); renderMetrics(); renderCitizens(); renderCapabilities(); renderRuns();
  } catch (error) {
    setConnection(false, 'Runtime unavailable');
    toast(error.message);
  } finally { $('refresh').disabled = false; }
}
function addEvent(label, detail = '', tone = '') {
  const list = $('run-events');
  const empty = list.querySelector('.empty');
  if (empty) list.replaceChildren();
  const item = node('li', tone);
  item.textContent = detail ? `${label} — ${detail}` : label;
  list.append(item);
  while (list.children.length > 80) list.firstElementChild.remove();
}
async function* readSse(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const parse = (frame) => {
    let event = 'message';
    const data = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (!data.length) return null;
    const raw = data.join('\n');
    try { return { event, data: JSON.parse(raw) }; } catch { return { event, data: raw }; }
  };
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    let boundary;
    while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const frame = buffer.slice(0, boundary);
      const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)[0];
      buffer = buffer.slice(boundary + separator.length);
      const parsed = parse(frame);
      if (parsed) yield parsed;
    }
    if (done) break;
  }
  if (buffer.trim()) { const parsed = parse(buffer); if (parsed) yield parsed; }
}
function setRunning(running) {
  state.running = running;
  $('start-run').disabled = running;
  $('cancel-run').disabled = !running || !state.runId;
  $('run-state').textContent = running ? 'Mission running…' : 'Ready for a mission';
}
async function launchMission(message) {
  state.runId = null; state.answer = '';
  $('run-id').textContent = '';
  $('run-answer').hidden = true; $('run-answer').textContent = '';
  $('run-events').replaceChildren();
  setRunning(true);
  addEvent('Mission submitted', message.slice(0, 180));
  try {
    const conversation = await api('/api/conversations', { method: 'POST', body: JSON.stringify({ agentId: 'planner', title: message.slice(0, 72) }) });
    const response = await fetch(`/api/conversations/${encodeURIComponent(conversation.id)}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.detail || error.error || `Run failed (${response.status})`);
    }
    for await (const frame of readSse(response)) {
      const data = frame.data || {};
      if (frame.event === 'run_id') {
        state.runId = data.runId;
        $('run-id').textContent = state.runId ? `Run ${state.runId.slice(0, 8)}` : '';
        $('cancel-run').disabled = !state.runId;
        addEvent('Run created', state.runId || '');
      } else if (frame.event === 'phase') {
        addEvent(`Phase: ${data.phase}`, data.agentId || '');
      } else if (frame.event === 'tool_call') {
        addEvent('Tool call', data.tool || 'unknown');
      } else if (frame.event === 'tool_result') {
        addEvent('Tool result', data.tool || 'completed', 'ok');
      } else if (frame.event === 'tool_error' || frame.event === 'tool_denied') {
        addEvent(frame.event.replace('_', ' '), data.tool || data.error || '', 'error');
      } else if (frame.event === 'verification') {
        addEvent('Verification', data.severity || 'completed', data.findings?.length ? 'warn' : 'ok');
      } else if (frame.event === 'critique') {
        addEvent('Critic review', data.verdict?.overall || 'completed', data.verdict?.overall === 'reject' ? 'warn' : 'ok');
      } else if (frame.event === 'chunk') {
        state.answer += data.content || '';
        $('run-answer').textContent = state.answer;
        $('run-answer').hidden = false;
      } else if (frame.event === 'done') {
        addEvent('Run completed', '', 'ok');
      } else if (frame.event === 'error') {
        addEvent('Run error', data.message || 'Unknown error', 'error');
      } else if (frame.event === 'cancelled') {
        addEvent('Run cancelled', '', 'warn');
      } else if (frame.event === 'interrupted') {
        addEvent('Run interrupted', data.reason || 'The server restarted', 'error');
      } else if (frame.event === 'suspended') {
        addEvent('Run suspended', data.phase || '', 'warn');
      }
    }
    $('run-state').textContent = 'Mission stream ended';
  } catch (error) {
    addEvent('Mission failed', error.message, 'error');
    toast(error.message);
    $('run-state').textContent = 'Mission failed';
  } finally {
    setRunning(false);
    await refresh();
  }
}
$('citizen-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('citizen-name').value.trim();
  const role = $('citizen-role').value;
  if (!name || !role) return;
  const button = $('citizen-form').querySelector('button');
  button.disabled = true;
  try {
    await api('/api/citizens', { method: 'POST', body: JSON.stringify({ name, role }) });
    $('citizen-name').value = '';
    toast(`Citizen ${name} registered.`);
    await refresh();
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});
$('mission-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('mission').value.trim();
  if (!message || state.running) return;
  $('mission').value = '';
  launchMission(message);
});
$('cancel-run').addEventListener('click', async () => {
  if (!state.runId) return;
  $('cancel-run').disabled = true;
  try {
    await api(`/api/runs/${encodeURIComponent(state.runId)}/cancel`, { method: 'POST', body: '{}' });
    addEvent('Cancellation requested', '', 'warn');
  } catch (error) { toast(error.message); $('cancel-run').disabled = false; }
});
$('refresh').addEventListener('click', refresh);
refresh();
