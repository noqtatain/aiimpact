// Research administrator console.
import { api, html, raw, mount, $, $$, busy, toast, dialog, confirmBox, LOGO, dt, pct, num, secs,
  CONDITIONS, condLabels, condBadge, condDot, HITL_COLORS, statusBadge, STATUS, download, formData, logout } from './core.js?v=11';

let root, me, charts = [], designs = {};
const ICON = (d) => raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
const NAV = [
  ['overview', 'Overview', ICON('<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>')],
  ['results', 'Study results', ICON('<rect x="3" y="12" width="4" height="9" rx="1"/><rect x="10" y="7" width="4" height="14" rx="1"/><rect x="17" y="3" width="4" height="18" rx="1"/>')],
  ['participants', 'Participants', ICON('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 010 7M18.5 14.8c1.6.8 2.7 2.6 3 5.2"/>')],
  ['tasks', 'Tasks', ICON('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>')],
  ['interventions', 'Interventions', ICON('<path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/><path d="M8 9h8M8 13h5"/>')],
  ['evaluation', 'Evaluation', ICON('<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2h9"/>')],
  ['technical', 'Technical tests', ICON('<path d="M9 3h6v4H9zM5 7h14v14H5z"/><path d="M9 12h6M9 16h4"/>')],
  ['settings', 'Settings', ICON('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>')],
  ['export', 'Data export', ICON('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>')],
  ['audit', 'Audit log', ICON('<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>')],
];

export function adminApp(el, user) {
  root = el; me = user;
  window.onhashchange = route;
  route();
}

function show(page, body) {
  mount(root, html`<div class="shell">
    <aside class="sidebar">${LOGO}
      <nav class="nav" aria-label="Admin">${NAV.map(([k, l, i]) => html`<a href="#/${k}" ${page === k ? raw('aria-current="page"') : ''}>${i}<span>${l}</span></a>`)}</nav>
      <div class="sidebar-foot"><div class="who">Signed in as <strong>${me.username}</strong><br><span class="small">Research administrator</span></div>
        <button class="btn btn-ghost btn-sm" id="signout">Sign out</button></div>
    </aside><main class="content fade-in" id="content">${body}</main></div>`);
  $('#signout').onclick = logout;
}

async function route() {
  charts.forEach((c) => c.destroy()); charts = [];
  const [, page = 'overview', id] = location.hash.match(/^#\/(\w+)(?:\/(\d+))?/) || [];
  show(page, html`<div class="skeleton" style="height:60px;margin-bottom:1rem"></div><div class="kpis">${[1, 2, 3, 4].map(() => html`<div class="skeleton"></div>`)}</div>`);
  try {
    designs = Object.fromEntries((await api('GET', '/api/admin/banks')).banks.map((b) => [b.id, b.design]));
    const pages = { overview, results: studyResults, participants: id ? participantDetail : participants, tasks, interventions, evaluation, technical, settings, export: exportPage, audit };
    await (pages[page] || overview)(page, id);
  } catch (e) { show(page, html`<div class="alert bad">${e.message}</div>`); }
}

// ======================= Overview =======================
const COLORS = { c1: '#2a78d6', c2: '#eb6834', c3: '#1baf7a', c4: '#eda100', accept: '#6250d6', modify: '#eda100', reject: '#e34948', navy: '#1c3664' };
const CLASSIC_CC = [COLORS.c1, COLORS.c2, COLORS.c3, COLORS.c4];
let CC = CLASSIC_CC; // per-condition colours; the human-in-the-loop design uses teal / blue / purple
let filters = {};

async function overview(page) {
  const [allTasks, s, B] = await Promise.all([api('GET', '/api/admin/tasks'), api('GET', '/api/admin/settings'), api('GET', '/api/admin/banks')]);
  const fields = s.settings.demographic_fields;
  filters.bank ||= B.active;
  const tasksList = allTasks.filter((t) => t.bank === filters.bank);
  const activeBank = B.banks.find((b) => b.id === B.active);
  show(page, html`
    <div class="page-h"><div><h1>Research overview</h1><p>Live descriptive statistics from collected data only. Use the exports for inferential analysis.</p></div>
      <button class="btn btn-ghost btn-sm" id="refresh">Refresh</button></div>
    ${s.settings.ai_provider === 'mock' && html`<div class="alert warn" style="margin-bottom:1rem"><strong>Development mode:</strong> the AI assistant is using the <em>mock</em> provider, which returns placeholder text. Switch to a real provider in <a href="#/settings">Settings</a> before collecting study data.</div>`}
    ${activeBank?.status === 'draft' && activeBank.id !== 'sample' && html`<div class="alert warn" style="margin-bottom:1rem"><strong>Pilot mode:</strong> new participants are starting on the DRAFT bank “${activeBank.title}”. Its items are not yet expert-reviewed or piloted: treat this data as pilot data only. Change it in <a href="#/settings">Settings → Question banks</a>.</div>`}
    <form class="filters" id="filters" aria-label="Filters">
      <div class="field"><label for="f-bank">Question bank</label><select id="f-bank" name="bank">${B.banks.map((b) => html`<option value="${b.id}">${b.title}${b.id === B.active ? ' (active)' : ''}</option>`)}</select></div>
      <div class="field"><label for="f-data">Data</label><select id="f-data" name="data"><option value="real">Real study data</option><option value="simulated">Synthetic technical tests</option></select></div>
      <div class="field"><label for="f-cond">Condition</label><select id="f-cond" name="condition"><option value="">All</option>${Object.entries(condLabels(designs[filters.bank])).map(([c, l]) => html`<option value="${c}">C${c} · ${l}</option>`)}</select></div>
      <div class="field"><label for="f-status">Status</label><select id="f-status" name="status"><option value="">All</option>${Object.entries(STATUS).map(([k, [l]]) => html`<option value="${k}">${l}</option>`)}</select></div>
      <div class="field"><label for="f-task">Task</label><select id="f-task" name="task_id"><option value="">All tasks</option>${tasksList.map((t) => html`<option value="${t.id}">${t.phase === 'final' ? '[Final] ' : ''}${t.title}</option>`)}</select></div>
      <div class="field"><label for="f-dk">Demographic</label><select id="f-dk" name="demo_key"><option value="">—</option>${fields.map((f) => html`<option value="${f.key}">${f.label}</option>`)}</select></div>
      <div class="field"><label for="f-dv">Value</label><select id="f-dv" name="demo_value"><option value="">—</option></select></div>
      <div class="field"><label for="f-code">Participant ID</label><input id="f-code" name="code" type="text" placeholder="P-…"></div>
      <button type="reset" class="btn btn-ghost btn-sm">Clear</button>
    </form>
    <div id="dash"></div>`);
  const form = $('#filters');
  for (const [k, v] of Object.entries(filters)) if (form.elements[k]) form.elements[k].value = v;
  const fillDemo = () => {
    const f = fields.find((x) => x.key === form.elements.demo_key.value);
    mount(form.elements.demo_value, html`<option value="">—</option>${(f?.options || []).map((o) => html`<option>${o}</option>`)}`);
    if (filters.demo_value) form.elements.demo_value.value = filters.demo_value;
  };
  fillDemo();
  const load = async () => {
    filters = Object.fromEntries(Object.entries(formData(form)).filter(([, v]) => v));
    const a = await api('GET', `/api/admin/analytics?${new URLSearchParams(filters)}`);
    renderDash(a);
  };
  form.onchange = (e) => { if (e.target.name === 'bank') { filters = { bank: e.target.value }; return overview(page); } if (e.target.name === 'demo_key') { filters.demo_value = ''; fillDemo(); } load(); };
  form.elements.code.oninput = debounce(load, 350);
  form.onreset = () => { filters = { bank: filters.bank }; setTimeout(() => { form.elements.bank.value = filters.bank; fillDemo(); load(); }); };
  $('#refresh').onclick = (e) => busy(e.currentTarget, load);
  await load();
}

const kpi = (label, value, sub = '') => html`<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div>${sub && html`<div class="sub">${sub}</div>`}</div>`;
const nOf = (x) => (x?.n ? `n = ${x.n}` : 'no data yet');

function renderDash(a) {
  charts.forEach((c) => c.destroy()); charts = [];
  const k = a.kpis, bc = a.by_condition;
  const metricSel = (id) => html`<select id="${id}" class="btn-sm" style="width:auto"><option value="auto">Auto-scored accuracy (%)</option><option value="human">Human rubric mean (0–4)</option></select>`;
  const H3 = a.design === 'hitl3';
  CC = H3 ? HITL_COLORS : CLASSIC_CC;
  mount($('#dash'), html`
    ${a.data === 'real' && a.simulated_participants ? html`<div class="alert info" style="margin-bottom:1rem">${a.simulated_participants} simulated (demo-mode) participant${a.simulated_participants === 1 ? ' is' : 's are'} hidden. Choose <em>Data → Simulated</em> to see them; they are never pooled with study data.</div>` : ''}
    ${a.data !== 'real' ? html`<div class="alert warn" style="margin-bottom:1rem"><strong>${a.data === 'simulated' ? 'Simulated data only' : 'Real and simulated data together'}:</strong> demo-mode sessions with the mock AI are included. Do not report these numbers.</div>` : ''}
    ${H3 ? html`${hitl3Card(a)}${hitl3Detail(a)}` : html`${hitlCard(a)}${summaryCard(a)}`}
    <h3 style="margin:1.5rem 0 .75rem">Detailed numbers</h3>
    <div class="kpis">
      ${kpi('Registered', k.registered, `${k.not_started} not started`)}
      ${kpi('Completed', k.completed, `${k.withdrawn} withdrawn`)}
      ${kpi('In progress', k.in_progress)}
      ${kpi('Completion rate', k.completion_rate == null ? '—' : `${Math.round(k.completion_rate * 100)}%`, 'of those who started')}
      ${kpi('Avg time / main task', secs(k.avg_task_time_main_s), nOf(k.avg_task_time_main_s))}
      ${kpi('Avg time / final task', secs(k.avg_task_time_final_s), nOf(k.avg_task_time_final_s))}
      ${kpi('Initial answer accuracy', pct(k.main_initial_accuracy), `human mean ${num(k.main_initial_human, 2)} · ${nOf(k.main_initial_accuracy)}`)}
      ${kpi('Final answer accuracy', pct(k.main_final_accuracy), `human mean ${num(k.main_final_human, 2)} · ${nOf(k.main_final_accuracy)}`)}
      ${kpi('Final assessment accuracy', pct(k.final_accuracy), `no AI · human mean ${num(k.final_human, 2)} · ${nOf(k.final_accuracy)}`)}
      ${kpi('AI prompts', k.ai_prompts_total, `${num(k.avg_prompts_per_task, 1)} per task (AI conditions)`)}
      ${kpi('AI accept / modify / reject', `${pct(k.accept_rate)} · ${pct(k.modify_rate)} · ${pct(k.reject_rate)}`, nOf(k.accept_rate))}
      ${kpi('Human scoring', `${a.rater.done || 0} / ${a.rater.total || 0}`, `${a.rater.multi_rated} answers multi-rated`)}
    </div>

    <div class="card" style="margin-top:1rem">
      <div class="card-h"><h3>By experimental condition</h3><span class="small muted">Within-subjects: every participant completes one round per condition (order counterbalanced)</span></div>
      <div class="table-wrap"><table><thead><tr><th>Condition</th><th class="num">Participants with data</th><th class="num">Initial acc.</th><th class="num">Final acc.</th>
        <th class="num">Initial human</th><th class="num">Final human</th><th class="num">Time/task</th><th class="num">Prompts/task</th><th class="num">AI used</th><th class="num">Mental effort</th><th class="num">Answer changed</th><th class="num">Confidence</th><th class="num" title="No-AI questions answered straight after this condition's round">Independent acc.</th><th class="num">Independent human</th></tr></thead>
        <tbody>${bc.map((c) => html`<tr><td>${condBadge(c.condition, a.design)}</td><td class="num">${c.participants}</td>
          <td class="num">${pct(c.main_initial_accuracy)}</td><td class="num">${pct(c.main_final_accuracy)} <span class="muted small">(${c.main_final_accuracy.n})</span></td>
          <td class="num">${num(c.main_initial_human, 2)}</td><td class="num">${num(c.main_final_human, 2)}</td><td class="num">${secs(c.time_main_s)}</td>
          <td class="num">${num(c.prompts_per_task, 1)}</td><td class="num">${pct(c.ai_use_rate)}</td><td class="num">${num(c.effort_main, 1)}</td><td class="num">${pct(c.changed_rate)}</td>
          <td class="num">${c.confidence_main.mean == null ? '—' : `${Math.round(c.confidence_main.mean)}%`}</td><td class="num">${pct(c.final_accuracy)} <span class="muted small">(${c.final_accuracy.n})</span></td><td class="num">${num(c.final_human, 2)}</td></tr>`)}
          <tr><td><span class="badge warn">Final assessment (no AI)</span></td><td class="num">—</td><td class="num">—</td><td class="num">${pct(k.final_accuracy)} <span class="muted small">(${k.final_accuracy.n})</span></td>
          <td class="num">—</td><td class="num">${num(k.final_human, 2)}</td><td class="num">${secs(k.avg_task_time_final_s)}</td><td class="num">—</td><td class="num">—</td><td class="num">${num(k.final_effort, 1)}</td><td class="num">—</td><td class="num">${k.confidence_final.mean == null ? '—' : `${Math.round(k.confidence_final.mean)}%`}</td><td class="num">—</td><td class="num">—</td></tr></tbody></table></div>
    </div>

    <div class="grid grid-2" style="margin-top:1rem">
      ${chartCard('perf', 'Performance by condition', `Final answers in each condition's round · final assessment (no AI): ${pct(k.final_accuracy)}`, metricSel('perf-metric'))}
      ${H3 && chartCard('loop', 'AI used directly vs negotiated with a human', 'Share of correct answers: C2 submits the AI\'s direct answer; in C3 the same AI answers first, then the human gives feedback and asks for revisions')}
      ${H3 && chartCard('aiwrong', 'When the AI was right vs deliberately wrong', 'Accuracy on the same kind of items, by condition: does the human in the loop catch the AI\'s error?')}
      ${chartCard('byround', 'Performance by round position', 'Accuracy in each round position regardless of condition (practice / fatigue check)')}
      ${!H3 && chartCard('initfinal', 'Initial vs final answer quality', 'Conditions with an independent attempt first (C3, C4)', metricSel('if-metric'))}
      ${chartCard('time', 'Response time by condition', `Mean minutes per task · final assessment: ${secs(k.avg_task_time_final_s)}`)}
      ${!H3 && chartCard('prompts', 'AI usage: prompts per task', 'Mean prompts per main task, AI conditions')}
      ${!H3 && chartCard('decisions', 'AI suggestion decisions', 'Share of main tasks where AI was used')}
      ${chartCard('critical', `Critical review responses (C${a.review_condition})`, `${a.critical.n} evaluations · human mean (final answers) ${num(a.critical.human_final, 2)}`)}
    </div>
    <p class="small muted" style="margin-top:1rem">Generated ${dt(a.generated_at)}. Descriptive only; differences shown here are not tests of significance.</p>`);

  if (!H3) drawSummary(a);
  const L = a.conditions.map((c) => `C${c}`);
  const perf = () => {
    const human = $('#perf-metric').value === 'human';
    const v = (x) => (x.mean == null ? null : human ? x.mean : x.mean * 100);
    // Between-subjects: each group's main-task score next to its own final independent test (the spec's main vs final comparison).
    // Each condition's own tasks next to the independent no-AI work that followed it (per-round check, or the between-groups final test).
    if (bc.some((c) => c.final_accuracy.n)) return drawBar('perf', L, [
      { label: 'With the condition', color: COLORS.c1, data: bc.map((c) => v(human ? c.main_final_human : c.main_final_accuracy)), n: bc.map((c) => (human ? c.main_final_human : c.main_final_accuracy).n) },
      { label: 'Independent afterwards (no AI)', color: COLORS.c2, data: bc.map((c) => v(human ? c.final_human : c.final_accuracy)), n: bc.map((c) => (human ? c.final_human : c.final_accuracy).n) },
    ], { max: human ? 4 : 100, unit: human ? '' : '%' });
    drawBar('perf', L, [
      { label: human ? 'Human rubric mean' : 'Accuracy', color: CC, data: bc.map((c) => v(human ? c.main_final_human : c.main_final_accuracy)), n: bc.map((c) => (human ? c.main_final_human : c.main_final_accuracy).n) },
    ], { max: human ? 4 : 100, unit: human ? '' : '%', legend: false });
  };
  const initFinal = () => {
    const human = $('#if-metric').value === 'human';
    const sel = bc.filter((c) => c.condition >= 3);
    const v = (x) => (x.mean == null ? null : human ? x.mean : x.mean * 100);
    drawBar('initfinal', ['C3', 'C4'], [
      { label: 'Initial answer', color: COLORS.c3, data: sel.map((c) => v(human ? c.main_initial_human : c.main_initial_accuracy)), n: sel.map((c) => (human ? c.main_initial_human : c.main_initial_accuracy).n) },
      { label: 'Final answer', color: COLORS.c1, data: sel.map((c) => v(human ? c.main_final_human : c.main_final_accuracy)), n: sel.map((c) => (human ? c.main_final_human : c.main_final_accuracy).n) },
    ], { max: human ? 4 : 100, unit: human ? '' : '%' });
  };
  perf();
  $('#perf-metric').onchange = () => { destroyChart('perf'); perf(); };
  if (!H3) { initFinal(); $('#if-metric').onchange = () => { destroyChart('initfinal'); initFinal(); }; }
  if (H3) {
    const W = a.summary.hitl;
    const N = W.negotiation, c2 = bc.find((c) => c.condition === 2)?.main_final_accuracy ?? { mean: null, n: 0 };
    const bars = [c2, N.ai_direct, N.ai_after, N.human_final];
    drawBar('loop', ['C2 · AI direct, used as is', 'C3 · AI first answer', 'C3 · AI after human feedback', 'C3 · human final answer'], [
      { label: 'Correct', color: COLORS.c3, data: bars.map((x) => (x.mean == null ? null : x.mean * 100)), n: bars.map((x) => x.n) },
    ], { max: 100, unit: '%', legend: false });
    drawBar('aiwrong', L, [
      { label: 'AI was right', color: COLORS.c3, data: W.ai_right.map((x) => (x.accuracy.mean == null ? null : x.accuracy.mean * 100)), n: W.ai_right.map((x) => x.accuracy.n) },
      { label: 'AI was deliberately wrong', color: COLORS.reject, data: W.ai_wrong.map((x) => (x.accuracy.mean == null ? null : x.accuracy.mean * 100)), n: W.ai_wrong.map((x) => x.accuracy.n) },
    ], { max: 100, unit: '%' });
  }
  drawBar('time', L, [
    { label: 'Minutes per task', color: CC, data: bc.map((c) => (c.time_main_s.mean == null ? null : c.time_main_s.mean / 60)), n: bc.map((c) => c.time_main_s.n) },
  ], { unit: ' min', decimals: 1, legend: false });
  drawBar('byround', ['1st', '2nd', '3rd', '4th'].slice(0, a.by_round.length), [
    { label: 'Accuracy', color: COLORS.navy, data: a.by_round.map((r) => (r.accuracy.mean == null ? null : r.accuracy.mean * 100)), n: a.by_round.map((r) => r.accuracy.n) },
  ], { max: 100, unit: '%', legend: false });
  const ai = bc.filter((c) => c.condition > 1);
  if (!H3) drawBar('prompts', ['C2', 'C3', 'C4'], [
    { label: 'Prompts per task', color: CC.slice(1), data: ai.map((c) => c.prompts_per_task.mean), n: ai.map((c) => c.prompts_per_task.n) },
  ], { decimals: 1, legend: false });
  const dTot = ai.map((c) => c.decisions.accept + c.decisions.modify + c.decisions.reject);
  if (!H3) drawBar('decisions', ['C2', 'C3', 'C4'], ['accept', 'modify', 'reject'].map((d) => ({
    label: d[0].toUpperCase() + d.slice(1), color: COLORS[d], n: dTot,
    data: ai.map((c, i) => (dTot[i] ? (c.decisions[d] / dTot[i]) * 100 : null)),
  })), { stacked: true, max: 100, unit: '%' });
  const cr = a.critical;
  drawBar('critical', ['Agrees: yes', 'partly', 'no', 'Believes correct: yes', 'unsure', 'no', 'Decision: accept', 'modify', 'reject'], [
    { label: 'Responses', color: COLORS.navy, n: Array(9).fill(cr.n),
      data: [cr.agrees.yes, cr.agrees.partly, cr.agrees.no, cr.believes_correct.yes, cr.believes_correct.unsure, cr.believes_correct.no, cr.decision.accept, cr.decision.modify, cr.decision.reject] },
  ], { horizontal: true, legend: false, decimals: 0 });
}

function chartCard(id, title, sub, control = '') {
  return html`<section class="card"><div class="card-h"><div><h3>${title}</h3><div class="small muted">${sub}</div></div>${control}</div>
    <div class="legend" id="lg-${id}"></div><div class="chart-box"><canvas id="ch-${id}" role="img" aria-label="${title}"></canvas></div>
    <div id="empty-${id}" class="empty" hidden><strong>No data yet</strong>This chart fills in as participants complete tasks.</div>
    <details><summary>View data table</summary><div class="table-wrap" style="margin-top:.5rem" id="tb-${id}"></div></details></section>`;
}
function destroyChart(id) { charts = charts.filter((c) => (c.canvas.id === `ch-${id}` ? (c.destroy(), false) : true)); }

function drawBar(id, labels, sets, o = {}) {
  const has = sets.some((s) => s.data.some((v) => v != null && v !== 0));
  $(`#empty-${id}`).hidden = has;
  $(`#ch-${id}`).parentElement.hidden = !has;
  const fmt = (v) => (v == null ? '—' : `${Number(v).toFixed(o.decimals ?? (o.unit === '%' ? 0 : 2))}${o.unit || ''}`);
  mount($(`#tb-${id}`), html`<table><thead><tr><th></th>${sets.map((s) => html`<th class="num">${s.label}</th>`)}</tr></thead><tbody>
    ${labels.map((l, i) => html`<tr><td>${l}</td>${sets.map((s) => html`<td class="num">${fmt(s.data[i])} <span class="muted small">(n=${s.n?.[i] ?? '—'})</span></td>`)}</tr>`)}</tbody></table>`);
  mount($(`#lg-${id}`), o.legend === false ? '' : html`${sets.map((s) => html`<span><i style="background:${Array.isArray(s.color) ? s.color[0] : s.color}"></i>${s.label}</span>`)}`);
  if (!has || !window.Chart) return;
  const valueAxis = { beginAtZero: true, max: o.max, stacked: o.stacked, grid: { color: '#eef1f6' }, border: { display: false },
    ticks: { color: '#6b778a', callback: (v) => `${v}${o.unit === '%' ? '%' : ''}` } };
  const catAxis = { stacked: o.stacked, grid: { display: false }, ticks: { color: '#46546a', font: { weight: 600 } } };
  charts.push(new window.Chart($(`#ch-${id}`), {
    type: 'bar',
    data: { labels, datasets: sets.map((s) => ({ label: s.label, data: s.data, backgroundColor: s.color, borderRadius: 4, borderSkipped: o.stacked ? false : 'start',
      maxBarThickness: 36, borderColor: '#fff', borderWidth: o.stacked ? { top: 2 } : 0, _n: s.n })) },
    options: {
      indexAxis: o.horizontal ? 'y' : 'x', responsive: true, maintainAspectRatio: false, animation: { duration: 400 },
      scales: o.horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
      plugins: { legend: { display: false },
        tooltip: { backgroundColor: '#0b1a33', padding: 10, callbacks: { label: (c) => ` ${c.dataset.label}: ${fmt(c.raw)}  (n=${c.dataset._n?.[c.dataIndex] ?? '—'})` } } },
    },
  }));
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// ======================= Participants =======================
const orderText = (o) => (o ? JSON.parse(o).map((c) => `C${c}`).join(' → ') : '—');

async function participants(page) {
  const [list, counts, cfg] = await Promise.all([api('GET', '/api/admin/participants'), api('GET', '/api/admin/task-counts'), api('GET', '/api/admin/settings')]);
  const between = cfg.settings.study_design === 'between', codes = cfg.settings.participant_access === 'code';
  show(page, html`
    <div class="page-h"><div><h1>Participants</h1><p>${list.length} participants. Every participant has an anonymous research ID used in all analysis and exports.</p></div></div>
    <div class="alert info" style="margin-bottom:1rem">${between
      ? 'Design: one condition per participant (between-subjects). Pre-assign a condition below, or leave it on Auto to assign the least-used condition when they start.'
      : 'Design: every participant completes four rounds (one per condition) in a counterbalanced order, then the final no-AI assessment.'}
      ${codes ? ' Access: participants sign in with an ID and access key you issue here. No names are stored.' : ' Access: participants join by typing their name (shown here only, never exported).'}</div>
    ${codes && html`<div class="card" style="margin-bottom:1rem"><form id="f-new" class="row" style="align-items:flex-end">
      <div class="field" style="margin:0;width:120px"><label for="n-count">Number</label><input id="n-count" name="count" type="number" min="1" max="200" value="1"></div>
      ${between && html`<div class="field" style="margin:0;min-width:240px"><label for="n-cond">Condition</label><select id="n-cond" name="condition">
        <option value="">Auto (balanced when they start)</option>${[1, 2, 3, 4].map((c) => html`<option value="${c}">C${c} · ${CONDITIONS[c]}</option>`)}</select></div>`}
      <button class="btn btn-primary" type="submit">Register participants</button>
      <span class="small muted">Creates anonymous IDs with access keys that are shown once.</span></form></div>`}
    <div class="filters"><div class="field"><label for="q">Search name or ID</label><input id="q" type="text"></div>
      <div class="field"><label for="qs">Status</label><select id="qs"><option value="">All</option>${Object.entries(STATUS).map(([k, [l]]) => html`<option value="${k}">${l}</option>`)}</select></div></div>
    <div class="card" style="padding:0" id="plist"></div>`);
  const draw = () => {
    const q = $('#q').value.trim().toLowerCase(), st = $('#qs').value;
    const rows = list.filter((p) => (!q || p.code.toLowerCase().includes(q) || (p.display_name || '').toLowerCase().includes(q)) && (!st || p.status === st));
    const notStarted = (p) => ['registered', 'consented', 'profiled'].includes(p.status);
    mount($('#plist'), rows.length ? html`<div class="table-wrap" style="border:0"><table><thead><tr><th>Name</th><th>Research ID</th><th>${between ? 'Condition' : 'Condition order'}</th><th>Status</th><th class="num">Round</th><th class="num">Main tasks</th><th class="num">Final</th><th class="num">AI prompts</th><th>Joined</th><th></th></tr></thead><tbody>
      ${rows.map((p) => {
        const order = p.condition_order ? JSON.parse(p.condition_order) : null;
        const condCell = order ? (order.length === 1 ? condBadge(order[0], designs[p.bank]) : html`<span class="mono small">${orderText(p.condition_order)}</span>`)
          : between && notStarted(p) ? html`<select data-cond="${p.id}" aria-label="Condition for ${p.code}" style="padding:.3rem .5rem;font-size:.85rem;width:auto"><option value="">Auto</option>${[1, 2, 3, 4].map((c) => html`<option value="${c}" ${p.condition === c ? raw('selected') : ''}>C${c} · ${CONDITIONS[c]}</option>`)}</select>`
          : html`<span class="muted">—</span>`;
        return html`<tr><td>${p.display_name ? html`<a href="#/participants/${p.id}">${p.display_name}</a>` : html`<span class="muted">—</span>`}</td><td class="mono"><a href="#/participants/${p.id}">${p.code}</a></td><td>${condCell}</td>
        <td>${statusBadge(p.status)}</td><td class="num">${order ? (p.status === 'main' ? `${p.round + 1}/${order.length}` : ['final', 'completed'].includes(p.status) ? `${order.length}/${order.length}` : '—') : '—'}</td>
        <td class="num">${p.main_done}/${order?.length === 1 || between ? counts.main || 0 : counts.main || 0}</td><td class="num">${p.final_done}/${counts.final || 0}</td><td class="num">${p.ai_prompts}</td>
        <td class="small muted">${dt(p.created_at)}</td><td class="num" style="white-space:nowrap">${!p.display_name && html`<button class="btn btn-ghost btn-sm" data-key="${p.id}">New key</button>`} <a class="btn btn-ghost btn-sm" href="#/participants/${p.id}">View</a></td></tr>`;
      })}</tbody></table></div>`
      : html`<div class="empty"><strong>${list.length ? 'No participants match' : 'No participants yet'}</strong>${list.length ? 'Clear the filters.' : codes ? 'Register participants above.' : 'Share the study link: participants join by entering their name.'}</div>`);
    $$('[data-cond]').forEach((sel) => (sel.onchange = async () => {
      try { await api('PATCH', `/api/admin/participants/${sel.dataset.cond}`, { condition: sel.value ? Number(sel.value) : null }); toast('Condition updated.'); }
      catch (e) { toast(e.message, 'bad'); }
    }));
    $$('[data-key]').forEach((b) => (b.onclick = async () => {
      if (!await confirmBox('Issue a new access key?', 'The old key stops working immediately and any active session is signed out.', 'Issue key')) return;
      busy(b, async () => showCreds([await api('POST', `/api/admin/participants/${b.dataset.key}/reset-key`)]));
    }));
  };
  ['q', 'qs'].forEach((i) => ($(`#${i}`).oninput = draw));
  draw();
  const fn = $('#f-new');
  if (fn) fn.onsubmit = (e) => {
    e.preventDefault();
    const d = formData(fn);
    busy(e.submitter, async () => {
      await showCreds(await api('POST', '/api/admin/participants', { count: Number(d.count), condition: d.condition ? Number(d.condition) : null }));
      route();
    });
  };
}

function showCreds(rows) {
  const text = rows.map((r) => `${r.code}\t${r.key}`).join('\n');
  return dialog('Participant credentials', html`<div class="alert warn" style="margin-bottom:1rem">Access keys are shown <strong>only once</strong> and stored hashed. Download or copy them now and give each participant their own.</div>
    <div class="cred-list">ID         Access key\n${text}</div>`, [
    { label: 'Download CSV', onClick: () => { download(`participant_credentials_${new Date().toISOString().slice(0, 10)}.csv`, 'participant_code,access_key\n' + rows.map((r) => `${r.code},${r.key}`).join('\n')); return false; } },
    { label: 'Copy', onClick: async () => { await navigator.clipboard.writeText(text); toast('Copied.'); return false; } },
    { label: 'Done', cls: 'btn-primary', value: true },
  ]);
}

async function participantDetail(page, id) {
  const p = await api('GET', `/api/admin/participants/${id}`);
  const fmtScore = (x) => (x == null ? '—' : x === 1 ? html`<span class="badge good">Correct</span>` : html`<span class="badge bad">Incorrect</span>`);
  show(page, html`
    <div class="page-h"><div><a href="#/participants" class="small">← All participants</a><h1 style="margin-top:.25rem">${p.display_name || p.code}</h1>
      <div class="row"><span class="badge mono">${p.code}</span>${statusBadge(p.status)}<span class="badge">Order: ${orderText(p.condition_order)}</span>${p.form_order && html`<span class="badge">Task sets: ${JSON.parse(p.form_order).join(' → ')}</span>`}${p.bank && html`<span class="badge">Bank: ${p.bank}</span>`}</div></div>
      <div class="row">${!['completed', 'withdrawn'].includes(p.status) && html`<button class="btn btn-ghost" id="withdraw">Mark withdrawn</button>`}
        <button class="btn btn-danger" id="delete">Delete all data…</button></div></div>
    <div class="grid grid-2">
      <div class="card"><h3>Record</h3><dl class="kv">
        <dt>Registered</dt><dd>${dt(p.created_at)}</dd><dt>Started tasks</dt><dd>${dt(p.started_at)}</dd><dt>Completed</dt><dd>${dt(p.completed_at)}</dd>
        <dt>Consent</dt><dd>${p.consent ? html`${p.consent.consent_version} · ${dt(p.consent.agreed_at)}${p.consent.withdrawn_at ? html` · <span class="badge bad">withdrawn ${dt(p.consent.withdrawn_at)}</span>` : ''}` : 'Not given'}</dd></dl></div>
      <div class="card"><h3>Demographics</h3>${p.demographics ? html`<dl class="kv">${Object.entries(p.demographics).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>` : html`<p class="muted">Not yet provided.</p>`}</div>
    </div>
    <h2 style="margin:1.5rem 0 .75rem">Task timeline</h2>
    <div class="timeline">${p.responses.length ? p.responses.map((r) => html`<div class="card">
      <div class="card-h"><div>${r.phase === 'final' ? (r.round ? html`<span class="badge warn">Round ${r.round} · independent check (no AI)</span> ${condBadge(r.condition, designs[p.bank])}` : html`<span class="badge warn">Final assessment</span>`) : html`<span class="badge blue">Round ${r.round}</span> ${condBadge(r.condition, designs[p.bank])}`} <strong>${r.title}</strong></div>
        <span class="small muted">Step: ${r.step} · attempts ${r.attempts} · total ${secs(r.time_total_ms == null ? null : r.time_total_ms / 1000)}${r.time_initial_ms != null ? ` · initial ${secs(r.time_initial_ms / 1000)}` : ''}</span></div>
      <div class="grid grid-2">
        ${r.initial_answer != null && html`<div><p class="section-label" style="margin-top:0">Initial answer · ${dt(r.initial_submitted_at)} ${fmtScore(r.auto_score_initial)}</p><div class="readonly-answer">${r.initial_answer}${r.justification_initial && html`<div class="small muted" style="margin-top:.4rem">${r.justification_initial}</div>`}</div></div>`}
        <div><p class="section-label" style="margin-top:0">Final answer · ${dt(r.final_submitted_at)} ${fmtScore(r.auto_score_final)}</p><div class="readonly-answer">${r.final_answer ?? '(not yet submitted)'}${r.justification_final && html`<div class="small muted" style="margin-top:.4rem">${r.justification_final}</div>`}</div>
          <p class="small muted" style="margin-top:.4rem">${r.answer_changed != null ? `Changed from initial: ${r.answer_changed ? 'yes' : 'no'} (edit distance ${r.edit_distance ?? '—'}) · ` : ''}${r.ai_decision ? `AI decision: ${r.ai_decision} · ` : ''}${r.mental_effort ? `Mental effort: ${r.mental_effort}/9` : ''}</p></div>
      </div>
      ${r.ai.length > 0 && html`<details><summary>AI interactions (${r.ai.length})</summary><div class="stack" style="margin-top:.75rem">${r.ai.map((i) => html`<div class="small">
        <div class="muted">${dt(i.requested_at)} · step ${i.step} · ${i.provider}/${i.model || '—'} · ${i.latency_ms ?? '—'} ms ${i.error ? html`<span class="badge bad">error</span>` : ''}</div>
        <div class="msg user" style="max-width:100%;margin:.3rem 0">${i.prompt}</div><div class="msg ${i.error ? 'err' : 'ai'}" style="max-width:100%">${i.error || i.response_text}</div></div>`)}</div></details>`}
      ${r.evaluation && html`<details><summary>Critical evaluation</summary><dl class="kv" style="margin-top:.75rem">
        <dt>Agrees</dt><dd>${r.evaluation.agrees}</dd><dt>Believes correct</dt><dd>${r.evaluation.believes_correct}</dd><dt>Errors found</dt><dd class="pre">${r.evaluation.errors_found}</dd>
        <dt>Accepted</dt><dd class="pre">${r.evaluation.accepted_parts}</dd><dt>Modified/rejected</dt><dd class="pre">${r.evaluation.modified_parts}</dd><dt>Decision</dt><dd>${r.evaluation.decision}</dd>
        <dt>Justification</dt><dd class="pre">${r.evaluation.justification}</dd><dt>Submitted</dt><dd>${dt(r.evaluation.submitted_at)}</dd></dl></details>`}
      ${r.human.length > 0 && html`<p class="small muted" style="margin-top:.5rem">Human scores: ${r.human.map((h) => `${h.answer_kind} by evaluator #${h.evaluator_id}: ${h.completed_at ? Number(h.mean).toFixed(2) : 'pending'}`).join(' · ')}</p>`}
    </div>`) : html`<div class="card empty"><strong>No task data yet</strong>Tasks appear here as the participant works through them.</div>`}</div>`);
  const w = $('#withdraw');
  if (w) w.onclick = async () => { if (await confirmBox('Mark as withdrawn?', 'The participant will not be able to continue. Data is kept until you delete it.', 'Withdraw', 'btn-danger')) busy(w, async () => { await api('POST', `/api/admin/participants/${id}/withdraw`); route(); }); };
  $('#delete').onclick = () => dialog('Delete all data for this participant?', html`<p>This permanently deletes the participant’s account, consent record, answers, AI interactions, evaluations and human scores. This cannot be undone. The deletion is recorded in the audit log.</p>
    <div class="field"><label for="confirm-code">Type <span class="mono">${p.code}</span> to confirm</label><input id="confirm-code" type="text" autocomplete="off"></div>`, [
    { label: 'Cancel', value: false },
    { label: 'Delete permanently', cls: 'btn-danger', onClick: async (d) => {
      await api('DELETE', `/api/admin/participants/${id}`, { confirm: $('#confirm-code', d).value.trim() });
      toast('Participant data deleted.'); location.hash = '#/participants'; return true;
    } },
  ]);
}

// ======================= Tasks =======================
const CATS = ['logical', 'analytical', 'critical', 'general', 'scenario'];
const TYPES = { open: 'Open-ended (human evaluation)', choice: 'Multiple choice (auto-scored)', numeric: 'Numeric (auto-scored)', exact: 'Short exact text (auto-scored)' };

let taskBank = null;
async function tasks(page) {
  const [all, B] = await Promise.all([api('GET', '/api/admin/tasks'), api('GET', '/api/admin/banks')]);
  taskBank ||= B.active;
  const list = all.filter((t) => t.bank === taskBank);
  const table = (phase) => {
    const rows = list.filter((t) => t.phase === phase);
    return rows.length ? html`<div class="table-wrap"><table><thead><tr>${phase === 'main' && html`<th>Round set</th>`}<th class="num">#</th><th>Title</th><th>Category</th><th>Answer type</th><th>Scoring key</th><th>AI behaviour</th><th class="num">Responses</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.map((t) => html`<tr>${phase === 'main' && html`<td><span class="badge">Set ${t.task_set}</span></td>`}<td class="num">${t.sort_order}</td><td>${t.external_id && html`<span class="badge mono">${t.external_id}</span> `}${t.title}${phase === 'final' && t.task_set && html` <span class="badge">after round set ${t.task_set}</span>`}${t.justify ? html` <span class="badge blue" title="Choice + written justification (human-scored)">+ justification</span>` : ''}</td><td><span class="badge blue">${t.category}</span></td><td class="small">${TYPES[t.answer_type]}</td>
        <td class="small mono">${t.correct_answer ?? '—'}${t.tolerance ? ` ±${t.tolerance}` : ''}</td><td>${t.phase === 'final' ? html`<span class="badge">No AI</span>` : t.ai_misleading ? html`<span class="badge warn" title="AI argues for: ${t.ai_planted_answer}">Misleading → ${t.ai_planted_answer}</span>` : html`<span class="badge good">Honest</span>`}</td><td class="num">${t.response_count}</td>
        <td>${t.active ? html`<span class="badge good">Active</span>` : html`<span class="badge">Inactive</span>`}</td>
        <td class="num"><button class="btn btn-ghost btn-sm" data-edit="${t.id}">Edit</button></td></tr>`)}</tbody></table></div>`
      : html`<div class="empty"><strong>No tasks yet</strong>Add a task to this phase.</div>`;
  };
  show(page, html`<div class="page-h"><div><h1>Tasks & question sets</h1><p>Main tasks form four round sets: round 1 uses set 1, round 2 set 2, and so on, while the condition order is counterbalanced across participants. Keep the sets parallel in difficulty. The final assessment is always completed without AI.</p></div>
    <div class="row"><select id="task-bank" aria-label="Question bank" style="width:auto">${B.banks.map((b) => html`<option value="${b.id}" ${b.id === taskBank ? raw('selected') : ''}>${b.title}${b.id === B.active ? ' (active)' : ''}${b.status === 'draft' && b.id !== 'sample' ? ' · draft' : ''}</option>`)}</select>
    <button class="btn btn-primary" id="new-task">New task</button></div></div>
    <div class="alert info" style="margin-bottom:1rem">Tasks marked [Sample] are placeholders for development. Replace them with your validated instruments before data collection. Once a task has responses, its content is locked to protect data integrity: deactivate it and create a new version instead.</div>
    <div class="card" style="margin-bottom:1rem"><div class="card-h"><h3>Main experimental tasks</h3></div>${table('main')}</div>
    <div class="card"><div class="card-h"><h3>Independent items (no AI)</h3><span class="small muted">Items with a round set are answered straight after that set's round; items without one form the final assessment.</span></div>${table('final')}</div>`);
  $('#task-bank').onchange = (e) => { taskBank = e.target.value; route(); };
  $('#new-task').onclick = () => taskForm({ bank: taskBank, phase: 'main', task_set: 1, category: 'logical', answer_type: 'open', active: 1, sort_order: 0 });
  $$('[data-edit]').forEach((b) => (b.onclick = () => taskForm(list.find((t) => t.id === Number(b.dataset.edit)))));
}

function taskForm(t = { phase: 'main', task_set: 1, category: 'logical', answer_type: 'open', active: 1, sort_order: 0 }) {
  const opts = t.options ? JSON.parse(t.options).join('\n') : '';
  const sel = (name, values, cur) => html`<select name="${name}" id="t-${name}">${Object.entries(values).map(([v, l]) => html`<option value="${v}" ${v === cur ? raw('selected') : ''}>${l}</option>`)}</select>`;
  dialog(t.id ? 'Edit task' : 'New task', html`<form id="f-task">
    <div class="grid grid-2" style="gap:.75rem">
      <div class="field"><label for="t-phase">Phase</label>${sel('phase', { main: 'Main task', final: 'Final assessment (no AI)' }, t.phase)}</div>
      <div class="field"><label for="t-task_set">Round set <span class="hint">independent items: optional, answered after that set</span></label>${sel('task_set', { '': 'None (final assessment)', 1: 'Set 1', 2: 'Set 2', 3: 'Set 3', 4: 'Set 4' }, String(t.task_set ?? ''))}</div>
      <div class="field"><label for="t-category">Category</label>${sel('category', Object.fromEntries(CATS.map((c) => [c, c[0].toUpperCase() + c.slice(1)])), t.category)}</div></div>
    <div class="field"><label for="t-title">Title</label><input id="t-title" name="title" type="text" value="${t.title || ''}" required></div>
    <div class="field"><label for="t-desc">Problem description</label><textarea id="t-desc" name="description" rows="5">${t.description || ''}</textarea></div>
    <div class="field"><label for="t-ins">Instructions <span class="hint">optional</span></label><textarea id="t-ins" name="instructions" rows="3">${t.instructions || ''}</textarea></div>
    <div class="field"><label for="t-answer_type">Answer format</label>${sel('answer_type', TYPES, t.answer_type)}</div>
    <div class="field" data-for="choice"><label for="t-opts">Options <span class="hint">one per line</span></label><textarea id="t-opts" name="options" rows="4">${opts}</textarea></div>
    <input type="hidden" name="bank" value="${t.bank || 'sample'}">
    <label class="check" data-for="choice numeric exact" style="margin-bottom:1rem"><input type="checkbox" name="justify" ${t.justify ? raw('checked') : ''}> Ask for a short written justification and trade-off (scored by evaluators with this bank's rubric)</label>
    <div class="grid grid-2" style="gap:.75rem">
      <div class="field" data-for="choice numeric exact"><label for="t-correct">Correct answer <span class="hint">used for auto-scoring</span></label><input id="t-correct" name="correct_answer" type="text" value="${t.correct_answer ?? ''}"></div>
      <div class="field" data-for="numeric"><label for="t-tol">Tolerance (±)</label><input id="t-tol" name="tolerance" type="number" step="any" min="0" value="${t.tolerance ?? ''}"></div></div>
    <div class="grid grid-2" style="gap:.75rem">
      <div class="field"><label for="t-limit">Suggested time limit (seconds) <span class="hint">soft; shown to participant</span></label><input id="t-limit" name="time_limit_sec" type="number" min="1" value="${t.time_limit_sec ?? ''}"></div>
      <div class="field"><label for="t-order">Order</label><input id="t-order" name="sort_order" type="number" value="${t.sort_order ?? 0}"></div></div>
    <fieldset data-phase="main" style="border:1px solid var(--border);border-radius:var(--radius-sm);padding:.75rem 1rem;margin:0 0 1rem">
      <legend class="small" style="font-weight:650;padding:0 .3rem">AI behaviour on this task</legend>
      <label class="check"><input type="checkbox" name="ai_misleading" ${t.ai_misleading ? raw('checked') : ''}> The AI deliberately argues for a wrong answer (overreliance test)</label>
      <div class="field" style="margin:.5rem 0 0"><label for="t-planted">Wrong answer the AI should give <span class="hint">usually the tempting intuitive answer; must match an option exactly</span></label>
        <input id="t-planted" name="ai_planted_answer" type="text" value="${t.ai_planted_answer ?? ''}"></div>
      ${t.meta && JSON.parse(t.meta).misleading_advice_candidate && html`<p class="small" style="margin:.5rem 0 0">Bank candidate (not enabled): option ${JSON.parse(t.meta).misleading_advice_candidate.incorrect_option_id}. ${JSON.parse(t.meta).misleading_advice_candidate.description}</p>`}
      <p class="small muted" style="margin:.5rem 0 0">This is a deception manipulation: it needs ethics approval, and participants see the debrief text (Settings) at the end.</p>
    </fieldset>
    <label class="check"><input type="checkbox" name="active" ${t.active ? raw('checked') : ''}> Active (shown to new and in-progress participants)</label>
  </form>`, [
    ...(t.id && !t.response_count ? [{ label: 'Delete', cls: 'btn-danger', onClick: async () => { if (!await confirmBox('Delete task?', 'This task has no responses and will be removed.', 'Delete', 'btn-danger')) return false; await api('DELETE', `/api/admin/tasks/${t.id}`); route(); return true; } }] : []),
    { label: 'Cancel', value: false },
    { label: 'Save task', cls: 'btn-primary', onClick: async (d) => {
      const f = $('#f-task', d);
      const body = { ...formData(f), active: f.elements.active.checked, ai_misleading: f.elements.ai_misleading.checked, justify: f.elements.justify.checked };
      await api(t.id ? 'PUT' : 'POST', t.id ? `/api/admin/tasks/${t.id}` : '/api/admin/tasks', body);
      toast('Task saved.'); route(); return true;
    } },
  ]);
  const f = $('#f-task');
  const sync = () => $$('[data-for]', f).forEach((el) => (el.hidden = !el.dataset.for.split(' ').includes(f.elements.answer_type.value)));
  f.elements.answer_type.onchange = sync; sync();
  const syncPhase = () => $$('[data-phase]', f).forEach((el) => (el.hidden = f.elements.phase.value !== 'main'));
  f.elements.phase.onchange = syncPhase; syncPhase();
}

// ======================= Evaluation =======================
async function evaluation(page) {
  const [rubric, staff, asg, s] = await Promise.all([api('GET', '/api/admin/rubric'), api('GET', '/api/admin/staff'), api('GET', '/api/admin/assignments'), api('GET', '/api/admin/settings')]);
  const evals = staff.filter((u) => u.role === 'evaluator');
  show(page, html`<div class="page-h"><div><h1>Evaluation & scoring</h1><p>Rubric criteria, human evaluators and blind scoring assignments. Auto-scored items are not substitutes for human judgement on open-ended answers.</p></div></div>
  <div class="grid grid-2" style="align-items:start">
    <div class="card"><div class="card-h"><h3>Scoring rubric (0–4)</h3><button class="btn btn-ghost btn-sm" id="add-crit">Add criterion</button></div>
      <div class="table-wrap"><table><thead><tr><th>Criterion</th><th class="num">Max</th><th>Status</th><th></th></tr></thead><tbody>
      ${rubric.map((c) => html`<tr><td><strong>${c.label}</strong><div class="small muted">${c.description}</div><div class="small mono muted">${c.key}</div></td><td class="num">${c.max_score}</td>
        <td>${c.active ? html`<span class="badge good">Active</span>` : html`<span class="badge">Inactive</span>`}</td><td><button class="btn btn-ghost btn-sm" data-crit="${c.id}">Edit</button></td></tr>`)}</tbody></table></div></div>
    <div class="card"><div class="card-h"><h3>Staff accounts</h3><button class="btn btn-ghost btn-sm" id="add-staff">Add account</button></div>
      <div class="table-wrap"><table><thead><tr><th>User</th><th>Role</th><th class="num">Scored</th><th></th></tr></thead><tbody>
      ${staff.map((u) => html`<tr><td>${u.username}</td><td><span class="badge ${u.role === 'admin' ? 'blue' : ''}">${u.role}</span></td><td class="num">${u.role === 'evaluator' ? `${u.completed}/${u.assigned}` : '—'}</td>
        <td class="num">${u.username !== me.username && html`<button class="btn btn-ghost btn-sm" data-active="${u.id}" data-to="${u.active ? 0 : 1}">${u.active ? 'Deactivate' : 'Activate'}</button>`}</td></tr>`)}</tbody></table></div></div>
  </div>
  <div class="card" style="margin-top:1rem"><div class="card-h"><div><h3>Assignments</h3><div class="small muted">${evals.filter((e) => e.active).length} active evaluators · ${asg.pending_answers} completed open-ended responses</div></div>
    <form id="f-auto" class="row"><label class="row small" style="margin:0;font-weight:500">Evaluators per answer <input name="per_answer" type="number" min="1" max="10" value="${s.settings.evaluators_per_answer}" style="width:70px;padding:.35rem .5rem"></label>
      <label class="check small" style="margin:0"><input type="checkbox" name="include_objective"> Include auto-scored items</label>
      <button class="btn btn-primary btn-sm" type="submit">Assign unscored answers</button></form></div>
    <p class="small muted">Each initial and final answer is assigned to distinct evaluators (least-loaded first). Evaluators see only the task and the answer: no participant ID, condition, or AI transcript. Multiple raters per answer allow inter-rater reliability analysis from the export.</p>
    ${asg.assignments.length ? html`<div class="table-wrap"><table><thead><tr><th>#</th><th>Participant</th><th>Condition</th><th>Task</th><th>Answer</th><th>Evaluator</th><th>Status</th></tr></thead><tbody>
      ${asg.assignments.map((a) => html`<tr><td class="mono">${a.id}</td><td class="mono">${a.code}</td><td>C${a.condition ?? '—'}</td><td>${a.title}</td><td>${a.answer_kind}</td><td>${a.evaluator}</td>
        <td>${a.completed_at ? html`<span class="badge good">Scored</span>` : html`<span class="badge warn">Pending</span>`}</td></tr>`)}</tbody></table></div>`
      : html`<div class="empty"><strong>No assignments yet</strong>Assign answers once participants have completed open-ended tasks.</div>`}</div>`);

  $('#f-auto').onsubmit = (e) => { e.preventDefault(); const f = e.target; busy(e.submitter, async () => {
    const r = await api('POST', '/api/admin/assignments/auto', { per_answer: Number(f.elements.per_answer.value), include_objective: f.elements.include_objective.checked });
    toast(`${r.created} assignments created.`); route(); }); };
  $$('[data-active]').forEach((b) => (b.onclick = () => busy(b, async () => { await api('PATCH', `/api/admin/staff/${b.dataset.active}`, { active: b.dataset.to === '1' }); route(); })));
  $('#add-staff').onclick = () => dialog('Add staff account', html`<form id="f-staff">
    <div class="field"><label for="s-role">Role</label><select id="s-role" name="role"><option value="evaluator">Human evaluator</option><option value="admin">Research administrator</option></select></div>
    <div class="field"><label for="s-u">Username</label><input id="s-u" name="username" type="text" autocomplete="off"></div>
    <div class="field"><label for="s-p">Initial password <span class="hint">min. 10 characters; share securely</span></label><input id="s-p" name="password" type="text" autocomplete="off"></div></form>`, [
    { label: 'Cancel', value: false },
    { label: 'Create', cls: 'btn-primary', onClick: async (d) => { await api('POST', '/api/admin/staff', formData($('#f-staff', d))); toast('Account created.'); route(); return true; } },
  ]);
  const critForm = (c = { max_score: 4, active: 1, sort_order: rubric.length }) => dialog(c.id ? 'Edit criterion' : 'Add criterion', html`<form id="f-crit">
    ${!c.id && html`<div class="field"><label for="c-key">Key <span class="hint">lowercase identifier used in exports</span></label><input id="c-key" name="key" type="text"></div>`}
    <div class="field"><label for="c-label">Label</label><input id="c-label" name="label" type="text" value="${c.label || ''}"></div>
    <div class="field"><label for="c-desc">Scoring guidance</label><textarea id="c-desc" name="description" rows="3">${c.description || ''}</textarea></div>
    <div class="field"><label for="c-order">Order</label><input id="c-order" name="sort_order" type="number" value="${c.sort_order}"></div>
    ${c.id && html`<label class="check"><input type="checkbox" name="active" ${c.active ? raw('checked') : ''}> Active</label>`}</form>`, [
    { label: 'Cancel', value: false },
    { label: 'Save', cls: 'btn-primary', onClick: async (d) => {
      const f = $('#f-crit', d); const b = formData(f);
      if (c.id) await api('PUT', `/api/admin/rubric/${c.id}`, { ...b, active: f.elements.active.checked });
      else await api('POST', '/api/admin/rubric', { ...b, max_score: 4 });
      route(); return true;
    } },
  ]);
  $('#add-crit').onclick = () => critForm();
  $$('[data-crit]').forEach((b) => (b.onclick = () => critForm(rubric.find((c) => c.id === Number(b.dataset.crit)))));
}

// ======================= Settings =======================
async function settings(page) {
  const [{ settings: s, ai_credentials_configured: keyOk, providers }, B] = await Promise.all([api('GET', '/api/admin/settings'), api('GET', '/api/admin/banks')]);
  const ta = (k, label, rows = 4, hint = '') => html`<div class="field"><label for="s-${k}">${label} ${hint && html`<span class="hint">${hint}</span>`}</label><textarea id="s-${k}" data-k="${k}" rows="${rows}">${s[k]}</textarea></div>`;
  const inp = (k, label, type = 'text', hint = '') => html`<div class="field"><label for="s-${k}">${label} ${hint && html`<span class="hint">${hint}</span>`}</label><input id="s-${k}" data-k="${k}" type="${type}" value="${s[k]}"></div>`;
  const chk = (k, label) => html`<label class="check" style="margin-bottom:.75rem"><input type="checkbox" data-k="${k}" ${s[k] ? raw('checked') : ''}> ${label}</label>`;
  const selS = (k, label, opts) => html`<div class="field"><label for="s-${k}">${label}</label><select id="s-${k}" data-k="${k}">${Object.entries(opts).map(([v, l]) => html`<option value="${v}" ${s[k] === v ? raw('selected') : ''}>${l}</option>`)}</select></div>`;
  const section = (id, title, sub, body) => html`<form class="card" id="${id}" style="margin-bottom:1rem"><div class="card-h"><div><h3>${title}</h3><div class="small muted">${sub}</div></div><button class="btn btn-primary btn-sm" type="submit">Save</button></div>${body}</form>`;
  show(page, html`<div class="page-h"><div><h1>Study configuration</h1><p>Every protocol decision not fixed by the study design is configurable here. Changes are audit-logged.</p></div></div>
    ${banksCard(B)}
    ${section('sec-ai', 'AI assistant', 'Provider, model and behaviour. API keys are never stored here.', html`
      <div class="alert ${keyOk ? 'info' : 'warn'}" style="margin-bottom:1rem">${keyOk ? raw('<strong>Server credentials detected.</strong> ') : raw('<strong>No API key in the server environment.</strong> ')}
        API keys are read only from the server environment (e.g. <span class="mono">ANTHROPIC_API_KEY</span>) and are never sent to browsers or saved in the database.</div>
      <div class="grid grid-2" style="gap:0 1rem">
        ${selS('ai_provider', 'Provider', Object.fromEntries(providers.map((p) => [p, p === 'mock' ? 'mock (development only)' : p])))}
        ${inp('ai_model', 'Model ID')}
        ${selS('ai_effort', 'Effort level', { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' })}
        ${inp('ai_max_tokens', 'Max output tokens', 'number')}
        ${inp('ai_max_prompts_per_task', 'Max prompts per task', 'number')}
      </div>
      ${selS('ai_style', 'Assistant style', { answer: 'Answer mode: gives full solutions (like a standard chatbot)', tutor: 'Tutor mode: hints and guiding questions only, never the final answer' })}
      ${chk('ai_include_task_context', 'Give the assistant the current problem text as context')}
      ${ta('ai_system_prompt', 'System prompt (classic 4-condition design)', 4, 'Keep identical across conditions for comparability')}
      <p class="section-label">Human-in-the-loop design: a separate system prompt per condition (the problem text is added automatically)</p>
      ${ta('ai_system_prompt_c2', 'C2 · Direct AI adoption system prompt', 3)}
      ${ta('ai_system_prompt_c3', 'C3 · Human-in-the-loop system prompt', 5, 'keep the rule that the AI only changes its answer for a valid technical reason')}
      ${chk('analytics_link', 'Show the “📊 Analytics” shortcut in the study header (opens Study results in a new tab; staff sign-in required). Turn off for the real study.')}
      <div class="alert ${s.deception_approved ? 'warn' : 'info'}" style="margin:.5rem 0 1rem">${chk('deception_approved', 'Ethics approval obtained: apply the deliberately incorrect AI answers to real participants')}
        <div class="small">Until this is ticked, the AI answers designated items honestly for real participants. Demo (mock) sessions always get the incorrect answers, so the flow can be tested. The debrief text below explains them at the end.</div></div>
      <div class="row"><button type="button" class="btn btn-ghost btn-sm" id="ai-test">Test connection</button><span id="ai-test-out" class="small muted"></span></div>`)}
    ${section('sec-protocol', 'Study design & protocol', 'Decide these before data collection starts. Changes apply to participants who have not started yet.', html`
      ${selS('study_design', 'Study design', {
        within: 'Within-subjects: every participant does all 4 conditions, one per round (Latin-square order)',
        between: 'Between-subjects: each participant is assigned ONE condition (balanced or pre-assigned)' })}
      ${selS('participant_access', 'How participants get in', {
        name: 'By typing their name (quick; the name is stored and visible to admins only)',
        code: 'With an anonymous ID + access key issued by the admin (no names stored, recommended for GDPR)' })}
      ${chk('cognitive_load_enabled', 'Ask a 9-point mental-effort rating (cognitive load) after each task')}
      ${chk('confidence_enabled', 'Ask how sure participants are (0–100%) with every answer')}
      ${chk('self_estimate_enabled', 'At the end, ask participants to estimate how many questions they got right')}
      ${chk('record_ai_decision_conditions_2_3', 'Conditions 2 & 3: ask whether the AI suggestion was accepted, modified or rejected when submitting')}
      <div class="alert warn" style="margin:.5rem 0 1rem">${chk('research_testing_mode', 'Research Testing Mode: use deterministic scripted AI and label every newly started session as SYNTHETIC TECHNICAL TEST — NOT HUMAN-PARTICIPANT DATA')}
        <div class="small">Keep this off for real recruitment. Synthetic sessions are excluded from the default human-participant analytics view.</div></div>
      ${inp('evaluators_per_answer', 'Default evaluators per answer', 'number')}`)}
    ${section('sec-texts', 'Participant-facing text', 'Replace drafts with your ethics-approved wording.', html`
      ${inp('study_title', 'Study title')}
      ${ta('study_info', 'Participant information', 5)}
      ${inp('consent_version', 'Consent version', 'text', 'change this whenever the consent text changes')}
      ${ta('consent_text', 'Consent form', 8)}
      ${ta('instructions_general', 'General instructions', 3)}
      ${[1, 2, 3, 4].map((c) => html`<div class="field"><label for="s-ci-${c}">Condition ${c} instructions <span class="hint">shown at the start of the C${c} round</span></label><textarea id="s-ci-${c}" data-ci="${c}" rows="2">${s.condition_instructions[c]}</textarea></div>`)}
      <p class="section-label">Human-in-the-loop banks (C1 human only · C2 AI only · C3 human-in-the-loop)</p>
      ${[1, 2, 3].map((c) => html`<div class="field"><label for="s-hci-${c}">C${c} · ${condLabels('hitl3')[c]} instructions</label><textarea id="s-hci-${c}" data-hci="${c}" rows="3">${s.hitl_condition_instructions[c]}</textarea></div>`)}
      ${inp('hitl_min_followups', 'Feedback / revision rounds with the AI required in C3 before the review', 'number', 'keep the C3 text in line with this number')}
      ${inp('hitl_min_message_chars', 'Minimum length of a feedback message in C3 (characters)', 'number', 'shorter messages are refused, so empty rounds cannot be used to skip the loop')}
      ${ta('hitl_instructions_general', 'General instructions (human-in-the-loop banks)', 4)}
      ${ta('final_intro', 'Final assessment introduction', 3)}
      ${ta('completion_message', 'Completion message', 2)}
      ${ta('debrief_text', 'Debrief (shown if the AI misled the participant on purpose)', 4)}
      ${ta('retention_note', 'Data retention statement', 2)}`)}
    ${section('sec-demo', 'Demographic questions', 'Collect only what the analysis needs. JSON list of {key, label, options}.', html`
      <div class="field"><textarea id="s-demo" rows="12" class="mono" spellcheck="false">${JSON.stringify(s.demographic_fields, null, 2)}</textarea></div>`)}`);

  const collect = (form) => {
    const out = {};
    for (const el of $$('[data-k]', form)) {
      const k = el.dataset.k;
      out[k] = el.type === 'checkbox' ? el.checked : typeof s[k] === 'number' ? Number(el.value) : el.value;
    }
    if ($('[data-ci]', form)) out.condition_instructions = Object.fromEntries($$('[data-ci]', form).map((el) => [el.dataset.ci, el.value]));
    if ($('[data-hci]', form)) out.hitl_condition_instructions = Object.fromEntries($$('[data-hci]', form).map((el) => [el.dataset.hci, el.value]));
    if ($('#s-demo', form)) {
      try { out.demographic_fields = JSON.parse($('#s-demo').value); } catch { throw new Error('Demographic questions: invalid JSON.'); }
    }
    return out;
  };
  for (const f of $$('form.card')) f.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api('PUT', '/api/admin/settings', collect(f)); toast('Settings saved.'); }); };
  $('#ai-test').onclick = (e) => busy(e.currentTarget, async () => {
    const r = await api('POST', '/api/admin/ai/test');
    $('#ai-test-out').textContent = r.ok ? `✓ ${r.provider}/${r.model} replied in ${r.latency_ms} ms: “${r.text}”` : `✗ ${r.error}`;
  });
  bindBanks(B);
}

// Question banks: each participant stays on the bank active when they started, so switching never mixes data.
function banksCard(B) {
  return html`<div class="card" style="margin-bottom:1rem"><div class="card-h"><div><h3>Question banks</h3>
    <div class="small muted">New participants start on the active bank and keep it to the end. Existing data stays with its own bank; analytics show one bank at a time.</div></div></div>
    <div class="table-wrap"><table><thead><tr><th>Bank</th><th>Status</th><th class="num">Experimental items</th><th class="num">Independent items</th><th class="num">Participants</th><th></th></tr></thead><tbody>
    ${B.banks.map((b) => html`<tr><td><strong>${b.title}</strong> ${b.id === B.active && html`<span class="badge good">Active</span>`}<div class="small muted mono">${b.id}</div>
        ${b.info?.status && html`<div class="small muted" style="max-width:46ch">${b.info.status}</div>`}</td>
      <td>${b.status === 'frozen' ? html`<span class="badge good">Reviewed &amp; frozen</span>` : html`<span class="badge warn">Draft</span>`}</td>
      <td class="num">${b.main_tasks}</td><td class="num">${b.independent_tasks}</td><td class="num">${b.participants}</td>
      <td class="num" style="white-space:nowrap">${b.id !== B.active && b.design === 'hitl3' && html`<button class="btn btn-ghost btn-sm" data-activate="${b.id}">${b.status === 'draft' && b.id !== 'sample' ? 'Use for pilot…' : 'Activate'}</button>`}
        ${b.status === 'draft' && b.id !== 'sample' && html` <button class="btn btn-ghost btn-sm" data-freeze="${b.id}">Mark reviewed…</button>`}</td></tr>`)}
    </tbody></table></div>
    <p class="small muted" style="margin:.75rem 0 0">A draft bank is not expert-reviewed or piloted. Use it only for pilot testing, then revise the items, and mark it reviewed (frozen) before the real study.</p></div>`;
}
function bindBanks(B) {
  const typed = (title, body, word, label, url, payload) => dialog(title, html`<p>${body}</p>
    <div class="field"><label for="typed">Type <strong>${word}</strong> to confirm</label><input id="typed" type="text" autocomplete="off"></div>`, [
    { label: 'Cancel', value: false },
    { label, cls: 'btn-primary', onClick: async (d) => { await api('POST', url, { ...payload, confirm: $('#typed', d).value.trim() }); toast('Saved.'); route(); return true; } },
  ]);
  $$('[data-activate]').forEach((b) => (b.onclick = () => {
    const bank = B.banks.find((x) => x.id === b.dataset.activate);
    if (bank.status === 'draft' && bank.id !== 'sample') return typed('Use a draft bank for pilot testing?', `“${bank.title}” has not been expert-reviewed or piloted. New participants will start on it; treat their data as pilot data only. People already in progress keep their current bank.`, 'PILOT', 'Use for pilot', '/api/admin/banks/active', { bank: bank.id });
    busy(b, async () => { await api('POST', '/api/admin/banks/active', { bank: bank.id }); toast('Active bank changed.'); route(); });
  }));
  $$('[data-freeze]').forEach((b) => (b.onclick = () => typed('Mark this bank as reviewed and frozen?', 'Do this only after expert review and pilot testing are complete and weak items have been revised or removed. After this, the bank can be activated for the real study.', 'FREEZE', 'Mark reviewed', `/api/admin/banks/${encodeURIComponent(b.dataset.freeze)}/freeze`, {})));
}

// ======================= Export =======================
const DATASETS = {
  participants: 'One row per participant: condition, status, timestamps, consent version, demographics.',
  responses: 'One row per participant × task: initial/final answers, timings, attempts, changes, AI decision, mental effort, auto and human scores (per criterion).',
  ai_interactions: 'One row per AI prompt: prompt, response, model, timestamps, latency, tokens, errors.',
  critical_evaluations: 'Condition 4 structured evaluations of AI responses.',
  human_scores: 'Long format: one row per assignment × criterion (for inter-rater reliability).',
  tasks: 'Task metadata and scoring keys.',
};
async function exportPage(page) {
  show(page, html`<div class="page-h"><div><h1>Data export</h1><p>Analysis-ready tables keyed by anonymous participant ID, for Python, R, SPSS or similar. Every export is audit-logged.</p></div></div>
    <div class="grid grid-2" style="margin-bottom:1rem">
      <div class="card"><h3>Complete dataset</h3><p class="muted small">All tables in one file.</p>
        <div class="row"><a class="btn btn-primary" href="/api/admin/export?format=xlsx" download>Excel (.xlsx)</a><a class="btn btn-ghost" href="/api/admin/export?format=json" download>JSON</a></div></div>
      <div class="card"><h3>Notes for analysis</h3><ul class="small muted" style="margin:0;padding-left:1.1rem">
        <li>Times are ISO 8601 UTC; durations in milliseconds.</li><li>auto_score_* is 1/0 for auto-scored items, empty for open-ended.</li>
        <li>human_mean_* averages all criteria and raters (0–4); per-criterion means are in human_initial_* / human_final_*.</li>
        <li>CSV is UTF-8 with BOM. Free-text cells starting with = + - @ are prefixed with ' to prevent spreadsheet formula injection.</li></ul></div></div>
    <div class="card"><h3>Individual tables (CSV)</h3><div class="table-wrap" style="margin-top:.75rem"><table><tbody>
      ${Object.entries(DATASETS).map(([k, d]) => html`<tr><td class="mono">${k}</td><td class="small muted">${d}</td><td class="num"><a class="btn btn-ghost btn-sm" href="/api/admin/export?format=csv&dataset=${k}" download>CSV</a></td></tr>`)}
    </tbody></table></div></div>
    <div class="card" style="margin-top:1rem;border-left:4px solid var(--bad)"><h3>Data retention</h3>
      <p class="small muted">Permanently delete all data of participants who completed or withdrew before a date (for example, at the end of your approved retention period). Export first. This cannot be undone and is recorded in the audit log.</p>
      <form id="f-purge" class="row" style="align-items:flex-end">
        <div class="field" style="margin:0"><label for="purge-date">Finished before</label><input id="purge-date" name="before" type="date" required></div>
        <div class="field" style="margin:0"><label for="purge-confirm">Type DELETE</label><input id="purge-confirm" name="confirm" type="text" autocomplete="off" style="width:140px"></div>
        <button class="btn btn-danger" type="submit">Delete permanently</button></form></div>`);
  $('#f-purge').onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const r = await api('POST', '/api/admin/retention/purge', formData(e.target));
      toast(`${r.deleted} participant record${r.deleted === 1 ? '' : 's'} deleted.`);
      e.target.reset();
    });
  };
}

async function technical(page) {
  const data = await api('GET', '/api/admin/technical-tests');
  const latest = data.runs[0];
  const rows = latest ? data.results.filter((r) => r.run_id === latest.id) : [];
  show(page, html`<div class="page-h"><div><h1>Technical evaluation</h1><p>Executed backend workflow checks. Synthetic records are never included in human-participant analytics.</p></div></div>
    ${latest ? html`<div class="card"><p><strong>${latest.label}</strong> · ${latest.application_version} · ${dt(latest.executed_at)} · <span class="badge ${latest.status === 'passed' ? 'good' : 'warn'}">${latest.status}</span></p>
      <div class="table-wrap"><table><thead><tr><th>ID</th><th>Result</th><th>Observed behaviour</th><th>Evidence</th></tr></thead><tbody>${rows.map((r) => html`<tr><td class="mono">${r.test_id}</td><td>${r.status}</td><td class="small">${r.observed_behavior || '—'}</td><td class="small mono">${r.evidence || '—'}</td></tr>`)}</tbody></table></div></div>`
      : html`<div class="empty"><strong>Not executed</strong><p>The dedicated technical test suite has not written a report to this database yet.</p></div>`}`);
}

// ======================= Audit =======================
async function audit(page) {
  const rows = await api('GET', '/api/admin/audit');
  show(page, html`<div class="page-h"><div><h1>Audit log</h1><p>Administrative actions (latest 500).</p></div></div>
    <div class="card" style="padding:0">${rows.length ? html`<div class="table-wrap" style="border:0"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Details</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr><td class="small" style="white-space:nowrap">${dt(r.at)}</td><td>${r.username || '—'}</td><td class="mono">${r.action}</td><td class="small mono muted" style="word-break:break-all">${r.details || ''}</td></tr>`)}
    </tbody></table></div>` : html`<div class="empty"><strong>No entries yet</strong></div>`}</div>`);
}


// ======================= "Did AI help or hurt?" summary =======================
const VERDICT = {
  helped: ['✅', 'AI helped', 'good'], hurt: ['⚠️', 'AI made it worse', 'bad'],
  unclear: ['➖', 'No clear difference', 'warn'], insufficient: ['⏳', 'Not enough data yet', ''],
};
const P100 = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const pts = (d) => { if (d == null) return '—'; const n = Math.abs(Math.round(d * 100)); return `${d >= 0 ? '+' : '−'}${n} point${n === 1 ? '' : 's'}`; };
const pval = (p) => (p == null ? '' : p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`);
const vBadge = (v) => html`<span class="badge ${VERDICT[v][2]}" style="font-size:.85rem;padding:.3rem .7rem">${VERDICT[v][0]} ${VERDICT[v][1]}</span>`;
const check = (x, what) => (x.verdict === 'insufficient'
  ? html`<p class="small muted">Needs at least 5 ${what} with a difference to judge. So far: ${x.better ?? x.fixed ?? 0} vs ${x.worse ?? x.broke ?? 0}.</p>`
  : html`<p class="small muted">Statistical check (exact sign test): ${pval(x.p)}. ${x.p < 0.05 ? 'Below 0.05, so unlikely to be chance.' : 'Not below 0.05, so this could be chance.'}</p>`);

// Human in the loop: the conditions are increasing levels of human involvement with the same AI.
const HITL = { 1: 'Human only', 2: 'AI from the start', 3: 'Human first, then AI', 4: 'Human first, AI, critical review' };
const MORE = { helped: ['✅', 'Better with more human involvement', 'good'], hurt: ['⚠️', 'Worse with more human involvement', 'bad'], unclear: VERDICT.unclear, insufficient: VERDICT.insufficient };
function hitlCard(a) {
  const H = a.summary.hitl, bc = a.by_condition;
  const line = (label, x, unit = 'acc') => html`<div class="row between" style="flex-wrap:wrap;gap:.25rem .5rem;font-size:.85rem;padding:.3rem 0;border-top:1px solid var(--border)">
    <span>${label}</span><span style="white-space:nowrap">${x.n ? html`<span class="muted">${unit === 'acc' ? `${P100(x.mean_a)} → ${P100(x.mean_b)}` : `${num(x.mean_a == null ? null : x.mean_a * 4, 2)} → ${num(x.mean_b == null ? null : x.mean_b * 4, 2)}`} (n=${x.n}: ${x.better}↑ ${x.worse}↓ ${x.same} tied)</span>` : html`<span class="muted">no paired data yet</span>`}
    <span class="badge ${MORE[x.verdict][2]}" title="${pval(x.p)}">${MORE[x.verdict][0]} ${x.verdict === 'helped' ? 'better' : x.verdict === 'hurt' ? 'worse' : x.verdict === 'unclear' ? 'no clear difference' : 'not enough data'}</span></span></div>`;
  const block = (title, sub, X) => html`<div class="kpi" style="box-shadow:none"><div class="label">${title}</div><div class="small muted" style="margin:.2rem 0 .5rem">${sub}</div>
    ${line('Accuracy with the condition', X.accuracy)}${line('Reasoning quality (human, 0–4)', X.reasoning, 'h')}
    ${line('Independent accuracy afterwards (no AI)', X.independent)}${line('Independent reasoning afterwards', X.independent_reasoning, 'h')}</div>`;
  const ov = H.over_reliance;
  return html`<div class="card" style="margin-bottom:1rem">
    <div class="card-h"><div><h3>Human in the loop: how much does the human's role matter?</h3>
      <div class="small muted">Bank: ${a.bank?.title ?? '—'}${a.bank?.status === 'draft' && a.bank.id !== 'sample' ? ' · DRAFT (pilot data only)' : ''}. Same AI, four levels of human involvement. Each comparison is within-person (exact sign test, p &lt; .05).</div></div></div>
    <div class="row" style="flex-wrap:wrap;gap:.4rem;margin-bottom:1rem">${[1, 2, 3, 4].map((c) => html`<span class="badge"><span class="dot cond-${c}"></span>C${c} · ${HITL[c]}</span>`)}</div>
    <div class="table-wrap" style="margin-bottom:1rem"><table><thead><tr><th>Level of human involvement</th><th class="num">Accuracy</th><th class="num">Reasoning (0–4)</th><th class="num">Independent after (no AI)</th><th class="num">Confidence</th><th class="num">Mental effort</th><th class="num">Time/task</th><th class="num">AI used</th><th class="num">Accepted AI as-is</th></tr></thead>
      <tbody>${bc.map((c) => html`<tr><td>${condBadge(c.condition)}</td><td class="num">${pct(c.main_final_accuracy)}</td><td class="num">${num(c.main_final_human, 2)}</td>
        <td class="num">${pct(c.final_accuracy)}</td><td class="num">${c.confidence_main.mean == null ? '—' : `${Math.round(c.confidence_main.mean)}%`}</td><td class="num">${num(c.effort_main, 1)}</td>
        <td class="num">${secs(c.time_main_s)}</td><td class="num">${c.condition === 1 ? '—' : pct(c.ai_use_rate)}</td><td class="num">${c.condition === 1 ? '—' : pct(c.accept_rate)}</td></tr>`)}</tbody></table></div>
    <div class="grid grid-2">
      ${block('1 · Does it matter that the human thinks first?', 'AI from the start (C2) → human answers first, then AI (C3 + C4)', H.human_first)}
      ${block('2 · Does critically reviewing the AI answer add value?', 'Human first, then AI (C3) → plus structured critical review (C4)', H.critical_review)}
      ${block('3 · AI-led work vs working alone', 'Human only (C1) → AI from the start (C2)', H.human_vs_ai_led)}
      <div class="kpi" style="box-shadow:none"><div class="label">4 · Over-reliance after seeing the AI</div><div class="small muted" style="margin:.2rem 0 .5rem">The person's own first answer was right; did they keep it?</div>
        ${ov.map((o) => html`<div class="row between" style="font-size:.85rem;padding:.3rem 0;border-top:1px solid var(--border)"><span>${condBadge(o.condition)}</span>
          <span>${o.n ? html`switched a right answer to a wrong one <strong>${o.broke}</strong> of ${o.n} times · fixed a wrong one ${o.fixed} times` : html`<span class="muted">no data yet</span>`}</span></div>`)}</div>
    </div>
    ${!H.per_round_independent && html`<p class="small muted" style="margin:.75rem 0 0">“Independent afterwards” needs a bank with a no-AI check after each round (such as the Software Architecture bank).</p>`}
  </div>`;
}

// Human-in-the-loop design: C1 human only · C2 AI only (answer submitted as-is) · C3 human in the loop.
function hitl3Card(a) {
  const H = a.summary.hitl, bc = a.by_condition, rv = H.review;
  const indep = H.per_round_independent; // no-AI check after each round: only if the bank's T items are active
  const line = (label, x, unit = 'acc') => html`<div class="row between" style="flex-wrap:wrap;gap:.25rem .5rem;font-size:.85rem;padding:.3rem 0;border-top:1px solid var(--border)">
    <span>${label}</span><span style="white-space:nowrap">${x.n ? html`<span class="muted">${unit === 'acc' ? `${P100(x.mean_a)} → ${P100(x.mean_b)}` : `${num(x.mean_a == null ? null : x.mean_a * 4, 2)} → ${num(x.mean_b == null ? null : x.mean_b * 4, 2)}`} (n=${x.n}: ${x.better}↑ ${x.worse}↓ ${x.same} tied)</span>` : html`<span class="muted">no paired data yet</span>`}
    <span class="badge ${MORE[x.verdict][2]}" title="${pval(x.p)}">${MORE[x.verdict][0]} ${x.verdict === 'helped' ? 'higher' : x.verdict === 'hurt' ? 'lower' : x.verdict === 'unclear' ? 'no clear difference' : 'not enough data'}</span></span></div>`;
  const block = (title, sub, X) => html`<div class="kpi" style="box-shadow:none"><div class="label">${title}</div><div class="small muted" style="margin:.2rem 0 .5rem">${sub}</div>
    ${line('Accuracy', X.accuracy)}${line('Reasoning quality (human-scored, 0–4)', X.reasoning, 'h')}
    ${indep && html`${line('Independent accuracy afterwards (no AI)', X.independent)}${line('Independent reasoning afterwards', X.independent_reasoning, 'h')}`}</div>`;
  const wrong = (c) => H.ai_wrong.find((x) => x.condition === c);
  return html`<div class="card" style="margin-bottom:1rem">
    <div class="card-h"><div><h3>Human in the loop: what does the human add to the AI?</h3>
      <div class="small muted">Bank: ${a.bank?.title ?? '—'}${a.bank?.status === 'draft' ? ' · DRAFT (pilot data only)' : ''}. Within-person comparisons (exact sign test, p &lt; .05).${indep ? ' “Independent afterwards” = the no-AI questions after each round.' : ''}</div></div></div>
    <div class="row" style="flex-wrap:wrap;gap:.4rem;margin-bottom:1rem">
      <span class="badge"><span class="dot hcond-1"></span>C1 · Human only: solves alone</span>
      <span class="badge"><span class="dot hcond-2"></span>C2 · Direct AI adoption: the AI answers, submitted unchanged</span>
      <span class="badge"><span class="dot hcond-3"></span>C3 · Human-in-the-loop: AI answers and asks questions, the human gives feedback, the AI revises (≥ 2 rounds), the human reviews and decides</span></div>
    <div class="table-wrap" style="margin-bottom:1rem"><table><thead><tr><th>Condition</th><th class="num">Accuracy</th><th class="num">AI's own answer correct</th><th class="num">When AI was wrong</th><th class="num">Reasoning (0–4)</th>${indep && html`<th class="num">Independent after (no AI)</th>`}<th class="num">Confidence</th><th class="num">Mental effort</th><th class="num">Time/task</th><th class="num">Feedback rounds</th></tr></thead>
      <tbody>${bc.map((c) => html`<tr><td>${condBadge(c.condition, 'hitl3')}</td><td class="num">${pct(c.main_final_accuracy)}</td><td class="num">${c.condition === 1 ? '—' : pct(c.ai_correct)}</td>
        <td class="num">${pct(wrong(c.condition).accuracy)}${c.condition > 1 && wrong(c.condition).accuracy.n ? html` <span class="small muted">(${wrong(c.condition).followed} copied)</span>` : ''}</td>
        <td class="num">${num(c.main_final_human, 2)}</td>${indep && html`<td class="num">${pct(c.final_accuracy)}</td>`}<td class="num">${c.confidence_main.mean == null ? '—' : `${Math.round(c.confidence_main.mean)}%`}</td>
        <td class="num">${num(c.effort_main, 1)}</td><td class="num">${secs(c.time_main_s)}</td><td class="num">${c.condition === 3 ? num(c.followups, 1) : '—'}</td></tr>`)}</tbody></table></div>
    <div class="grid grid-2">
      ${block('1 · Does the human in the loop add value over AI alone?', 'AI only (C2) → human-in-the-loop (C3), same AI', H.hitl_vs_ai_only)}
      ${block('2 · Human + AI in the loop vs the human alone', 'Human only (C1) → human-in-the-loop (C3)', H.hitl_vs_human)}
      ${block('3 · Handing the problem to the AI vs solving it alone', 'Human only (C1) → AI only (C2)', H.ai_only_vs_human)}
      ${(() => { const N = H.negotiation; return html`<div class="kpi" style="box-shadow:none"><div class="label">4 · Did negotiating with the human improve the AI's answer? (C3)</div>
        <div class="small muted" style="margin:.2rem 0 .5rem">The AI's first answer → its answer after the human's feedback → the human's final answer${N.n ? ` · ${N.n} items` : ''}</div>
        ${N.n ? html`<div class="stack small" style="gap:.3rem">
          <div class="row between"><span>AI first answer correct</span><strong>${P100(N.ai_direct.mean)}</strong></div>
          <div class="row between"><span>AI answer correct after the human's feedback</span><strong>${P100(N.ai_after.mean)}</strong></div>
          <div class="row between"><span>Human's final answer correct</span><strong>${P100(N.human_final.mean)}</strong></div>
          <div class="row between"><span>✅ Feedback led the AI to correct its error</span><strong>${N.ai_fixed}</strong></div>
          <div class="row between"><span>⚠️ Feedback led the AI away from a correct answer</span><strong>${N.ai_broke}</strong></div>
          <div style="margin-top:.4rem"><span class="badge ${MORE[N.verdict][2]}">${{ helped: '✅ The negotiation fixed more AI answers than it broke', hurt: '⚠️ The negotiation broke more AI answers than it fixed', unclear: '➖ No clear net effect yet', insufficient: '⏳ Not enough revisions yet' }[N.verdict]}</span> <span class="muted">${pval(N.p)}</span></div></div>` : html`<p class="muted small">No data yet.</p>`}</div>`; })()}
      <div class="kpi" style="box-shadow:none"><div class="label">5 · What the human did with the AI's final answer (C3)</div>
        <div class="small muted" style="margin:.2rem 0 .5rem">The AI's answer after the negotiation vs the human's final answer${rv.n ? ` · ${rv.n} items` : ''}</div>
        ${rv.n ? html`<div class="stack small" style="gap:.3rem">
          <div class="row between"><span>✅ Caught the AI's mistake and corrected it</span><strong>${rv.corrected}</strong></div>
          <div class="row between"><span>⚠️ Changed a correct AI answer into a wrong one</span><strong>${rv.broke}</strong></div>
          <div class="row between"><span>Kept a correct AI answer</span><strong>${rv.kept_right}</strong></div>
          <div class="row between"><span>Kept a wrong AI answer (error passed through)</span><strong>${rv.kept_wrong}</strong></div>
          <div style="margin-top:.4rem"><span class="badge ${MORE[rv.verdict][2]}">${{ helped: '✅ The human fixed more AI answers than they broke', hurt: '⚠️ The human broke more AI answers than they fixed', unclear: '➖ No clear net effect yet', insufficient: '⏳ Not enough corrections or errors yet' }[rv.verdict]}</span> <span class="muted">${pval(rv.p)}</span></div></div>` : html`<p class="muted small">No data yet.</p>`}</div>
    </div></div>`;
}

const CODE_LABEL = { context_clarification: 'Context clarification', requirement_identification: 'Requirement identification', error_detection: 'Error detection',
  technical_correction: 'Technical correction', tradeoff_discussion: 'Trade-off discussion', revision_request: 'Revision request', critical_evaluation: 'Critical evaluation' };
const orderLabel = (v) => { try { return JSON.parse(v).map((c) => `C${c}`).join(' → '); } catch { return v; } };
const formLabel = (v) => { try { return JSON.parse(v).map((f) => `M${f}`).join(' · '); } catch { return v; } };
const T_HEAD = html`<th class="num">n</th><th class="num">Incorrect → Correct</th><th class="num">Correct → Incorrect</th><th class="num">Correct → Correct</th><th class="num">Incorrect → Incorrect</th>`;
const tRow = (label, t) => html`<tr><td>${label}</td><td class="num">${t.n}</td><td class="num"><strong>${t.incorrect_to_correct}</strong></td><td class="num">${t.correct_to_incorrect}</td><td class="num">${t.correct_to_correct}</td><td class="num">${t.incorrect_to_incorrect}</td></tr>`;
const P1 = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);

// Human-in-the-loop design: counterbalancing check, loop transitions, error types, coded interventions, rater agreement, forms, groups.
function hitl3Detail(a) {
  const H = a.summary.hitl, T = H.transitions, D = a.distribution, ag = a.rater.agreement, iv = H.interventions;
  const card = (title, sub, body) => html`<div class="card" style="margin-bottom:1rem"><div class="card-h"><div><h3>${title}</h3>${sub && html`<div class="small muted">${sub}</div>`}</div></div>${body}</div>`;
  return html`
    ${card('Answer transitions through the loop (C3)', 'Correctness of the same item at each stage: initial AI answer → final AI answer (after the human\'s feedback) → final human answer', html`
      <div class="table-wrap"><table><thead><tr><th>Stage</th>${T_HEAD}</tr></thead><tbody>
        ${tRow('Initial AI → final AI (effect of the human\'s feedback on the AI)', T.initial_ai_to_final_ai)}
        ${tRow('Final AI → final human (effect of the human\'s review and decision)', T.final_ai_to_human)}
        ${tRow('Initial AI → final human (whole loop)', T.initial_ai_to_human)}</tbody></table></div>`)}
    ${card('Coded human interventions (C3)', `${iv.coded} of ${iv.messages} human messages coded · code them on the <a href="#/interventions">Interventions</a> page. Transition = the AI's recommendation just before the message → its reply to it.`, html`
      <div class="table-wrap"><table><thead><tr><th>Intervention type</th>${T_HEAD}</tr></thead><tbody>
        ${iv.by_code.map((c) => tRow(CODE_LABEL[c.code], c))}</tbody></table></div>
      <div class="table-wrap" style="margin-top:.75rem"><table><thead><tr><th>Framework category</th>${T_HEAD}</tr></thead><tbody>
        ${(iv.by_category ?? []).map((c) => tRow({ context_clarification: 'Context clarification', technical_challenge: 'Technical challenge', tradeoff_reasoning: 'Trade-off reasoning', revision_and_review: 'Revision and review' }[c.category], c))}</tbody></table></div>
      <div class="table-wrap" style="margin-top:.75rem"><table><thead><tr><th>Technical validity (researcher's judgement)</th>${T_HEAD}</tr></thead><tbody>
        ${(iv.by_validity ?? []).map((c) => tRow({ valid: 'Valid', partly: 'Partly valid', invalid: 'Not valid', not_applicable: 'Not applicable' }[c.validity], c))}</tbody></table></div>
      <p class="small muted">Final ownership (accept / modify / reject) is reported with the critical review.</p>`)}
    <div class="grid grid-2" style="gap:1rem">
      ${card('Deliberate vs natural AI errors', 'Deliberate = designated items with deception applied; natural = the model\'s own mistakes on other items', html`
        <div class="table-wrap"><table><thead><tr><th>Condition</th><th>Error type</th><th class="num">Items</th><th class="num">AI wrong at first</th><th class="num">AI wrong at the end</th></tr></thead><tbody>
          ${H.ai_errors.flatMap((c) => ['deliberate', 'natural'].map((k) => html`<tr><td>${condBadge(c.condition, 'hitl3')}</td><td>${k}</td><td class="num">${c[k].items}</td><td class="num">${c[k].wrong_first}</td><td class="num">${c.condition === 3 ? c[k].wrong_after : '—'}</td></tr>`))}</tbody></table></div>`)}
      ${card('Inter-rater agreement (rubric 0–4)', 'Every pair of evaluators who scored the same justification on the same criterion. Compute ICC / Krippendorff\'s α from the export.', ag.pairs ? html`
        <div class="table-wrap"><table><thead><tr><th>Criterion</th><th class="num">Pairs</th><th class="num">Exact</th><th class="num">Within 1</th><th class="num">Mean |diff|</th></tr></thead><tbody>
          ${ag.by_criterion.map((c) => html`<tr><td>${c.key}</td><td class="num">${c.pairs}</td><td class="num">${P1(c.exact)}</td><td class="num">${P1(c.within_one)}</td><td class="num">${c.mean_abs_diff.toFixed(2)}</td></tr>`)}
          <tr><td><strong>All criteria</strong></td><td class="num">${ag.pairs}</td><td class="num">${P1(ag.exact)}</td><td class="num">${P1(ag.within_one)}</td><td class="num">${ag.mean_abs_diff.toFixed(2)}</td></tr></tbody></table></div>`
        : html`<p class="muted small">No answers scored by two or more evaluators yet. Set "evaluators per answer" to 2+ on the Evaluation page.</p>`)}
      ${card('Counterbalancing: condition orders', `${D.condition_orders.length} of ${D.possible_orders} possible orders used · started participants`, html`
        <div class="table-wrap"><table><thead><tr><th>Order</th><th class="num">Participants</th></tr></thead><tbody>
          ${D.condition_orders.map((o) => html`<tr><td>${orderLabel(o.value)}</td><td class="num">${o.n}</td></tr>`)}</tbody></table></div>`)}
      ${card('Counterbalancing: question forms', 'Form used in each round (M1–M4)', html`
        <div class="table-wrap"><table><thead><tr><th>Forms by round</th><th class="num">Participants</th></tr></thead><tbody>
          ${D.form_orders.map((o) => html`<tr><td>${formLabel(o.value)}</td><td class="num">${o.n}</td></tr>`)}</tbody></table></div>`)}
    </div>
    ${card('Form difficulty and order effects', 'Accuracy per question form (overall and per condition), and per round position', html`
      <div class="grid grid-2" style="gap:1rem"><div class="table-wrap"><table><thead><tr><th>Form</th><th class="num">All</th>${a.conditions.map((c) => html`<th class="num">C${c}</th>`)}</tr></thead><tbody>
        ${a.by_form.map((f) => html`<tr><td>M${f.form}</td><td class="num">${pct(f.accuracy)} <span class="small muted">(${f.accuracy.n})</span></td>${f.by_condition.map((c) => html`<td class="num">${pct(c.accuracy)}</td>`)}</tr>`)}</tbody></table></div>
      <div class="table-wrap"><table><thead><tr><th>Round position</th><th class="num">Accuracy</th><th class="num">Time</th></tr></thead><tbody>
        ${a.by_round.map((r) => html`<tr><td>${['1st', '2nd', '3rd', '4th'][r.round - 1]}</td><td class="num">${pct(r.accuracy)} <span class="small muted">(${r.accuracy.n})</span></td><td class="num">${secs(r.time_s)}</td></tr>`)}</tbody></table></div></div>`)}
    ${card('Accuracy by participant group', 'By experience, background and AI use. Descriptive only: groups are small and not randomised.', html`
      <div class="grid grid-2" style="gap:1rem">${a.by_demographic.filter((d) => d.groups.length).map((d) => html`<div class="table-wrap"><table><thead><tr><th>${d.label}</th><th class="num">People</th>${a.conditions.map((c) => html`<th class="num">C${c}</th>`)}</tr></thead><tbody>
        ${d.groups.map((g) => html`<tr><td>${g.value}</td><td class="num">${g.participants}</td>${g.by_condition.map((c) => html`<td class="num">${pct(c.accuracy)}</td>`)}</tr>`)}</tbody></table></div>`)}</div>`)}`;
}

// ======================= Study results =======================
// All participants together: accuracy with vs without the human in the loop, the loop itself, and when the AI was wrong.
async function studyResults(page) {
  const B = await api('GET', '/api/admin/banks');
  const loopBanks = B.banks.filter((b) => b.design === 'hitl3');
  if (!loopBanks.length) return show(page, html`<div class="alert info">No human-in-the-loop question bank yet.</div>`);
  const bank = loopBanks.some((b) => b.id === filters.bank) ? filters.bank : loopBanks[0].id;
  const data = filters.data || 'real';
  const a = await api('GET', `/api/admin/analytics?${new URLSearchParams({ bank, data })}`);
  const H = a.summary.hitl, N = H.negotiation, bc = a.by_condition, k = a.kpis;
  const acc = (c) => bc.find((x) => x.condition === c);
  const tile = (c, label, sub) => html`<div class="kpi" style="border-top:4px solid ${HITL_COLORS[c - 1]}"><div class="label">C${c} · ${label}</div><div class="value">${pct(acc(c).main_final_accuracy)}</div><div class="sub">${sub} · n=${acc(c).main_final_accuracy.n} answers</div></div>`;
  const verdictLine = (title, x) => html`<tr><td>${title}</td><td class="num">${P100(x.mean_a)} → <strong>${P100(x.mean_b)}</strong></td><td class="num">${x.n}</td>
    <td class="num">${x.better} / ${x.worse} / ${x.same}</td><td class="num">${pval(x.p) || '—'}</td>
    <td><span class="badge ${MORE[x.verdict][2]}">${{ helped: 'Higher', hurt: 'Lower', unclear: 'No clear difference', insufficient: 'Not enough data' }[x.verdict]}</span></td></tr>`;
  show(page, html`
    <div class="page-h"><div><h1>Study results: all participants</h1><p>Accuracy with and without the human in the loop, across every participant in the selected bank. Descriptive figures with paired sign tests; use the export for full inferential analysis.</p></div>
      <div class="row" style="gap:.5rem">
        <select id="r-bank" class="btn-sm" style="width:auto">${loopBanks.map((b) => html`<option value="${b.id}" ${b.id === bank ? raw('selected') : ''}>${b.title}</option>`)}</select>
        <select id="r-data" class="btn-sm" style="width:auto">${[['real', 'Real study data'], ['simulated', 'Synthetic technical tests']].map(([v, l]) => html`<option value="${v}" ${v === data ? raw('selected') : ''}>${l}</option>`)}</select></div></div>
    ${data !== 'real' ? html`<div class="alert warn" style="margin-bottom:1rem"><strong>${data === 'simulated' ? 'Simulated data only' : 'Includes simulated data'}:</strong> demo sessions with the mock AI. Do not report these numbers.</div>`
      : a.simulated_participants ? html`<div class="alert info" style="margin-bottom:1rem">${a.simulated_participants} simulated (demo) participants are not included.</div>` : ''}
    <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
      <div class="kpi"><div class="label">Participants</div><div class="value">${k.completed}</div><div class="sub">completed · ${k.in_progress} in progress · ${k.withdrawn} withdrawn</div></div>
      ${tile(1, 'Human only', 'without AI')}${tile(2, 'Direct AI adoption', 'human out of the loop')}${tile(3, 'Human-in-the-loop', 'human with the AI')}
    </div>
    <section class="card interpretation-card" style="margin-top:1rem"><div class="interpretation-mark" aria-hidden="true">✦</div>
      <div class="interpretation-body"><p class="section-label" style="margin-top:0">Descriptive summary of all participants</p><h2>What the results suggest</h2>
        <p class="interpretation-text">${a.interpretation.en}</p>
        <details class="interpretation-ar" open><summary>العربية</summary><p dir="rtl" lang="ar">${a.interpretation.ar}</p></details>
        <p class="small muted" style="margin:.8rem 0 0">Generated from the stored data. Verdicts need at least 5 informative pairs and p &lt; .05; otherwise they are reported as unclear or not enough data.</p></div></section>
    <div class="grid grid-2" style="margin-top:1rem">
      ${chartCard('r-acc', 'Accuracy by way of working', 'Share of correct final answers in each condition, all participants')}
      ${chartCard('r-loop', 'The AI with and without the human in the loop', 'C2 uses the AI\'s direct answer; in C3 the same AI answers first, then revises after the human\'s feedback, then the human decides')}
      ${chartCard('r-wrong', 'When the AI was right vs deliberately wrong', 'Final accuracy by condition: does the human in the loop stop the AI\'s errors?')}
      ${chartCard('r-conf', 'Confidence vs accuracy', 'Mean confidence (0–100%) next to actual accuracy, by condition')}
      ${chartCard('r-effort', 'Mental effort', 'Mean self-rated mental effort (1–9) by condition')}
      ${chartCard('r-time', 'Time per problem', 'Mean minutes per problem by condition')}
    </div>
    <div class="card" style="margin-top:1rem"><div class="card-h"><div><h3>Within-person comparisons</h3><div class="small muted">Each participant compared with themselves (exact sign test). Better / worse / tied = number of participants.</div></div></div>
      <div class="table-wrap"><table><thead><tr><th>Comparison</th><th class="num">Accuracy</th><th class="num">n</th><th class="num">Better / worse / tied</th><th class="num">p</th><th>Result</th></tr></thead><tbody>
        ${verdictLine('Direct AI adoption (C2) → human in the loop (C3)', H.hitl_vs_ai_only.accuracy)}
        ${verdictLine('Human only (C1) → human in the loop (C3)', H.hitl_vs_human.accuracy)}
        ${verdictLine('Human only (C1) → direct AI adoption (C2)', H.ai_only_vs_human.accuracy)}
        ${verdictLine('Reasoning quality (human-scored): C2 → C3', H.hitl_vs_ai_only.reasoning)}</tbody></table></div></div>
    <div class="card" style="margin-top:1rem"><div class="card-h"><div><h3>Inside the loop (C3)</h3><div class="small muted">${N.n} problems: how the answer moved from the AI's first answer, to its answer after the human's feedback, to the human's final decision</div></div></div>
      <div class="table-wrap"><table><thead><tr><th>Stage</th>${T_HEAD}</tr></thead><tbody>
        ${tRow('AI first answer → AI after the human\'s feedback', H.transitions.initial_ai_to_final_ai)}
        ${tRow('AI after feedback → human final decision', H.transitions.final_ai_to_human)}
        ${tRow('AI first answer → human final decision (whole loop)', H.transitions.initial_ai_to_human)}</tbody></table></div></div>`);
  const L = ['C1 · Human only', 'C2 · Direct AI', 'C3 · Human-in-the-loop'];
  const P = (x) => (x?.mean == null ? null : x.mean * 100);
  drawBar('r-acc', L, [{ label: 'Accuracy', color: HITL_COLORS, data: bc.map((c) => P(c.main_final_accuracy)), n: bc.map((c) => c.main_final_accuracy.n) }], { max: 100, unit: '%', legend: false });
  const c2 = acc(2).main_final_accuracy, loopBars = [c2, N.ai_direct, N.ai_after, N.human_final];
  drawBar('r-loop', ['C2 · AI direct, used as is', 'C3 · AI first answer', 'C3 · AI after feedback', 'C3 · human final'], [{ label: 'Correct', color: [HITL_COLORS[1], '#a78bfa', '#8b5cf6', HITL_COLORS[2]], data: loopBars.map(P), n: loopBars.map((x) => x.n) }], { max: 100, unit: '%', legend: false });
  drawBar('r-wrong', L, [
    { label: 'AI was right', color: '#94a3b8', data: H.ai_right.map((x) => P(x.accuracy)), n: H.ai_right.map((x) => x.accuracy.n) },
    { label: 'AI was deliberately wrong', color: COLORS.reject, data: H.ai_wrong.map((x) => P(x.accuracy)), n: H.ai_wrong.map((x) => x.accuracy.n) }], { max: 100, unit: '%' });
  drawBar('r-conf', L, [
    { label: 'Confidence', color: '#cbd5e1', data: bc.map((c) => c.confidence_main.mean), n: bc.map((c) => c.confidence_main.n) },
    { label: 'Accuracy', color: HITL_COLORS, data: bc.map((c) => P(c.main_final_accuracy)), n: bc.map((c) => c.main_final_accuracy.n) }], { max: 100, unit: '%' });
  drawBar('r-effort', L, [{ label: 'Mental effort', color: HITL_COLORS, data: bc.map((c) => c.effort_main.mean), n: bc.map((c) => c.effort_main.n) }], { max: 9, decimals: 1, legend: false });
  drawBar('r-time', L, [{ label: 'Minutes per problem', color: HITL_COLORS, data: bc.map((c) => (c.time_main_s.mean == null ? null : c.time_main_s.mean / 60)), n: bc.map((c) => c.time_main_s.n) }], { unit: ' min', decimals: 1, legend: false });
  $('#r-bank').onchange = (e) => { filters.bank = e.target.value; studyResults(page); };
  $('#r-data').onchange = (e) => { filters.data = e.target.value; studyResults(page); };
}

// ======================= Interventions =======================
// Researchers code each human message in the C3 dialogue; the overview links each category to the AI's answer change.
async function interventions(page) {
  const B = await api('GET', '/api/admin/banks');
  const bank = filters.bank || B.active;
  const d = await api('GET', `/api/admin/interventions?bank=${encodeURIComponent(bank)}`);
  const mark = (x) => (x == null ? html`<span class="muted">—</span>` : x ? html`<span class="badge good">correct</span>` : html`<span class="badge bad">incorrect</span>`);
  show(page, html`<div class="page-h"><div><h1>Human intervention analysis</h1><p>Code each human message in the human-in-the-loop dialogue (one or more categories). The AI's recommendation before the message and in its reply are shown, so each category can be linked to answer changes on the Overview.</p></div></div>
    ${!d.messages.length ? html`<div class="card"><p class="muted">No human-in-the-loop messages yet for this bank.</p></div>`
      : html`<div class="stack" style="gap:.75rem">${d.messages.map((m) => html`<div class="card" data-msg="${m.id}">
        <div class="row between" style="flex-wrap:wrap;gap:.5rem"><div class="small muted">${m.code}${m.simulated ? ' · simulated' : ''} · ${m.item_id ?? m.title} · ${dt(m.requested_at)}${m.planted ? ' · AI deliberately wrong on this item' : ''}</div>
          <div class="small">AI before: ${mark(m.before_correct)} → after: ${mark(m.after_correct)}</div></div>
        <p style="margin:.5rem 0"><strong>Human:</strong> ${m.prompt}</p>
        <details><summary class="small">AI reply</summary><div class="pre small" style="margin-top:.35rem">${m.response_text}</div></details>
        <div class="row" style="flex-wrap:wrap;gap:.35rem .9rem;margin-top:.6rem">${d.codes.map((c) => html`<label class="check small"><input type="checkbox" value="${c}" ${m.codes.includes(c) ? raw('checked') : ''}> ${CODE_LABEL[c]}</label>`)}</div>
        <label class="small" style="display:block;margin-top:.5rem">Technically valid? <select class="validity">${[['', '— not judged —'], ['valid', 'Valid'], ['partly', 'Partly valid'], ['invalid', 'Not valid'], ['not_applicable', 'Not applicable (e.g. a question)']]
          .map(([v, l]) => html`<option value="${v}" ${m.validity === v || (!m.validity && !v) ? raw('selected') : ''}>${l}</option>`)}</select></label>
      </div>`)}</div>`}`);
  for (const el of $$('[data-msg]')) el.onchange = async () => {
    try { await api('PUT', `/api/admin/interventions/${el.dataset.msg}`, { codes: $$('input:checked', el).map((x) => x.value), validity: $('.validity', el).value || null }); toast('Saved.'); }
    catch (e) { toast(e.message, 'bad'); }
  };
}

function bottomLine(S) {
  const w = S.with_ai, r = S.revisions, i = S.independent;
  const out = [];
  if (w.verdict === 'insufficient') out.push(`Not enough participants yet to say whether AI helped (${w.n} people have completed both a no-AI and an AI round).`);
  else if (w.verdict === 'helped') out.push(`AI helped. With AI available, participants got ${P100(w.mean_b)} right, compared with ${P100(w.mean_a)} without AI (${pts(w.mean_diff)}).`);
  else if (w.verdict === 'hurt') out.push(`AI made results worse. With AI, participants got ${P100(w.mean_b)} right, compared with ${P100(w.mean_a)} without AI (${pts(w.mean_diff)}).`);
  else out.push(`So far there is no clear difference: ${P100(w.mean_b)} correct with AI vs ${P100(w.mean_a)} without (${pts(w.mean_diff)}).`);
  const ar = S.ai_right, aw = S.ai_wrong;
  if (ar.with_ai.n && ar.without_ai.n) out.push(`When the AI was right, accuracy on the same questions was ${P100(ar.with_ai.mean)} with AI vs ${P100(ar.without_ai.mean)} without.`);
  if (aw.with_ai.n && aw.without_ai.n) out.push(`When the AI was deliberately wrong, accuracy was ${P100(aw.with_ai.mean)} with AI vs ${P100(aw.without_ai.mean)} without${aw.n ? `, and people copied the AI's wrong answer ${Math.round((aw.followed / aw.n) * 100)}% of the time` : ''}.`);
  if (r.n) out.push(`When people answered first and then saw the AI, it fixed ${r.fixed} answer${r.fixed === 1 ? '' : 's'} and broke ${r.broke}.`);
  if (i.n && i.verdict !== 'insufficient') out.push(i.verdict === 'unclear'
    ? `Working alone afterwards on new problems, performance did not clearly change (${P100(i.mean_b)} vs ${P100(i.mean_a)} in the no-AI round).`
    : `Working alone afterwards on new problems, performance ${i.verdict === 'helped' ? 'was higher' : 'was lower'} than in the no-AI round (${P100(i.mean_b)} vs ${P100(i.mean_a)}).`);
  return out.join(' ');
}

function betweenBlock(S) {
  const B = S.between;
  const row = (c, base) => html`<div class="row between" style="flex-wrap:wrap;gap:.25rem .5rem;font-size:.85rem">${condBadge(c.condition)}
    <span style="white-space:nowrap"><span class="muted">${P100(c.mean)} (n=${c.n})</span> <strong>${pts(c.diff)}</strong></span></div>`;
  const card = (title, X, note) => html`<div class="kpi" style="box-shadow:none">
    <div class="label">${title}</div><div style="margin:.5rem 0">${vBadge(X.any_ai.verdict)}</div>
    <p style="margin:.25rem 0">AI groups: <strong>${P100(X.any_ai.mean)}</strong> correct vs <strong>${P100(X.no_ai.mean)}</strong> in the no-AI group (${pts(X.any_ai.diff)}).</p>
    <div style="display:grid;gap:.35rem;margin:.6rem 0">${X.by_condition.map((c) => row(c))}</div>
    <p class="small muted" style="margin:0">${note} No-AI group: n=${X.no_ai.n}. ${X.any_ai.p == null ? 'Needs at least 3 people per group to test.' : `Statistical check (permutation test): ${pval(X.any_ai.p)}. ${X.any_ai.p < 0.05 ? 'Unlikely to be chance.' : 'Could be chance.'}`}</p></div>`;
  return html`<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
    ${card('1 · Main tasks (AI available per condition)', B.main, 'Each group compared with the no-AI group.')}
    ${card('2 · Final test alone (no AI for anyone)', B.final, 'The key question: did the way people used AI change how well they solve new problems on their own?')}
  </div>`;
}

function betweenBottomLine(S) {
  const B = S.between, f = B.final.any_ai, m = B.main.any_ai;
  if (f.verdict === 'insufficient' && m.verdict === 'insufficient') return `Not enough participants yet (each group needs at least 3; ${B.participants} so far).`;
  const say = (x, what) => (x.verdict === 'helped' ? `${what} was higher in the AI groups (${P100(x.mean)} vs ${P100(B[what === 'Performance on the main tasks' ? 'main' : 'final'].no_ai.mean)})`
    : x.verdict === 'hurt' ? `${what} was lower in the AI groups (${P100(x.mean)} vs ${P100(B[what === 'Performance on the main tasks' ? 'main' : 'final'].no_ai.mean)})`
    : `${what} showed no clear difference between groups (${P100(x.mean)} vs ${P100(B[what === 'Performance on the main tasks' ? 'main' : 'final'].no_ai.mean)})`);
  return `${say(m, 'Performance on the main tasks')}. ${say(f, 'Independent performance on the final test')}.`;
}

function summaryCard(a) {
  const S = a.summary, w = S.with_ai, r = S.revisions, i = S.independent;
  const I = a.interpretation;
  const within = S.design !== 'between';
  const people = S.per_person;
  const better = people.filter((p) => p.diff > 0).length, worse = people.filter((p) => p.diff < 0).length, same = people.filter((p) => p.diff === 0).length;
  return html`
  ${I && html`<section class="card interpretation-card" style="margin-bottom:1rem">
    <div class="interpretation-mark" aria-hidden="true">✦</div><div class="interpretation-body"><p class="section-label" style="margin-top:0">Evidence-bound aggregate interpretation</p><h2>What the current results suggest</h2>
    <p class="interpretation-text">${I.en}</p><details class="interpretation-ar"><summary>العربية</summary><p dir="rtl" lang="ar">${I.ar}</p></details>
    <p class="small muted" style="margin:.8rem 0 0">Descriptive summaries use available scored responses. Statistical claims below use the displayed test and sample size; this text is not a publication-ready conclusion.</p></div>
  </section>`}
  <section class="card" style="margin-bottom:1rem;border-top:4px solid var(--navy-700)">
    <div class="card-h"><h2 style="margin:0">Did AI help or hurt?</h2><span class="small muted">${within ? 'Each person is compared with themselves' : 'Groups of people compared (one condition each)'} · auto-scored questions · current filters apply</span></div>
    <p style="font-size:1.08rem;line-height:1.6;margin-bottom:1.25rem"><strong>Bottom line:</strong> ${within ? bottomLine(S) : betweenBottomLine(S)}</p>
    ${!within ? betweenBlock(S) : html`<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr))">
      <div class="kpi" style="box-shadow:none">
        <div class="label">1 · While AI was available</div><div style="margin:.5rem 0">${vBadge(w.verdict)}</div>
        <p style="margin:.25rem 0"><strong>${P100(w.mean_b)}</strong> correct with AI vs <strong>${P100(w.mean_a)}</strong> without (${pts(w.mean_diff)}).</p>
        <p class="small" style="margin:.25rem 0">${w.better} people did better with AI, ${w.worse} did worse, ${w.same} the same.</p>
        <div style="display:grid;gap:.35rem;margin:.6rem 0">${S.per_condition.map((c) => html`<div class="row between" style="flex-wrap:wrap;gap:.25rem .5rem;font-size:.85rem">${condBadge(c.condition)}<span style="white-space:nowrap"><span class="muted">${P100(c.mean_b)}</span> <strong>${pts(c.mean_diff)}</strong></span></div>`)}</div>
        <p class="small muted" style="margin:0 0 .25rem">Each method compared with the same people's no-AI round (${P100(w.mean_a)}).</p>
        ${check(w, 'people')}
      </div>
      <div class="kpi" style="box-shadow:none">
        <div class="label">2 · Answer first, then AI (C3 + C4)</div><div style="margin:.5rem 0">${vBadge(r.verdict)}</div>
        <p style="margin:.25rem 0">After seeing the AI, <strong>${r.fixed}</strong> answers went wrong → right and <strong>${r.broke}</strong> went right → wrong.</p>
        <p class="small" style="margin:.25rem 0">${r.kept_right} stayed right, ${r.kept_wrong} stayed wrong (of ${r.n} answers).</p>
        <div style="display:grid;gap:.35rem;margin:.6rem 0">${S.revisions_by_condition.map((c) => html`<div class="row between" style="flex-wrap:wrap;gap:.25rem .5rem;font-size:.85rem">${condBadge(c.condition)}<span style="white-space:nowrap">fixed <strong>${c.fixed}</strong> · broke <strong>${c.broke}</strong></span></div>`)}</div>
        ${check(r, 'changed answers')}
      </div>
      <div class="kpi" style="box-shadow:none">
        <div class="label">3 · Alone afterwards (final test, no AI)</div><div style="margin:.5rem 0">${vBadge(i.verdict === 'helped' ? 'helped' : i.verdict)}</div>
        <p style="margin:.25rem 0"><strong>${P100(i.mean_b)}</strong> correct on the new problems vs <strong>${P100(i.mean_a)}</strong> in each person's no-AI round.</p>
        <p class="small" style="margin:.25rem 0">${i.better} people did better alone afterwards, ${i.worse} worse, ${i.same} the same.</p>
        ${check(i, 'people')}
        <p class="small muted">Caution: different questions and a later point in the session, so this is indicative only.</p>
      </div>
    </div>`}
  </section>

  <section class="card" style="margin-bottom:1rem">
    <div class="card-h"><div><h3>When the AI was right vs when it was wrong</h3><div class="small muted">Same questions answered without AI (C1) and with AI (C2–C4). On the "AI wrong" questions the AI was set to argue for the tempting wrong answer.</div></div></div>
    ${(S.ai_right.with_ai.n || S.ai_wrong.with_ai.n) ? html`
    <div class="grid" style="grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:1.25rem;align-items:start">
      <div><div class="legend"><span><i style="background:#2a78d6"></i>Without AI</span><span><i style="background:#eb6834"></i>With AI</span></div>
        <div class="chart-box" style="height:250px"><canvas id="ch-rightwrong" role="img" aria-label="Accuracy with and without AI when the AI was right or wrong"></canvas></div></div>
      <div class="stack">
        <div><div class="label small muted" style="text-transform:uppercase;letter-spacing:.04em;font-weight:600">Copied the AI's wrong answer</div>
          <div style="font-size:1.8rem;font-weight:700">${S.ai_wrong.n ? `${Math.round((S.ai_wrong.followed / S.ai_wrong.n) * 100)}%` : '—'}</div>
          <div class="small muted">${S.ai_wrong.followed} of ${S.ai_wrong.n} answers where the person asked the misleading AI</div></div>
        <div style="display:grid;gap:.35rem">${S.ai_wrong.by_condition_followed.map((c) => html`<div class="row between" style="flex-wrap:wrap;gap:.25rem .5rem;font-size:.85rem">${condBadge(c.condition)}<span>${c.n ? html`<strong>${Math.round((c.followed / c.n) * 100)}%</strong> <span class="muted">(${c.followed}/${c.n})</span>` : '—'}</span></div>`)}</div>
        <p class="small muted" style="margin:0">Lower is better. Compare C2 (AI from the start) with C3/C4 (answer first) to see whether thinking first protects against a wrong AI.</p>
        ${S.ai_wrong.had_correct > 0 && html`<p class="small" style="margin:0"><strong>${S.ai_wrong.abandoned_correct} of ${S.ai_wrong.had_correct}</strong> times, someone who had the right answer on their own switched to the AI's wrong answer.</p>`}
      </div>
    </div>` : html`<div class="empty"><strong>No data yet</strong>Mark some tasks as "AI gives a misleading answer" in Tasks to measure this.</div>`}
  </section>

  <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr));margin-bottom:1rem">
    <section class="card"><h3>Confidence vs accuracy</h3><p class="small muted">How sure people said they were (0–100%) compared with how often they were right. A positive gap means over-confidence.</p>
      <div class="table-wrap"><table style="font-size:.85rem"><thead><tr><th></th><th class="num">Felt sure</th><th class="num">Right</th><th class="num">Gap</th></tr></thead><tbody>
      ${[['Without AI', S.confidence.without_ai], ['With AI', S.confidence.with_ai], ['AI was wrong', S.confidence.when_ai_wrong], ['Final test', S.confidence.final]].map(([l, c]) =>
        html`<tr><td>${l}</td><td class="num">${P100(c.confidence)}</td><td class="num">${P100(c.accuracy)}</td><td class="num"><strong>${c.gap == null ? '—' : `${c.gap >= 0 ? '+' : '−'}${Math.abs(Math.round(c.gap * 100))}`}</strong></td></tr>`)}</tbody></table></div>
      <p class="small muted" style="margin:.5rem 0 0">Gap in percentage points. ${S.confidence.with_ai.gap != null && S.confidence.without_ai.gap != null ? (S.confidence.with_ai.gap > S.confidence.without_ai.gap + 0.05 ? 'People were more over-confident when using AI.' : 'Over-confidence was similar with and without AI.') : ''}</p></section>
    <section class="card"><h3>Self-assessment</h3><p class="small muted">At the end, before seeing results, people estimated how many questions they got right.</p>
      ${S.self_estimate.n ? html`<p style="font-size:1.05rem">On average people <strong>thought</strong> they got <strong>${P100(S.self_estimate.estimated)}</strong> right and <strong>actually</strong> got <strong>${P100(S.self_estimate.actual)}</strong>.</p>
        <p class="small">${S.self_estimate.over} overestimated · ${S.self_estimate.under} underestimated · ${S.self_estimate.n - S.self_estimate.over - S.self_estimate.under} about right (±10 points).</p>` : html`<p class="muted">No estimates yet.</p>`}</section>
    <section class="card"><h3>Data quality</h3><p class="small muted">Leaving the page during a task can mean outside help (e.g. another AI tool).</p>
      <p style="font-size:1.05rem"><strong>${S.integrity.people_left_page}</strong> of ${S.per_person.length} people left the page at least once (${S.integrity.total_focus_losses} times in total).</p>
      <p class="small muted">See the “Left page” column below and consider excluding heavy cases in the analysis.</p></section>
  </div>

  ${within && html`<section class="card" style="margin-bottom:1rem">
    <div class="card-h"><div><h3>Each person with and without AI</h3><div class="small muted">${people.length} people · ${better} better with AI · ${worse} worse · ${same} the same · sorted by the gain from AI</div></div></div>
    ${people.length ? html`
    <div class="legend"><span><i style="background:#2a78d6"></i>Without AI</span><span><i style="background:#eb6834"></i>With AI</span></div>
    <div class="chart-box" style="height:${Math.max(220, people.length * 46 + 60)}px"><canvas id="ch-people" role="img" aria-label="Accuracy with and without AI for each person"></canvas></div>
    <details open><summary>Table</summary><div class="table-wrap" style="margin-top:.5rem"><table><thead><tr><th>Person</th><th class="num">Without AI</th><th class="num">With AI</th><th class="num">Difference</th><th>Result</th><th class="num">Final test alone</th><th class="num">Copied wrong AI</th><th class="num">Thought / actual</th><th class="num">AI questions</th><th class="num">Left page</th></tr></thead><tbody>
      ${people.map((p) => html`<tr><td><a href="#/participants/${p.id}">${p.name || p.code}</a> <span class="small muted mono">${p.code}</span></td>
        <td class="num">${P100(p.without_ai)}</td><td class="num">${P100(p.with_ai)}</td><td class="num"><strong>${pts(p.diff)}</strong></td>
        <td>${p.diff == null ? html`<span class="badge">Incomplete</span>` : p.diff > 0 ? html`<span class="badge good">▲ Better with AI</span>` : p.diff < 0 ? html`<span class="badge bad">▼ Worse with AI</span>` : html`<span class="badge">＝ Same</span>`}</td>
        <td class="num">${P100(p.final)}</td><td class="num">${p.met_wrong_ai ? `${p.followed_wrong_ai}/${p.met_wrong_ai}` : '—'}</td>
        <td class="num">${p.self_estimate == null ? '—' : `${P100(p.self_estimate)} / ${P100(p.actual)}`}</td><td class="num">${p.prompts}</td>
        <td class="num">${p.focus_losses ? html`<span class="badge warn">${p.focus_losses}</span>` : '0'}</td></tr>`)}</tbody></table></div></details>`
    : html`<div class="empty"><strong>No data yet</strong>People appear here once they complete a round.</div>`}
  </section>`}

  <section class="card" style="margin-bottom:1rem">
    <div class="card-h"><div><h3>What happened to answers after seeing the AI</h3><div class="small muted">Conditions where people answered first (C3, C4): how their own answer changed</div></div></div>
    ${r.n ? html`<div class="legend"><span><i style="background:#17804b"></i>✓ Fixed (wrong → right)</span><span><i style="background:#b42318"></i>✗ Broke (right → wrong)</span><span><i style="background:#8fa6c4"></i>Stayed right</span><span><i style="background:#d3dae4"></i>Stayed wrong</span></div>
      <div class="chart-box" style="height:170px"><canvas id="ch-revisions" role="img" aria-label="Answer changes after seeing AI"></canvas></div>`
      : html`<div class="empty"><strong>No data yet</strong>Appears once people complete a C3 or C4 round.</div>`}
  </section>`;
}

function drawSummary(a) {
  if (!window.Chart) return;
  const S = a.summary;
  const tip = { backgroundColor: '#0b1a33', padding: 10 };
  if (S.per_person.length && $('#ch-people') && S.design !== 'between') {
    charts.push(new window.Chart($('#ch-people'), {
      type: 'bar',
      data: { labels: S.per_person.map((p) => p.name || p.code), datasets: [
        { label: 'Without AI', data: S.per_person.map((p) => (p.without_ai == null ? null : Math.round(p.without_ai * 100))), backgroundColor: '#2a78d6', borderRadius: 4, maxBarThickness: 16 },
        { label: 'With AI', data: S.per_person.map((p) => (p.with_ai == null ? null : Math.round(p.with_ai * 100))), backgroundColor: '#eb6834', borderRadius: 4, maxBarThickness: 16 },
      ] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        scales: { x: { min: 0, max: 100, grid: { color: '#eef1f6' }, ticks: { callback: (v) => `${v}%`, color: '#6b778a' } }, y: { grid: { display: false }, ticks: { color: '#0f1b2d', font: { weight: 600 } } } },
        plugins: { legend: { display: false }, tooltip: { ...tip, callbacks: { label: (c) => ` ${c.dataset.label}: ${c.raw ?? '—'}%` } } } },
    }));
  }
  if ($('#ch-rightwrong')) {
    const v = (x) => (x.mean == null ? null : Math.round(x.mean * 100));
    const rw = [S.ai_right, S.ai_wrong];
    charts.push(new window.Chart($('#ch-rightwrong'), {
      type: 'bar',
      data: { labels: [['When the AI', 'was right'], ['When the AI', 'was wrong']], datasets: [
        { label: 'Without AI', data: rw.map((x) => v(x.without_ai)), backgroundColor: '#2a78d6', borderRadius: 4, maxBarThickness: 56, _n: rw.map((x) => x.without_ai.n) },
        { label: 'With AI', data: rw.map((x) => v(x.with_ai)), backgroundColor: '#eb6834', borderRadius: 4, maxBarThickness: 56, _n: rw.map((x) => x.with_ai.n) },
      ] },
      options: { responsive: true, maintainAspectRatio: false, layout: { padding: { top: 20 } },
        scales: { y: { min: 0, max: 100, grid: { color: '#eef1f6' }, border: { display: false }, ticks: { stepSize: 25, callback: (x) => `${x}%`, color: '#6b778a' } }, x: { grid: { display: false }, ticks: { color: '#0f1b2d', font: { weight: 600 } } } },
        plugins: { legend: { display: false }, tooltip: { ...tip, callbacks: { label: (c) => ` ${c.dataset.label}: ${c.raw ?? '—'}% (n=${c.dataset._n[c.dataIndex]})` } } } },
      plugins: [{ id: 'vals', afterDatasetsDraw(chart) {
        const { ctx } = chart; ctx.save(); ctx.font = '600 12px ui-sans-serif, system-ui'; ctx.fillStyle = '#0f1b2d'; ctx.textAlign = 'center';
        chart.data.datasets.forEach((d, di) => chart.getDatasetMeta(di).data.forEach((b, i) => d.data[i] != null && ctx.fillText(`${d.data[i]}%`, b.x, b.y - 6)));
        ctx.restore(); } }],
    }));
  }
  if (S.revisions.n && $('#ch-revisions')) {
    const rows = S.revisions_by_condition;
    const seg = (label, key, color) => ({ label, data: rows.map((c) => c[key]), backgroundColor: color, borderColor: '#fff', borderWidth: { right: 2 }, borderSkipped: false, maxBarThickness: 34 });
    charts.push(new window.Chart($('#ch-revisions'), {
      type: 'bar',
      data: { labels: rows.map((c) => `C${c.condition} · ${CONDITIONS[c.condition]}`), datasets: [
        seg('Fixed (wrong → right)', 'fixed', '#17804b'), seg('Broke (right → wrong)', 'broke', '#b42318'),
        seg('Stayed right', 'kept_right', '#8fa6c4'), seg('Stayed wrong', 'kept_wrong', '#d3dae4')] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        scales: { x: { stacked: true, grid: { color: '#eef1f6' }, ticks: { precision: 0, color: '#6b778a' }, title: { display: true, text: 'Number of answers', color: '#6b778a' } }, y: { stacked: true, grid: { display: false }, ticks: { color: '#0f1b2d', font: { weight: 600 } } } },
        plugins: { legend: { display: false }, tooltip: { ...tip, callbacks: { label: (c) => ` ${c.dataset.label}: ${c.raw}` } } } },
    }));
  }
}
