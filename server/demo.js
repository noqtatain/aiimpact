// Demo mode: a separate database (data/demo.db) filled with simulated participants, so every screen can be tried
// and screenshotted without touching the real study database. The AI is the mock; all data is flagged simulated.
//   npm run demo            → http://localhost:3001  (staff: admin, evaluator1, evaluator2; participants join by name)
import { rmSync } from 'node:fs';

const file = process.env.DEMO_DB_FILE || 'data/demo.db';
if (!/demo/.test(file)) throw new Error('Demo mode only ever writes to a database whose name contains "demo".');
for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
process.env.DB_FILE = file;
process.env.PORT ||= '3001';
await import('./index.js');
const base = `http://localhost:${process.env.PORT}`;
await new Promise((r) => setTimeout(r, 300));

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${method} ${url}: ${data?.error}`);
    return data;
  };
}

const admin = client();
await admin('POST', '/api/login', { username: 'admin' });
await admin('PUT', '/api/admin/settings', { ai_provider: 'mock' });
await admin('POST', '/api/admin/banks/active', { bank: 'SA-DRAFT-0.1', confirm: 'PILOT' });

const PROFILES = [
  ['Technical / engineering', 'Daily', 'Postgraduate (Masters)'], ['Technical / engineering', 'Weekly', 'Undergraduate'],
  ['Science', 'Monthly', 'Undergraduate'], ['Business', 'Weekly', 'Postgraduate (Masters)'],
  ['Technical / engineering', 'Daily', 'Doctorate'], ['Other', 'Less than monthly', 'Undergraduate'],
];
const FEEDBACK = ['Our team is small and operating cost matters most. Does that change your recommendation? Please revise if so.',
  'You ignored the latency requirement in the scenario. Please reconsider.', 'What does this option give up compared with the others?'];

// Simulated people answer with some variety: some follow the AI, some push back and catch its errors.
async function participant(i, stopInC3 = false) {
  const p = client();
  const [background, ai_usage, education] = PROFILES[i % PROFILES.length];
  await p('POST', '/api/join', { name: `Demo participant ${i + 1}` });
  await p('POST', '/api/p/consent', { agree: true });
  await p('POST', '/api/p/profile', { demographics: { age_band: '25–34', education, background, ai_usage, specialisation: 'Software engineering', se_experience: '1–3 years' } });
  let s = await p('POST', '/api/p/start');
  for (let j = 0; s.screen === 'round_intro' || s.screen === 'task'; j++) {
    if (s.screen === 'round_intro') { s = await p('POST', '/api/p/start-round'); continue; }
    const opts = s.task.options;
    if (s.mode === 'hitl') {
      if (stopInC3) return;
      const critical = i % 2 === 0;
      await p('POST', '/api/p/ai', { prompt: critical ? FEEDBACK[0] : FEEDBACK[2] });
      s = await p('POST', '/api/p/ai', { prompt: critical ? FEEDBACK[1] : 'Thanks. Which risk should we watch most closely with this choice?' });
      await p('POST', '/api/p/to-evaluate');
      s = await p('POST', '/api/p/evaluation', { agrees: critical ? 'partly' : 'yes', believes_correct: critical ? 'unsure' : 'yes', reasoning_correct: critical ? 'unsure' : 'yes', context_suitable: critical ? 'no' : 'yes', tradeoffs_considered: critical ? 'unsure' : 'yes',
        ignored_requirements: critical ? 'It first ignored the cost constraint.' : 'none', errors_found: critical ? 'The first recommendation overlooked a stated constraint.' : 'none',
        accepted_parts: 'The overall reasoning.', modified_parts: critical ? 'The option, after the AI revised it.' : 'none', decision: critical ? 'modify' : 'accept',
        justification: critical ? 'The revised option fits the constraints better.' : 'The answer fits the scenario.' });
    }
    const answer = s.mode === 'solo' ? opts[(i + j) % 3 === 0 ? 1 : 0] : s.ai.answer ?? opts[0];
    s = await p('POST', '/api/p/final', { answer, confidence: 50 + ((i * 7 + j * 3) % 5) * 10, mental_effort: 3 + ((i + j) % 5),
      justification: 'This option best fits the main constraint in the scenario; the trade-off is extra operational complexity.' });
  }
  if (s.screen === 'self_estimate') await p('POST', '/api/p/self-estimate', { estimate: 9 + (i % 5) });
}

for (let i = 0; i < 6; i++) await participant(i);
await participant(6, true); // one person left mid-study (human-in-the-loop round), to show resume and in-progress states

// Two evaluators score every justification (blind), with small disagreements, so agreement can be shown.
await admin('POST', '/api/admin/assignments/auto', { per_answer: 2 });
for (const [k, name] of ['evaluator1', 'evaluator2'].entries()) {
  const ev = client();
  await ev('POST', '/api/login', { username: name });
  for (const a of (await ev('GET', '/api/eval/queue')).filter((x) => !x.completed_at)) {
    const d = await ev('GET', `/api/eval/assignments/${a.id}`);
    await ev('POST', `/api/eval/assignments/${a.id}`, { scores: Object.fromEntries(d.rubric.map((c, n) => [c.id, Math.min(4, 2 + ((a.id + n + k) % 3))])) });
  }
}

// Code the human messages: pushback messages as error detection + revision request, questions as trade-off discussion.
const { messages } = await admin('GET', '/api/admin/interventions?bank=SA-DRAFT-0.1');
for (const m of messages) {
  const codes = /ignored|reconsider/i.test(m.prompt) ? ['error_detection', 'requirement_identification']
    : /cost|team/i.test(m.prompt) ? ['context_clarification', 'revision_request'] : ['tradeoff_discussion', 'critical_evaluation'];
  await admin('PUT', `/api/admin/interventions/${m.id}`, { codes });
}

console.log(`\nDEMO MODE ready on ${base}  (database: ${file}; every participant is flagged simulated)`);
console.log('Staff: admin · evaluator1 · evaluator2 (username only). In Overview choose Data → Simulated to see the demo data.');
