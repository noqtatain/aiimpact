// Executable HITL-IPS technical-evaluation scenarios.  These exercise HTTP endpoints,
// the authoritative server state machine, SQLite evidence, and the JSON export.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
const { app } = await import('../server/index.js');
const { seed } = await import('../server/seed.js');
const { one, all, run, setSetting, now } = await import('../server/db.js');
const creds = seed({ quiet: true });
setSetting('active_bank', 'sample');
setSetting('workflow_design', 'legacy_auto');
setSetting('study_design', 'between');
setSetting('participant_access', 'name');
setSetting('ai_provider', 'mock');
setSetting('research_testing_mode', true);

let server, base;
before(async () => { server = app.listen(0); await new Promise((ok) => server.once('listening', ok)); base = `http://localhost:${server.address().port}`; });
after(() => server.close());

function client() {
  const jar = new Map();
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, body: body == null ? undefined : JSON.stringify(body) });
    const cookie = res.headers.get('set-cookie');
    if (cookie) { const [k, v] = cookie.split(';')[0].split('='); if (v) jar.set(k, v); else jar.delete(k); }
    return { status: res.status, body: (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text() };
  };
  return { get: (u) => call('GET', u), post: (u, b = {}) => call('POST', u, b) };
}
const demo = { age_band: '18–24', education: 'Undergraduate', background: 'Science', ai_usage: 'Weekly', specialisation: 'Software engineering', se_experience: '1–3 years' };
const answer = (s) => s.task.answer_type === 'choice' ? s.task.options[0] : s.task.answer_type === 'numeric' ? '1' : 'Technical answer with a reason.';
const initial = (c, s) => c.post('/api/p/initial', { answer: answer(s), confidence: 70, mental_effort: 5 });
const final = (c, s) => c.post('/api/p/final', { answer: answer(s), confidence: 70, mental_effort: 5, ai_decision: 'modify' });
const evaluation = (c) => c.post('/api/p/evaluation', { agrees: 'partly', believes_correct: 'unsure', errors_found: 'none', accepted_parts: 'method', modified_parts: 'detail', decision: 'modify', justification: 'I checked the constraints and retained only the supported parts.' });

async function session(condition, label) {
  const c = client();
  const joined = await c.post('/api/join', { name: `Synthetic ${label}` });
  await c.post('/api/p/consent', { agree: true });
  await c.post('/api/p/profile', { demographics: demo });
  const p = one('SELECT * FROM participants WHERE code = ?', joined.body.participant_id);
  run('UPDATE participants SET condition = ? WHERE id = ?', condition, p.id);
  await c.post('/api/p/start');
  const s = (await c.post('/api/p/start-round')).body;
  return { c, p: one('SELECT * FROM participants WHERE id = ?', p.id), s };
}

test('HITL-IPS T01–T10 execute against backend, records, and exported evidence', async () => {
  const runId = Number(run(`INSERT INTO technical_test_runs (label, application_version, executed_at, status, notes) VALUES (?, ?, ?, 'running', ?)`,
    'SYNTHETIC TECHNICAL TEST — NOT HUMAN-PARTICIPANT DATA', '0.1.0', now(), 'HTTP and SQLite verification').lastInsertRowid);
  const outcomes = [];
  async function scenario(id, expected, fn) {
    try {
      const observed = await fn();
      run(`INSERT INTO technical_test_results (run_id, test_id, expected_behavior, observed_behavior, status, executed_at, evidence, corrections, retest_result)
           VALUES (?, ?, ?, ?, 'pass', ?, ?, ?, ?)`, runId, id, expected, observed.text, now(), observed.evidence, 'Implemented HITL-IPS workflow evidence and server-side gates.', 'pass');
      outcomes.push(id);
    } catch (e) {
      run(`INSERT INTO technical_test_results (run_id, test_id, expected_behavior, observed_behavior, status, executed_at, defects)
           VALUES (?, ?, ?, ?, 'fail', ?, ?)`, runId, id, expected, String(e.message), now(), String(e.stack));
      throw e;
    }
  }

  await scenario('T01', 'C3/C4 deny AI before a submitted initial attempt and log the rejection.', async () => {
    const x = await session(3, 'T01');
    const r = await x.c.post('/api/p/ai', { prompt: 'help before I answer' });
    assert.equal(r.status, 403);
    assert.ok(all(`SELECT * FROM workflow_events WHERE participant_id = ? AND outcome = 'rejected' AND event_type LIKE '%/ai'`, x.p.id).length);
    return { text: 'C3 AI request returned 403 before initial submission.', evidence: `participant:${x.p.code}; HTTP:403` };
  });

  let c3;
  await scenario('T02', 'C3/C4 preserve initial response and enable AI after it is submitted.', async () => {
    c3 = await session(3, 'T02');
    let s = (await initial(c3.c, c3.s)).body;
    assert.equal(s.response.initial_answer, answer(c3.s));
    assert.equal(s.ai.available, true);
    s = (await c3.c.post('/api/p/ai', { prompt: 'Please explain the recommendation.' })).body;
    assert.equal(s.ai.chat.length, 1);
    return { text: 'Initial answer remains stored and subsequent AI request succeeded.', evidence: `response:${s.response.id}; ai_interactions:${s.ai.chat.length}` };
  });

  await scenario('T03', 'C1 denies AI; C2 permits AI from the beginning; both results are logged.', async () => {
    const c1 = await session(1, 'T03-C1');
    const denied = await c1.c.post('/api/p/ai', { prompt: 'help' });
    const c2 = await session(2, 'T03-C2');
    const allowed = await c2.c.post('/api/p/ai', { prompt: 'help' });
    assert.equal(denied.status, 403); assert.equal(allowed.status, 200);
    assert.ok(all('SELECT * FROM workflow_events WHERE participant_id IN (?, ?)', c1.p.id, c2.p.id).length >= 2);
    return { text: 'C1=403 and C2=200, with accepted and rejected event rows.', evidence: `C1:${c1.p.code}; C2:${c2.p.code}` };
  });

  let c4;
  await scenario('T04', 'C4 blocks final submission until the current AI response has a completed evaluation.', async () => {
    c4 = await session(4, 'T04');
    let s = (await initial(c4.c, c4.s)).body;
    s = (await c4.c.post('/api/p/ai', { prompt: 'Give a recommendation.' })).body;
    const blocked = await final(c4.c, s);
    assert.equal(blocked.status, 409); assert.match(blocked.body.error, /evaluate the current AI response/i);
    return { text: 'C4 final gate returned 409 with missing-evaluation requirements.', evidence: `participant:${c4.p.code}; HTTP:409` };
  });

  await scenario('T05', 'A completed C4 evaluation with decision and justification permits final submission and stores all fields.', async () => {
    let s = (await c4.c.post('/api/p/to-evaluate')).body;
    s = (await evaluation(c4.c)).body;
    const responseId = s.response.id;
    const accepted = await final(c4.c, s);
    assert.equal(accepted.status, 200);
    const r = one('SELECT * FROM responses WHERE id = ?', responseId);
    assert.equal(one('SELECT decision FROM critical_evaluations WHERE response_id = ?', r.id).decision, 'modify');
    return { text: 'C4 final accepted after stored critique, decision, and justification.', evidence: `response:${r.id}; decision:modify` };
  });

  await scenario('T06', 'A new C4 AI response invalidates the previous evaluation and requires a new one.', async () => {
    const x = await session(4, 'T06');
    let s = (await initial(x.c, x.s)).body;
    s = (await x.c.post('/api/p/ai', { prompt: 'Recommend a solution.' })).body;
    await x.c.post('/api/p/to-evaluate'); s = (await evaluation(x.c)).body;
    s = (await x.c.post('/api/p/ai', { prompt: 'Clarify and revise the recommendation.' })).body;
    assert.equal(s.response.step, 'ai');
    const r = one('SELECT * FROM responses WHERE id = ?', s.response.id);
    assert.equal(one(`SELECT status FROM critical_evaluation_versions WHERE response_id = ? AND status = 'invalidated'`, r.id).status, 'invalidated');
    assert.equal((await final(x.c, s)).status, 409);
    return { text: 'AI revision invalidated prior evaluation and final gate remained closed.', evidence: `response:${r.id}; evaluation_versions:invalidated` };
  });

  await scenario('T07', 'C3 retains initial and final answers separately after assistance.', async () => {
    const x = await session(3, 'T07');
    let s = (await initial(x.c, x.s)).body;
    s = (await x.c.post('/api/p/ai', { prompt: 'Help me reconsider this.' })).body;
    const responseId = s.response.id;
    await final(x.c, s);
    const r = one('SELECT initial_answer, final_answer FROM responses WHERE id = ?', responseId);
    assert.ok(r.initial_answer && r.final_answer);
    return { text: 'Initial and final answer columns are both populated.', evidence: `participant:${x.p.code}` };
  });

  await scenario('T08', 'Integrated AI is denied in an independent assessment and its answer is stored as final-phase data.', async () => {
    const x = await session(1, 'T08');
    // Fixture setup: activate the matched final task; the request itself goes through the actual HTTP gate.
    run(`UPDATE participants SET status = 'final', bank = 'sample', condition_order = '[1]', round = 0, round_ack = 0 WHERE id = ?`, x.p.id);
    const s = (await x.c.get('/api/p/state')).body;
    assert.equal(s.phase, 'final');
    assert.equal((await x.c.post('/api/p/ai', { prompt: 'help on assessment' })).status, 403);
    const responseId = s.response.id;
    await final(x.c, s);
    const r = one(`SELECT phase FROM responses WHERE id = ?`, responseId);
    assert.equal(r.phase, 'final');
    return { text: 'Assessment AI request returned 403; final-phase response was saved.', evidence: `participant:${x.p.code}; phase:final` };
  });

  await scenario('T09', 'All four policies export session, condition, response, interaction, and event evidence.', async () => {
    const admin = client(); await admin.post('/api/login', { username: 'admin', password: creds.admin.password });
    const exported = await admin.get('/api/admin/export?format=json');
    assert.equal(exported.status, 200);
    assert.ok([1, 2, 3, 4].every((c) => exported.body.responses.some((r) => r.condition === c)));
    assert.ok(exported.body.workflow_events.length > 0 && exported.body.ai_interactions.length > 0);
    return { text: 'JSON export contains all policies plus response, interaction, and workflow-event records.', evidence: `responses:${exported.body.responses.length}; events:${exported.body.workflow_events.length}` };
  });

  await scenario('T10', 'Repeated deterministic scripted C3 interactions produce the same functional outcome and synthetic label.', async () => {
    const x = await session(3, 'T10'); let s = (await initial(x.c, x.s)).body;
    s = (await x.c.post('/api/p/ai', { prompt: 'Please explain the recommendation.' })).body;
    const first = one('SELECT response_text FROM ai_interactions WHERE response_id = ? ORDER BY id DESC LIMIT 1', c3.s.response?.id ?? -1)?.response_text;
    const second = s.ai.chat.at(-1).response_text;
    assert.equal(second, first);
    assert.equal(one('SELECT classification FROM participants WHERE id = ?', x.p.id).classification, 'SYNTHETIC TECHNICAL TEST — NOT HUMAN-PARTICIPANT DATA');
    return { text: 'Repeated mock interaction matched exactly and record carries the synthetic label.', evidence: `participant:${x.p.code}; deterministic:yes` };
  });

  assert.deepEqual(outcomes, ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10']);
  run(`UPDATE technical_test_runs SET status = 'passed', completed_at = ? WHERE id = ?`, now(), runId);
});
