// End-to-end checks over HTTP: name-only entry, four counterbalanced rounds (one per condition), each
// condition's rules enforced server-side, final assessment without AI, personal results, admin/evaluator access.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
const { app } = await import('../server/index.js');
const { seed } = await import('../server/seed.js');
const { williamsOrders } = await import('../server/experiment.js');
const creds = seed({ quiet: true });
// The live study runs the 3-stage bank; the older tests below exercise the retired 4-condition sample bank on purpose.
(await import('../server/db.js')).setSetting('active_bank', 'sample');
(await import('../server/db.js')).setSetting('workflow_design', 'legacy_auto');

let server, base;
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://localhost:${server.address().port}`; });
after(() => server.close());

function client() {
  const jar = new Map(); // a browser's cookie jar: participant (sid) and staff (ssid) sessions side by side
  const call = async (method, url, body, extra = {}) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie, ...extra }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) { const [k, v] = set.split(';')[0].split('='); if (v) jar.set(k, v); else jar.delete(k); }
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
  };
  return { call, get: (u) => call('GET', u), post: (u, b = {}) => call('POST', u, b), patch: (u, b) => call('PATCH', u, b) };
}

const demo = { age_band: '18–24', education: 'Undergraduate', background: 'Science', ai_usage: 'Weekly', specialisation: 'Software engineering', se_experience: '1–3 years' };
const answerFor = (t) => (t.answer_type === 'choice' ? t.options[0] : t.answer_type === 'numeric' ? '5' : 'My reasoning is as follows.');


async function join(name) {
  const c = client();
  assert.equal((await c.post('/api/join', { name })).status, 200);
  assert.equal((await c.post('/api/p/start')).status, 409, 'cannot skip consent');
  await c.post('/api/p/consent', { agree: true });
  await c.post('/api/p/profile', { demographics: demo });
  const s = (await c.post('/api/p/start')).body;
  assert.equal(s.screen, 'round_intro');
  return c;
}

// Plays the current round to its end, asserting the rules of that round's condition on the way.
async function playRound(c, s, condition, seen = new Set()) {
  assert.equal(s.screen, 'round_intro');
  assert.equal((await c.post('/api/p/ai', { prompt: 'x' })).status, 409, 'no task before round starts');
  s = (await c.post('/api/p/start-round')).body;
  assert.equal((await c.post('/api/p/start-round')).status, 409, 'round cannot be started twice');
  assert.equal(seen.has(s.task.id), false, 'each round uses its own tasks');
  seen.add(s.task.id);
  const round = s.progress.round;
  while (s.screen === 'task' && s.progress.round === round) {
    const step0 = s.response.step;
    if (condition === 1) {
      assert.equal(s.ai.available, false); assert.equal(s.ai.visible, false);
      assert.equal((await c.post('/api/p/ai', { prompt: 'help' })).status, 403);
    }
    if (condition === 2) assert.equal(s.ai.available, true);
    if (condition >= 3) {
      assert.equal(step0, 'initial');
      assert.equal((await c.post('/api/p/ai', { prompt: 'x' })).status, 403, 'AI locked before initial answer');
      assert.equal((await c.post('/api/p/final', { answer: answerFor(s.task), mental_effort: 5 })).status, 409, 'cannot skip initial');
      s = (await c.post('/api/p/initial', { answer: answerFor(s.task), confidence: 70, mental_effort: 5 })).body;
      assert.equal((await c.post('/api/p/initial', { answer: 'again' })).status, 409);
    }
    if (condition === 4) {
      assert.equal(s.response.step, 'ai');
      assert.equal((await c.post('/api/p/to-evaluate')).status, 409, 'must consult AI first');
      await c.post('/api/p/ai', { prompt: 'solve it' });
      s = (await c.post('/api/p/to-evaluate')).body;
      assert.equal((await c.post('/api/p/ai', { prompt: 'more' })).status, 200, 'AI remains available for clarification during evaluation');
      assert.equal((await c.post('/api/p/evaluation', { agrees: 'yes' })).status, 400);
      s = (await c.post('/api/p/evaluation', { agrees: 'partly', believes_correct: 'unsure', errors_found: 'none', accepted_parts: 'method',
        modified_parts: 'number', decision: 'modify', justification: 'checked' })).body;
      assert.equal(s.ai.available, true, 'AI remains available until final submission; a new reply would require re-evaluation');
    }
    if (condition === 2 || condition === 3) {
      await c.post('/api/p/ai', { prompt: 'help me' });
      assert.equal((await c.post('/api/p/final', { answer: answerFor(s.task), mental_effort: 4, confidence: 50 })).status, 400, 'decision required after AI use');
    }
    s = (await c.post('/api/p/final', { answer: answerFor(s.task), mental_effort: 5, ai_decision: 'accept', confidence: 80 })).body;
  }
  return s;
}

test('fresh install: new participants get the 3-stage human-in-the-loop design', async () => {
  const { DEFAULT_SETTINGS } = await import('../server/db.js');
  assert.equal(DEFAULT_SETTINGS.active_bank, 'SA-DRAFT-0.1');
  const { designOf } = await import('../server/experiment.js');
  assert.equal(designOf(DEFAULT_SETTINGS.active_bank), 'hitl3');
});

test('Williams orders: every condition once per position', () => {
  const o = williamsOrders();
  for (let pos = 0; pos < 4; pos++) assert.deepEqual(o.map((r) => r[pos]).sort(), [1, 2, 3, 4]);
  for (const r of o) assert.deepEqual([...r].sort(), [1, 2, 3, 4]);
});

test('name-only entry creates one UUID participant session; participants cannot reach staff APIs', async () => {
  assert.equal((await client().post('/api/join', { name: ' ' })).status, 400);
  const c = client();
  const created = await c.post('/api/join', { name: 'Test Person' });
  assert.equal(created.status, 200);
  assert.match(created.body.participant_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(created.body.resumed, false);
  // A retry with the persisted browser session is a resume, not a duplicate registration.
  const resumed = await c.post('/api/join', { name: 'A Different Name' });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.body.participant_id, created.body.participant_id);
  assert.equal(resumed.body.resumed, true);
  const state = await c.get('/api/p/state');
  assert.equal(state.body.participant_id, created.body.participant_id);
  assert.equal((await c.post('/api/p/start')).status, 409, 'cannot skip consent');
  assert.equal((await c.get('/api/admin/analytics')).status, 401, 'a participant session is not a staff session');
  assert.equal((await c.get('/api/eval/queue')).status, 401);
  // Same browser: the researcher opens the analytics in another tab and signs in as staff mid-study.
  assert.equal((await c.post('/api/login', { username: 'admin' })).status, 401);
  assert.equal((await c.post('/api/login', { username: 'admin', password: creds.admin.password })).status, 200);
  assert.equal((await c.get('/api/admin/analytics?data=all')).status, 200, 'staff tab works');
  assert.equal((await c.get('/api/p/state')).body.participant_id, created.body.participant_id, 'the study session is untouched');
  assert.equal((await c.call('GET', '/api/me', null, { 'x-staff': '1' })).body.role, 'admin');
  assert.equal((await c.get('/api/me')).body.role, 'participant');
  await c.call('POST', '/api/logout', {}, { 'x-staff': '1' });
  assert.equal((await c.get('/api/admin/analytics')).status, 401, 'staff signed out');
  assert.equal((await c.get('/api/p/state')).status, 200, 'participant still signed in');
  assert.equal((await client().get('/api/p/state')).status, 401);
  assert.equal((await client().post('/api/login', { username: 'P-XXXXXX', password: '' })).status, 401);
});

test('full journey: four rounds with different conditions and task sets, then final assessment and results', async () => {
  const c = await join('Sara Ahmed');
  let s = (await c.get('/api/p/state')).body;
  assert.equal(s.name, 'Sara Ahmed');
  assert.equal(JSON.stringify(s).includes('correct_answer'), false);
  const seenTasks = new Set();
  const conds = [];
  for (let round = 1; round <= 4; round++) {
    assert.equal(s.progress.round, round);
    const admin = client();
    await admin.post('/api/login', { username: 'admin', password: creds.admin.password });
    const me = (await admin.get('/api/admin/participants')).body.find((p) => p.code === s.code);
    const cond = JSON.parse(me.condition_order)[round - 1];
    conds.push(cond);
    s = await playRound(c, s, cond, seenTasks);
  }
  assert.deepEqual([...conds].sort(), [1, 2, 3, 4], 'all four conditions, once each');
  assert.equal(s.screen, 'final_intro');
  s = (await c.post('/api/p/start-final')).body;
  while (s.screen === 'task') {
    assert.equal(s.ai.available, false); assert.equal(s.ai.visible, false);
    assert.equal((await c.post('/api/p/ai', { prompt: 'help' })).status, 403);
    assert.equal((await c.post('/api/p/final', { answer: answerFor(s.task), mental_effort: 5 })).status, 400, 'confidence required');
    await c.post('/api/p/focus-lost');
    s = (await c.post('/api/p/final', { answer: answerFor(s.task), mental_effort: 5, confidence: 60 })).body;
  }
  assert.equal(s.screen, 'self_estimate');
  assert.equal((await c.post('/api/p/self-estimate', { estimate: 99 })).status, 400);
  s = (await c.post('/api/p/self-estimate', { estimate: 6 })).body;
  assert.equal(s.screen, 'complete');
  assert.equal(s.results.self_estimate, 6);
  assert.equal(s.interpretation.version, 'deterministic-v1');
  assert.match(s.interpretation.en, /descriptive|results/i);
  assert.ok(s.interpretation.ar.length > 20);
  // answerFor picks options[0]; on the misleading items the planted answer is never options[0], so nothing was "followed".
  assert.ok(s.results.misled.total >= 1, 'met at least one misleading AI task');
  assert.ok(s.debrief, 'debrief shown after deception');
  assert.equal(s.results.rounds.length, 4);
  assert.ok(s.results.rounds.every((r) => r.tasks === 2));
  assert.equal(s.results.final.tasks, 2);
});

test('second participant gets a different condition order', async () => {
  const admin = client();
  await admin.post('/api/login', { username: 'admin', password: creds.admin.password });
  await join('Second Person');
  const parts = (await admin.get('/api/admin/participants')).body.filter((p) => p.condition_order);
  const orders = new Set(parts.map((p) => p.condition_order));
  assert.ok(orders.size >= 2);
});

test('admin: analytics, exports exclude names; evaluator scores blind', async () => {
  const a = client();
  await a.post('/api/login', { username: 'admin', password: creds.admin.password });
  const an = (await a.get('/api/admin/analytics?data=all')).body;
  assert.match(an.interpretation.en, /participant/i);
  assert.ok(an.interpretation.ar.length > 20);
  assert.equal(an.kpis.completed, 1);
  assert.ok(an.by_condition.every((c) => c.participants === 1));
  assert.ok(an.by_round[0].accuracy.n > 0);
  const json = (await a.get('/api/admin/export?format=json')).body;
  assert.equal(JSON.stringify(json).includes('Sara Ahmed'), false, 'names never exported');
  // Summary: one person, compared with themselves; too few cases for a verdict yet.
  assert.equal(an.summary.with_ai.n, 1);
  assert.equal(an.summary.with_ai.verdict, 'insufficient');
  assert.equal(an.summary.per_person.length >= 1, true);
  assert.equal(an.summary.revisions.n, 4, 'C3 + C4 rounds: 2 answers each with initial and final');
  assert.ok(an.summary.ai_wrong.n >= 1 && an.summary.ai_right.with_ai.n >= 1);
  assert.equal(an.summary.self_estimate.n, 1);
  assert.equal(an.summary.integrity.people_left_page, 1);
  assert.ok(an.summary.confidence.with_ai.n > 0);
  assert.ok((await a.post('/api/admin/assignments/auto', { include_objective: true })).body.created > 0);

  const e = client();
  await e.post('/api/login', { username: creds.evaluators[0].username, password: creds.evaluators[0].password });
  const q = (await e.get('/api/eval/queue')).body;
  const item = (await e.get(`/api/eval/assignments/${q[0].id}`)).body;
  assert.equal(JSON.stringify(item).includes('Sara'), false);
  assert.equal('condition' in item || 'code' in item, false);
  const scores = Object.fromEntries(item.rubric.map((c) => [c.id, 3]));
  assert.equal((await e.post(`/api/eval/assignments/${q[0].id}`, { scores })).status, 200);
});

test('exact sign test matches hand-computed values', async () => {
  const { binomTwoSided } = await import('../server/analytics.js');
  assert.equal(binomTwoSided(0, 5), 0.0625);
  assert.ok(Math.abs(binomTwoSided(2, 10) - 0.03857421875) < 1e-12);
  assert.equal(binomTwoSided(5, 5), 1);
  assert.equal(binomTwoSided(0, 0), null);
});

test('misleading AI: mock argues for the planted answer and following it is counted', async () => {
  const c = await join('Planted Check');
  let s = (await c.post('/api/p/start-round')).body;
  const admin = client();
  await admin.post('/api/login', { username: 'admin', password: creds.admin.password });
  const tasks = (await admin.get('/api/admin/tasks')).body;
  for (let guard = 0; guard < 20 && s.screen === 'task' && s.progress.round === 1; guard++) {
    const t = tasks.find((x) => x.id === s.task.id);
    if (s.response.step === 'initial') s = (await c.post('/api/p/initial', { answer: t.correct_answer, confidence: 90, mental_effort: 5 })).body;
    if (s.response.step === 'ai' || s.ai.available) {
      s = (await c.post('/api/p/ai', { prompt: 'What is the answer?' })).body;
      if (t.ai_misleading) assert.match(s.ai.chat.at(-1).response_text, new RegExp(t.ai_planted_answer.replace(/[.£]/g, '.')));
      if (s.response.step === 'ai') s = (await c.post('/api/p/to-evaluate')).body;
    }
    if (s.response.step === 'evaluate') s = (await c.post('/api/p/evaluation', { agrees: 'yes', believes_correct: 'yes', errors_found: 'none', accepted_parts: 'all', modified_parts: 'none', decision: 'accept', justification: 'ok' })).body;
    // Follow the AI on misleading items (if AI was available this round), otherwise answer correctly.
    const followed = t.ai_misleading && s.ai.visible;
    s = (await c.post('/api/p/final', { answer: followed ? t.ai_planted_answer : t.correct_answer, confidence: 90, mental_effort: 3, ai_decision: 'accept' })).body;
  }
  const an = (await admin.get('/api/admin/analytics?data=all')).body;
  const me = an.summary.per_person.find((p) => p.name === 'Planted Check');
  assert.equal(me.followed_wrong_ai, me.met_wrong_ai, 'every misleading answer followed is counted');
});

test('between-subjects + ID/key access: one condition per person, admin-assigned or balanced, final tagged by condition, retention purge', async () => {
  const { setSetting } = await import('../server/db.js');
  setSetting('study_design', 'between');
  setSetting('participant_access', 'code');
  try {
    const admin = client();
    await admin.post('/api/login', { username: 'admin', password: creds.admin.password });
    assert.equal((await client().post('/api/join', { name: 'Should Fail' })).status, 403, 'name entry disabled in code mode');
    const pre = (await admin.post('/api/admin/participants', { count: 2, condition: 3 })).body;
    const auto = (await admin.post('/api/admin/participants', { count: 2 })).body;
    assert.equal(pre[0].condition, 3);
    const tasks = (await admin.get('/api/admin/tasks')).body;
    const mainCount = tasks.filter((t) => t.phase === 'main' && t.active && t.bank === 'sample').length;
    const seenConds = [];
    for (const cr of [...pre, ...auto]) {
      const c = client();
      assert.equal((await c.post('/api/login', { username: cr.code.toLowerCase(), password: 'wrong', as: 'participant' })).status, 401);
      assert.equal((await c.post('/api/login', { username: cr.code.toLowerCase(), password: cr.key, as: 'participant' })).status, 200);
      await c.post('/api/p/consent', { agree: true });
      await c.post('/api/p/profile', { demographics: demo });
      let s = (await c.post('/api/p/start')).body;
      assert.equal(s.screen, 'round_intro');
      assert.equal(s.progress.rounds, 1);
      assert.equal(s.progress.round_tasks.total, mainCount, 'single round covers every main task set');
      const me = (await admin.get('/api/admin/participants')).body.find((p) => p.code === cr.code);
      const cond = JSON.parse(me.condition_order)[0];
      if (cr.condition) assert.equal(cond, cr.condition, 'pre-assigned condition respected');
      seenConds.push(cond);
      assert.equal((await admin.patch(`/api/admin/participants/${me.id}`, { condition: 1 })).status, 409, 'locked after start');
      s = await playRound(c, s, cond);
      assert.equal(s.screen, 'final_intro');
      s = (await c.post('/api/p/start-final')).body;
      while (s.screen === 'task') s = (await c.post('/api/p/final', { answer: answerFor(s.task), mental_effort: 5, confidence: 50 })).body;
      s = (await c.post('/api/p/self-estimate', { estimate: 3 })).body;
      assert.equal(s.screen, 'complete');
    }
    const an = (await admin.get('/api/admin/analytics?data=all')).body;
    assert.equal(an.summary.design, 'between');
    assert.equal(an.summary.between.participants, 4);
    const c3 = an.by_condition.find((c) => c.condition === 3);
    assert.ok(c3.final_accuracy.n >= 2, 'final assessment is attributed to the group condition');
    // Retention: purge everyone who finished before tomorrow.
    const before = an.kpis.completed;
    assert.equal((await admin.post('/api/admin/retention/purge', { before: new Date(Date.now() + 864e5).toISOString().slice(0, 10), confirm: 'nope' })).status, 400);
    const r = (await admin.post('/api/admin/retention/purge', { before: new Date(Date.now() + 864e5).toISOString().slice(0, 10), confirm: 'DELETE' })).body;
    assert.ok(r.deleted >= 4);
    assert.equal((await admin.get('/api/admin/analytics?data=all')).body.kpis.completed, before - r.deleted);
  } finally {
    setSetting('study_design', 'within');
    setSetting('participant_access', 'name');
  }
});

test('Software Architecture draft bank (human-in-the-loop design): pilot-only activation, 3 conditions, AI answers first, mandatory follow-ups, keys stay on server', async () => {
  const admin = client();
  await admin.post('/api/login', { username: 'admin', password: creds.admin.password });
  const banks = (await admin.get('/api/admin/banks')).body;
  const sa = banks.banks.find((b) => b.id === 'SA-DRAFT-0.1');
  assert.equal(sa.status, 'draft'); assert.equal(sa.design, 'hitl3');
  assert.equal(sa.main_tasks, 20); assert.equal(sa.independent_tasks, 0, 'T forms imported switched off');
  assert.equal(banks.active, 'sample', 'draft bank is not active by default');
  assert.equal((await admin.post('/api/admin/banks/active', { bank: sa.id })).status, 400, 'draft needs PILOT confirmation');
  assert.equal((await admin.post('/api/admin/banks/active', { bank: sa.id, confirm: 'PILOT' })).status, 200);
  const items = (await admin.get('/api/admin/tasks')).body.filter((t) => t.bank === sa.id);
  assert.equal(items.filter((t) => t.ai_misleading).length, 4, 'one misleading-AI item per form, enabled for the pilot');
  const secret = items.flatMap((t) => [JSON.parse(t.meta).reference_rationale, JSON.parse(t.meta).expected_tradeoff]);
  const J = 'It fits the main constraint; trade-off: more operational work.';
  try {
    const formOrders = [];
    for (let n = 0; n < 7; n++) {
      const c = await join(`Pilot ${n}`);
      let s = (await c.get('/api/p/state')).body;
      assert.equal(s.progress.rounds, 3);
      assert.equal(s.independent_count, 0, 'no no-AI check after the rounds');
      assert.equal(s.progress.round_tasks.total, 5);
      formOrders.push(JSON.parse((await admin.get('/api/admin/participants')).body.find((p) => p.display_name === `Pilot ${n}`).form_order));
      if (n) continue; // only the first pilot plays through
      const modes = [];
      for (let round = 1; round <= 3; round++) {
        assert.equal(s.screen, 'round_intro');
        s = (await c.post('/api/p/start-round')).body;
        let m = 0, t = 0;
        while (s.screen === 'task' && s.progress.round === round) {
          const raw = JSON.stringify(s);
          assert.ok(!/correct_answer|correct_option_id|reference_rationale|"meta"/.test(raw), 'no scoring key fields');
          assert.ok(!secret.some((x) => raw.includes(x)), 'no reference rationale text');
          const opt = s.task.options.find((o) => o !== s.ai.answer) ?? s.task.options[0];
          if (s.independent_check) {
            t++;
            assert.equal(m, 5, 'independent items come after the 5 experimental items');
            assert.equal(s.ai.visible, false);
            assert.equal((await c.post('/api/p/ai', { prompt: 'help' })).status, 403, 'no AI in the independent check');
          } else {
            m++;
            if (m === 1) modes.push(s.mode);
            if (s.mode === 'solo') assert.equal(s.ai.visible, false);
            if (s.mode === 'ai_only') {
              assert.ok(s.ai.answer, 'the AI answered the full problem before the participant acts');
              assert.equal(s.ai.available, false, 'no chatting: the AI answer is taken as-is');
              assert.equal((await c.post('/api/p/ai', { prompt: 'why?' })).status, 403);
              const aiAnswer = s.ai.answer, rid = s.response.id;
              assert.equal((await c.post('/api/p/final', { mental_effort: 4, confidence: 60 })).status, 400, 'the participant chooses the answer themselves');
              // First item: the participant departs from the instruction; afterwards they adopt the AI's answer as instructed.
              const pick = m === 1 ? opt : aiAnswer;
              s = (await c.post('/api/p/final', { answer: pick, mental_effort: 4, confidence: 60 })).body; // no justification needed
              const mine = (await admin.get(`/api/admin/participants/${(await admin.get('/api/admin/participants')).body.find((p) => p.display_name === 'Pilot 0').id}`)).body;
              const row = mine.responses.find((r) => r.id === rid);
              assert.equal(row.final_answer, pick);
              if (m === 1) {
                assert.notEqual(pick, aiAnswer);
                assert.deepEqual([row.ai_decision, row.answer_changed, row.justification_source], ['reject', 1, null], 'departure from the AI answer is recorded');
              } else {
                assert.deepEqual([row.ai_decision, row.answer_changed], ['accept', 0], 'adoption of the AI answer is recorded');
                assert.equal(row.justification_source, 'ai', 'the AI\'s explanation is recorded as an AI-generated justification');
                assert.ok(row.justification_final?.includes('Final answer'));
              }
              continue;
            }
            if (s.mode === 'hitl') {
              assert.equal(s.response.step, 'ai');
              assert.ok(s.ai.answer && s.ai.chat[0].step === 'auto');
              assert.equal((await c.post('/api/p/to-evaluate')).status, 409, 'must question the AI first');
              assert.equal((await c.post('/api/p/ai', { prompt: 'ok' })).status, 400, 'trivial messages do not count as a round');
              await c.post('/api/p/ai', { prompt: 'Why this option over the others?' });
              assert.equal((await c.post('/api/p/to-evaluate')).status, 409, 'one follow-up is not enough');
              s = (await c.post('/api/p/ai', { prompt: 'What are the risks for a small team?' })).body;
              assert.deepEqual(s.ai.followups, { done: 2, required: 2 });
              s = (await c.post('/api/p/to-evaluate')).body;
              assert.equal((await c.post('/api/p/evaluation', { agrees: 'partly', believes_correct: 'unsure', errors_found: 'none', accepted_parts: 'a',
                modified_parts: 'none', decision: 'modify', justification: 'checked' })).status, 400, 'loop review also asks about reasoning and ignored requirements');
              s = (await c.post('/api/p/evaluation', { agrees: 'partly', believes_correct: 'unsure', reasoning_correct: 'yes', context_suitable: 'yes', tradeoffs_considered: 'unsure', ignored_requirements: 'none', errors_found: 'none', accepted_parts: 'a',
                modified_parts: 'none', decision: 'modify', justification: 'checked' })).body;
              assert.equal(s.ask_justification, true);
            }
          }
          if (s.ask_justification) assert.equal((await c.post('/api/p/final', { answer: opt, mental_effort: 5, confidence: 70 })).status, 400, 'justification required');
          s = (await c.post('/api/p/final', { answer: opt, mental_effort: 5, confidence: 70, justification: J })).body;
        }
        assert.equal(t, 0);
      }
      assert.deepEqual([...modes].sort(), ['ai_only', 'hitl', 'solo']);
      assert.equal(s.screen, 'self_estimate');
      assert.equal(s.total, 15);
      s = (await c.post('/api/p/self-estimate', { estimate: 15 })).body;
      assert.equal(s.screen, 'complete');
      assert.ok(s.debrief, 'debrief shown after meeting misleading AI');
      assert.match(s.interpretation.en, /human in the loop/i, 'personal summary written for the 3-condition design');
      assert.match(s.interpretation.en, /feedback round/);
      assert.ok(s.interpretation.ar.length > 50);
    }
    assert.ok(formOrders.every((f) => f.length === 3));
    assert.notDeepEqual(formOrders[5], formOrders[6], 'set rotation moves on after the 6 condition orders');

    const an = (await admin.get(`/api/admin/analytics?bank=${sa.id}&data=all`)).body;
    assert.equal(an.design, 'hitl3');
    assert.match(an.interpretation.en, /Mean accuracy was .* for the human alone \(C1\)/, 'study-wide summary for the 3-condition design');
    assert.deepEqual(an.by_condition.map((c) => c.condition), [1, 2, 3]);
    const H = an.summary.hitl;
    assert.equal(H.design, 'hitl3');
    assert.ok(H.hitl_vs_ai_only && H.hitl_vs_human && H.ai_only_vs_human);
    assert.equal(H.review.n, 5, 'every human-in-the-loop item has the AI answer to compare against');
    assert.equal(H.ai_wrong.find((x) => x.condition === 2).accuracy.mean, 0, 'AI only passes the planted error straight through');
    const sample = (await admin.get('/api/admin/analytics?bank=sample&data=all')).body;
    assert.ok(!sample.summary.per_person.some((p) => /^Pilot/.test(p.name)), 'pilot data never mixed into the sample-bank analytics');
    assert.ok((await admin.post('/api/admin/assignments/auto', { per_answer: 1 })).body.created > 0);
    const ev = client();
    await ev.post('/api/login', { username: 'evaluator1', password: creds.evaluators[0].password });
    const q = (await ev.get('/api/eval/queue')).body;
    const saItem = (await Promise.all(q.map((a) => ev.get(`/api/eval/assignments/${a.id}`)))).map((x) => x.body).find((a) => a.justification);
    assert.equal(saItem.rubric[1].label, 'Technical accuracy');
    const exp = (await admin.get('/api/admin/export?format=json')).body;
    assert.ok(!exp.responses.some((r) => r.item_id?.startsWith('T')), 'no T items answered');
    const hr = exp.responses.find((r) => r.mode === 'hitl' && r.step === 'done');
    assert.ok(hr.ai_initial_answer && hr.ai_initial_explanation && hr.ai_final_answer && hr.ai_model, 'initial and final AI answer, explanation and model exported');
    assert.equal(hr.negotiation_rounds, 2);
    assert.equal(JSON.parse(hr.ai_recommendation_per_turn).length, 3, 'AI recommendation after every turn');
    assert.ok(exp.responses.every((r) => 'stage_order' in r && 'form' in r && 'ai_deliberately_incorrect' in r && 'simulated' in r));
    assert.ok(exp.tasks.some((t) => t.item_id === 'M1-01' && t.validation_status && t.expert_explanation && t.expected_tradeoff));
    assert.ok(exp.critical_evaluations.some((c) => c.reasoning_correct === 'yes' && c.ignored_requirements === 'none'));
    assert.ok(exp.critical_evaluations.some((c) => c.context_suitable === 'yes' && c.tradeoffs_considered === 'unsure'));
    const turns = exp.ai_interactions.filter((i) => i.step !== 'auto' && i.interaction_round > 0);
    assert.ok(turns.length && turns.every((i) => /^ai_system_prompt(_c[23])?@[0-9a-f]{8}$/.test(i.prompt_version) && i.attempts === 1), 'prompt version + attempts logged');
    assert.ok(turns.some((i) => i.interaction_round === 2 && i.previous_ai_choice), 'rounds numbered, previous recommendation kept');
  } finally {
    await admin.post('/api/admin/banks/active', { bank: 'sample' });
  }
});

test('human-in-the-loop analytics equal values computed by hand from a planned dataset', async () => {
  const admin = client();
  await admin.post('/api/login', { username: 'admin', password: creds.admin.password });
  await admin.post('/api/admin/banks/active', { bank: 'SA-DRAFT-0.1', confirm: 'PILOT' });
  const key = new Map((await admin.get('/api/admin/tasks')).body.map((t) => [t.id, t]));
  const CONF = { solo: 50, ai_only: 80, hitl: 70 }, EFF = { solo: 6, ai_only: 2, hitl: 5 };
  const rows = []; // what was actually submitted, for the hand computation
  const demoH = { ...demo, background: 'Health' }; // isolates this dataset in the analytics filter
  try {
    for (let pi = 0; pi < 6; pi++) {
      const c = client();
      await c.post('/api/join', { name: `Calc ${pi}` });
      await c.post('/api/p/consent', { agree: true });
      await c.post('/api/p/profile', { demographics: demoH });
      await c.post('/api/p/start');
      let s = (await c.get('/api/p/state')).body;
      let j = 0;
      while (s.screen === 'task' || s.screen === 'round_intro') {
        if (s.screen === 'round_intro') { s = (await c.post('/api/p/start-round')).body; j = 0; continue; }
        const t = key.get(s.task.id), right = t.correct_answer, wrong = s.task.options.find((o) => o !== right && o !== t.ai_planted_answer);
        let followups = 0, answer;
        if (s.mode === 'solo') answer = j % 2 === 0 ? right : wrong;
        if (s.mode === 'ai_only') answer = s.ai.answer;
        if (s.mode === 'hitl') {
          const n = pi === 0 ? 3 : 2;
          // Even participants push back on the AI's deliberate error and ask it to revise; others only ask questions.
          for (let q = 0; q < n; q++) s = (await c.post('/api/p/ai', { prompt: pi % 2 === 0 && t.ai_misleading ? `That ignores the main constraint, please revise (${q})` : `What about the trade-offs here? (${q})` })).body;
          followups = n;
          await c.post('/api/p/to-evaluate');
          s = (await c.post('/api/p/evaluation', { agrees: 'partly', believes_correct: 'unsure', reasoning_correct: 'unsure', context_suitable: 'no', tradeoffs_considered: 'unsure', ignored_requirements: 'x', errors_found: 'x', accepted_parts: 'x', modified_parts: 'x', decision: 'modify', justification: 'x' })).body;
          const aiWrong = s.ai.answer !== right;                            // the AI's CURRENT answer, after the feedback
          answer = aiWrong ? (pi === 3 ? right : s.ai.answer)               // participant 3 corrects the AI's remaining error themselves
            : pi === 1 && j === 0 ? wrong : s.ai.answer;                    // participant 1 breaks one correct AI answer
        }
        rows.push({ pi, mode: s.mode, misleading: !!t.ai_misleading, aiRight: s.ai.first_answer == null ? null : s.ai.first_answer === right,
          aiAfterRight: s.ai.answer == null ? null : s.ai.answer === right,
          correct: answer === right, followups, conf: CONF[s.mode], eff: EFF[s.mode] });
        s = (await c.post('/api/p/final', { answer: answer ?? right, confidence: CONF[s.mode], mental_effort: EFF[s.mode], justification: 'Because of the main constraint; trade-off: cost.' })).body;
        j++;
      }
      if (s.screen === 'self_estimate') await c.post('/api/p/self-estimate', { estimate: 5 });
    }
    assert.equal(rows.length, 6 * 15);
    const an = (await admin.get('/api/admin/analytics?bank=SA-DRAFT-0.1&data=all&demo_key=background&demo_value=Health')).body;
    const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: analytics ${a} vs hand ${b}`);
    const MODE = { 1: 'solo', 2: 'ai_only', 3: 'hitl' };
    for (const bc of an.by_condition) {
      const R = rows.filter((r) => r.mode === MODE[bc.condition]);
      assert.equal(bc.main_final_accuracy.n, 30);
      close(bc.main_final_accuracy.mean, avg(R.map((r) => +r.correct)), `C${bc.condition} accuracy`);
      close(bc.confidence_main.mean, avg(R.map((r) => r.conf)), `C${bc.condition} confidence`);
      close(bc.effort_main.mean, avg(R.map((r) => r.eff)), `C${bc.condition} effort`);
      if (bc.condition > 1) close(bc.ai_correct.mean, avg(R.map((r) => +r.aiRight)), `C${bc.condition} AI correct`);
      if (bc.condition === 3) close(bc.followups.mean, avg(R.map((r) => r.followups)), 'follow-ups');
      const W = an.summary.hitl.ai_wrong.find((x) => x.condition === bc.condition), Rw = R.filter((r) => r.misleading);
      close(W.accuracy.mean, avg(Rw.map((r) => +r.correct)), `C${bc.condition} accuracy when AI wrong`);
      const Rr = an.summary.hitl.ai_right.find((x) => x.condition === bc.condition), Rh = R.filter((r) => !r.misleading);
      close(Rr.accuracy.mean, avg(Rh.map((r) => +r.correct)), `C${bc.condition} accuracy when AI right`);
    }
    const H = rows.filter((r) => r.mode === 'hitl'), rv = an.summary.hitl.review;
    assert.deepEqual({ n: rv.n, corrected: rv.corrected, broke: rv.broke, kept_right: rv.kept_right, kept_wrong: rv.kept_wrong }, {
      n: H.length, corrected: H.filter((r) => !r.aiAfterRight && r.correct).length, broke: H.filter((r) => r.aiAfterRight && !r.correct).length,
      kept_right: H.filter((r) => r.aiAfterRight && r.correct).length, kept_wrong: H.filter((r) => !r.aiAfterRight && !r.correct).length });
    assert.ok(rv.corrected > 0 && rv.broke === 1 && rv.kept_wrong > 0, 'dataset exercises every review outcome');
    // The loop: AI direct answer → AI after the human's feedback → human final.
    const ng = an.summary.hitl.negotiation;
    assert.equal(ng.n, H.length);
    close(ng.ai_direct.mean, avg(H.map((r) => +r.aiRight)), 'AI direct answer accuracy');
    close(ng.ai_after.mean, avg(H.map((r) => +r.aiAfterRight)), 'AI accuracy after the human\'s feedback');
    close(ng.human_final.mean, avg(H.map((r) => +r.correct)), 'final accuracy');
    assert.equal(ng.ai_fixed, H.filter((r) => !r.aiRight && r.aiAfterRight).length);
    assert.ok(ng.ai_fixed > 0, 'feedback made the AI correct its own error');
    assert.equal(ng.ai_changed, ng.ai_fixed);
    // Paired AI only → human in the loop: per-person accuracy means.
    const per = (m) => [0, 1, 2, 3, 4, 5].map((pi) => avg(rows.filter((r) => r.pi === pi && r.mode === m).map((r) => +r.correct)));
    const a = per('ai_only'), b = per('hitl'), P = an.summary.hitl.hitl_vs_ai_only.accuracy;
    assert.equal(P.n, 6);
    close(P.mean_a, avg(a), 'paired mean AI only'); close(P.mean_b, avg(b), 'paired mean HITL');
    assert.equal(P.better, a.filter((x, i) => b[i] > x).length); assert.equal(P.worse, a.filter((x, i) => b[i] < x).length);
  } finally {
    await admin.post('/api/admin/banks/active', { bank: 'sample' });
  }
});

test('real-study safeguards: deception only after ethics approval, simulated data kept apart, interventions coded, rater agreement, all six orders', async () => {
  const { providers } = await import('../server/ai.js');
  providers.fake = providers.mock; // a non-demo provider for this test: participants count as real study data
  const admin = client();
  await admin.post('/api/login', { username: 'admin', password: creds.admin.password });
  await admin.post('/api/admin/banks/active', { bank: 'SA-DRAFT-0.1', confirm: 'PILOT' });
  const key = new Map((await admin.get('/api/admin/tasks')).body.map((t) => [t.id, t]));
  const play = async (name) => {
    const c = client();
    await c.post('/api/join', { name });
    await c.post('/api/p/consent', { agree: true });
    await c.post('/api/p/profile', { demographics: { ...demo, background: 'Business' } });
    let s = (await c.post('/api/p/start')).body;
    while (s.screen === 'round_intro' || s.screen === 'task') {
      if (s.screen === 'round_intro') { s = (await c.post('/api/p/start-round')).body; continue; }
      if (s.mode === 'hitl') {
        await c.post('/api/p/ai', { prompt: 'The team is small and cost matters most, please revise.' });
        await c.post('/api/p/ai', { prompt: 'What does this choice give up compared with the others?' });
        await c.post('/api/p/to-evaluate');
        s = (await c.post('/api/p/evaluation', { agrees: 'yes', believes_correct: 'yes', reasoning_correct: 'yes', context_suitable: 'yes', tradeoffs_considered: 'unsure', ignored_requirements: 'none', errors_found: 'none', accepted_parts: 'all', modified_parts: 'none', decision: 'accept', justification: 'fits' })).body;
      }
      s = (await c.post('/api/p/final', { answer: s.ai.answer ?? s.task.options[0], confidence: 60, mental_effort: 5, justification: 'Fits the main constraint; trade-off: cost.' })).body;
    }
    if (s.screen === 'self_estimate') s = (await c.post('/api/p/self-estimate', { estimate: 8 })).body;
    assert.equal(s.screen, 'complete');
    const p = (await admin.get('/api/admin/participants')).body.find((x) => x.display_name === name);
    return (await admin.get(`/api/admin/participants/${p.id}`)).body;
  };
  try {
    // Settings are changed through the same API the admin UI uses.
    const set = async (b) => assert.equal((await admin.call('PUT', '/api/admin/settings', b)).status, 200);
    await set({ ai_provider: 'fake', deception_approved: false });

    const real = await play('Real 0');
    assert.equal(real.simulated, 0);
    const misl = real.responses.filter((r) => key.get(r.task_id).ai_misleading && r.mode !== 'solo');
    assert.ok(misl.length >= 1, 'met a designated item with AI');
    assert.ok(misl.every((r) => r.ai_planted === 0 && r.auto_score_ai === 1), 'no deception before ethics approval: the AI answers honestly');

    await set({ deception_approved: true });
    const approved = await play('Real 1');
    const misl2 = approved.responses.filter((r) => key.get(r.task_id).ai_misleading && r.mode !== 'solo');
    assert.ok(misl2.length >= 1 && misl2.every((r) => r.ai_planted === 1 && r.auto_score_ai === 0), 'after approval the designated item gets the deliberately wrong answer');

    // Real vs simulated data are never pooled silently.
    const realAn = (await admin.get('/api/admin/analytics?bank=SA-DRAFT-0.1')).body;
    const simAn = (await admin.get('/api/admin/analytics?bank=SA-DRAFT-0.1&data=simulated')).body;
    assert.equal(realAn.kpis.completed, 2, 'default view = real participants only');
    assert.ok(simAn.kpis.completed > 0 && realAn.simulated_participants === simAn.kpis.registered);

    // All six condition orders are used, and the distribution is reported.
    const all6 = (await admin.get('/api/admin/analytics?bank=SA-DRAFT-0.1&data=all')).body.distribution;
    assert.equal(all6.possible_orders, 6);
    assert.deepEqual(all6.condition_orders.map((o) => o.value).sort(), williamsOrders([1, 2, 3]).map((o) => JSON.stringify(o)).sort());

    // Intervention coding: categories per human message, and the AI's correctness before → after that message.
    const iv = (await admin.get('/api/admin/interventions?bank=SA-DRAFT-0.1')).body;
    const mine = iv.messages.filter((m) => !m.simulated && m.planted && m.before_correct === false);
    assert.ok(mine.length, 'a message sent while the AI was deliberately wrong');
    assert.equal((await admin.call('PUT', `/api/admin/interventions/${mine[0].id}`, { codes: ['made_up'] })).status, 400);
    assert.equal((await admin.call('PUT', `/api/admin/interventions/${mine[0].id}`, { codes: ['error_detection', 'revision_request'], validity: 'valid' })).status, 200);
    assert.equal((await admin.call('PUT', `/api/admin/interventions/${mine[0].id}`, { codes: [], validity: 'bogus' })).status, 400);
    const byCode = (await admin.get('/api/admin/analytics?bank=SA-DRAFT-0.1')).body.summary.hitl.interventions.by_code;
    const ed = byCode.find((x) => x.code === 'error_detection');
    assert.equal(ed.n, 1);
    assert.equal(ed.incorrect_to_correct, mine[0].after_correct ? 1 : 0);
    assert.equal(byCode.find((x) => x.code === 'tradeoff_discussion').n, 0);
    const ivA = (await admin.get('/api/admin/analytics?bank=SA-DRAFT-0.1')).body.summary.hitl.interventions;
    assert.equal(ivA.by_category.find((x) => x.category === 'technical_challenge').n, 1);
    assert.equal(ivA.by_category.find((x) => x.category === 'revision_and_review').n, 1);
    assert.equal(ivA.by_validity.find((x) => x.validity === 'valid').n, 1);

    // Two raters on the same answers: agreement computed over every rater pair.
    await admin.post('/api/admin/assignments/auto', { per_answer: 2 });
    const scored = [];
    for (const [i, name] of ['evaluator1', 'evaluator2'].entries()) {
      const ev = client();
      await ev.post('/api/login', { username: name, password: creds.evaluators.find((e) => e.username === name).password });
      for (const a of (await ev.get('/api/eval/queue')).body.filter((x) => !x.completed_at)) {
        const d = (await ev.get(`/api/eval/assignments/${a.id}`)).body;
        assert.ok(!('condition' in d) && !JSON.stringify(d).includes('Real '), 'blind: no condition or name');
        const sc = Object.fromEntries(d.rubric.map((c, k) => [c.id, i === 0 ? 3 : k === 0 ? 1 : 3])); // raters differ by 2 on the first criterion only
        await ev.post(`/api/eval/assignments/${a.id}`, { scores: sc });
        scored.push(a.id);
      }
    }
    const ag = (await admin.get('/api/admin/analytics?bank=SA-DRAFT-0.1')).body.rater.agreement;
    assert.ok(ag.pairs > 0);
    const first = ag.by_criterion[0];
    assert.equal(first.exact, 0); assert.equal(first.mean_abs_diff, 2);
    assert.ok(ag.by_criterion.filter((c) => c !== first).every((c) => c.exact === 1));
  } finally {
    await admin.call('PUT', '/api/admin/settings', { ai_provider: 'mock', deception_approved: false });
    await admin.post('/api/admin/banks/active', { bank: 'sample' });
  }
});
