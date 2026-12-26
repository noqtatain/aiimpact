import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
const { app } = await import('../server/index.js');
const { seed } = await import('../server/seed.js');
const { setSetting, one, run } = await import('../server/db.js');
seed({ quiet: true });
setSetting('active_bank', 'sample');
setSetting('workflow_design', 'hitl_ips');
setSetting('study_design', 'between');
setSetting('research_testing_mode', true);
let server, base;
before(async () => { server = app.listen(0); await new Promise((resolve) => server.once('listening', resolve)); base = `http://localhost:${server.address().port}`; });
after(() => server.close());
function client() {
  let cookie = '';
  return async (path, body) => {
    const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}
const profile = { age_band: '18–24', education: 'Undergraduate', background: 'Science', ai_usage: 'Weekly', specialisation: 'Software engineering', se_experience: '1–3 years' };
async function begin(condition) {
  const c = client(); const joined = await c('/api/join', { name: `Test condition ${condition}` });
  const p = one('SELECT id FROM participants WHERE code = ?', joined.body.participant_id);
  run('UPDATE participants SET condition = ? WHERE id = ?', condition, p.id);
  await c('/api/p/consent', { agree: true }); await c('/api/p/profile', { demographics: profile });
  assert.equal((await c('/api/p/start', {})).status, 200);
  return { c, p, state: (await c('/api/p/start-round', {})).body };
}
test('HITL-IPS policies require independent work in C1/C3/C4 and permit C2 AI immediately', async () => {
  for (const condition of [1, 2, 3, 4]) {
    const { c, p, state } = await begin(condition);
    assert.equal(state.response.step, condition === 2 ? 'final' : 'initial');
    const early = await c('/api/p/ai', { prompt: 'Please give a recommendation.' });
    assert.equal(early.status, condition === 2 ? 200 : 403);
    if (condition !== 2) {
      const answer = state.task.options[0];
      assert.equal((await c('/api/p/initial', { answer, confidence: 70, mental_effort: 5 })).status, 400);
      const initial = await c('/api/p/initial', { answer, justification: 'I considered the stated conditions.', confidence: 70, mental_effort: 5 });
      assert.equal(initial.status, 200);
      assert.equal(initial.body.response.initial_answer, answer);
      const next = await c('/api/p/ai', { prompt: 'Please give a recommendation.' });
      assert.equal(next.status, condition === 1 ? 403 : 200);
      const stored = one('SELECT * FROM responses WHERE participant_id = ? ORDER BY id LIMIT 1', p.id);
      assert.equal(stored.mental_effort_initial, 5);
      assert.equal(stored.justification_initial, 'I considered the stated conditions.');
    }
  }
});

test('C4 evaluates the current response and invalidates its evaluation after a new AI response', async () => {
  const { c, state } = await begin(4);
  const answer = state.task.options[0];
  const responseId = state.response.id;
  const a = { answer, justification: 'The stated requirements support this choice.', confidence: 70, mental_effort: 5 };
  assert.equal((await c('/api/p/initial', a)).status, 200);
  assert.equal((await c('/api/p/ai', { prompt: 'Provide your recommendation.' })).status, 200);
  assert.equal((await c('/api/p/final', a)).status, 409);
  assert.equal((await c('/api/p/to-evaluate', {})).status, 200);
  const evaluation = { agrees: 'partly', believes_correct: 'unsure', context_suitable: 'yes', ignored_requirements: 'none', errors_found: 'none', accepted_parts: 'method', modified_parts: 'details', decision: 'modify', justification: 'I checked the conditions before deciding.' };
  assert.equal((await c('/api/p/evaluation', evaluation)).status, 200);
  const version = one(`SELECT * FROM critical_evaluation_versions WHERE response_id = ? AND status = 'valid'`, responseId);
  assert.ok(version.evaluated_ai_interaction_id);
  assert.equal((await c('/api/p/ai', { prompt: 'Please revise your recommendation.' })).status, 200);
  assert.equal(one('SELECT status FROM critical_evaluation_versions WHERE id = ?', version.id).status, 'invalidated');
  assert.equal((await c('/api/p/final', a)).status, 409);
  assert.equal((await c('/api/p/to-evaluate', {})).status, 200);
  assert.equal((await c('/api/p/evaluation', evaluation)).status, 200);
  assert.equal((await c('/api/p/final', a)).status, 200);
  assert.equal(one('SELECT final_answer FROM responses WHERE id = ?', responseId).final_answer, answer);
});
