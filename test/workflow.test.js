// End-to-end checks over HTTP: name-only entry, four counterbalanced rounds (one per condition), each
// condition's rules enforced server-side, final assessment without AI, personal results, admin/evaluator access.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
const { app } = await import('../server/index.js');
const { seed } = await import('../server/seed.js');
const { williamsOrders } = await import('../server/experiment.js');
const creds = seed({ quiet: true });

let server, base;
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://localhost:${server.address().port}`; });
after(() => server.close());

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
  };
  return { get: (u) => call('GET', u), post: (u, b = {}) => call('POST', u, b), patch: (u, b) => call('PATCH', u, b) };
}

const demo = { age_band: '18–24', education: 'Undergraduate', background: 'Science', ai_usage: 'Weekly' };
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
      s = (await c.post('/api/p/initial', { answer: answerFor(s.task), confidence: 70 })).body;
      assert.equal((await c.post('/api/p/initial', { answer: 'again' })).status, 409);
    }
    if (condition === 4) {
      assert.equal(s.response.step, 'ai');
      assert.equal((await c.post('/api/p/to-evaluate')).status, 409, 'must consult AI first');
      await c.post('/api/p/ai', { prompt: 'solve it' });
      s = (await c.post('/api/p/to-evaluate')).body;
      assert.equal((await c.post('/api/p/ai', { prompt: 'more' })).status, 403, 'AI locked during evaluation');
      assert.equal((await c.post('/api/p/evaluation', { agrees: 'yes' })).status, 400);
      s = (await c.post('/api/p/evaluation', { agrees: 'partly', believes_correct: 'unsure', errors_found: 'none', accepted_parts: 'method',
        modified_parts: 'number', decision: 'modify', justification: 'checked' })).body;
      assert.equal((await c.post('/api/p/ai', { prompt: 'more' })).status, 403, 'AI locked after evaluation');
    }
    if (condition === 2 || condition === 3) {
      await c.post('/api/p/ai', { prompt: 'help me' });
      assert.equal((await c.post('/api/p/final', { answer: answerFor(s.task), mental_effort: 4, confidence: 50 })).status, 400, 'decision required after AI use');
    }
    s = (await c.post('/api/p/final', { answer: answerFor(s.task), mental_effort: 5, ai_decision: 'accept', confidence: 80 })).body;
  }
  return s;
}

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
  assert.equal((await c.get('/api/admin/analytics')).status, 403);
  assert.equal((await c.get('/api/eval/queue')).status, 403);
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
  const an = (await a.get('/api/admin/analytics')).body;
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
    if (s.response.step === 'initial') s = (await c.post('/api/p/initial', { answer: t.correct_answer, confidence: 90 })).body;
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
  const an = (await admin.get('/api/admin/analytics')).body;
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
    const mainCount = tasks.filter((t) => t.phase === 'main' && t.active).length;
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
    const an = (await admin.get('/api/admin/analytics')).body;
    assert.equal(an.summary.design, 'between');
    assert.equal(an.summary.between.participants, 4);
    const c3 = an.by_condition.find((c) => c.condition === 3);
    assert.ok(c3.final_accuracy.n >= 2, 'final assessment is attributed to the group condition');
    // Retention: purge everyone who finished before tomorrow.
    const before = an.kpis.completed;
    assert.equal((await admin.post('/api/admin/retention/purge', { before: new Date(Date.now() + 864e5).toISOString().slice(0, 10), confirm: 'nope' })).status, 400);
    const r = (await admin.post('/api/admin/retention/purge', { before: new Date(Date.now() + 864e5).toISOString().slice(0, 10), confirm: 'DELETE' })).body;
    assert.ok(r.deleted >= 4);
    assert.equal((await admin.get('/api/admin/analytics')).body.kpis.completed, before - r.deleted);
  } finally {
    setSetting('study_design', 'within');
    setSetting('participant_access', 'name');
  }
});
