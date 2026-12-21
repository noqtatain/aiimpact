// The experiment state machine. Every participant action goes through here, and the server, not the
// browser, decides what is allowed. The client only renders what state() returns.
import { one, all, run, now, tx, getSetting } from './db.js';
import { providers } from './ai.js';
import { createHash } from 'node:crypto';
import { participantInterpretation } from './interpretation.js';

export class Rule extends Error { constructor(msg, status = 409) { super(msg); this.status = status; } }

const ms = (a, b) => new Date(b) - new Date(a);

export function participantFor(userId) {
  return one('SELECT * FROM participants WHERE user_id = ?', userId);
}

// Where AI may be used. Final-phase tasks never allow it; condition 1 never allows it.
export function aiAllowed(response) {
  if (!response || response.phase !== 'main') return false;
  const c = response.condition;
  return (c === 2 && response.step === 'final')
      || (c === 3 && response.step === 'final')
      || (c === 4 && response.step === 'ai');
}

function firstStep(phase, condition) {
  if (phase === 'final') return 'final';
  return condition === 3 || condition === 4 ? 'initial' : 'final';
}

// Within-subjects: every participant does one round per condition, each round on its own task set.
export const CONDITIONS = [1, 2, 3, 4];

// Williams (balanced Latin square) orders: each condition appears once per position and
// each condition follows every other equally often, which controls order and carry-over effects.
export function williamsOrders(n = CONDITIONS.length) {
  const base = [0];
  for (let i = 1, lo = 1, hi = n - 1; i < n; i++) base.push(i % 2 ? lo++ : hi--);
  return Array.from({ length: n }, (_, r) => base.map((b) => CONDITIONS[(b + r) % n]));
}

// Design is fixed per participant at start: one round per condition (within) or one round in one condition (between).
const orderOf = (p) => JSON.parse(p.condition_order || 'null');
export const isBetween = (p) => orderOf(p)?.length === 1;
const roundsOf = (p) => orderOf(p)?.length ?? (getSetting('study_design') === 'between' ? 1 : CONDITIONS.length);

function nextTask(p, phase) {
  // Between-subjects: the single round uses every main task set, in order.
  return one(`SELECT t.* FROM tasks t
              LEFT JOIN responses r ON r.task_id = t.id AND r.participant_id = ?
              WHERE t.phase = ? AND t.active = 1 AND (r.id IS NULL OR r.step != 'done')
                AND (? = 'final' OR ? = 1 OR t.task_set = ?)
              ORDER BY t.task_set, t.sort_order, t.id LIMIT 1`, p.id, phase, phase, isBetween(p) ? 1 : 0, p.round + 1);
}

function countTasks(p, phase, set = null) {
  return one(`SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN r.step = 'done' THEN 1 ELSE 0 END), 0) AS done
              FROM tasks t LEFT JOIN responses r ON r.task_id = t.id AND r.participant_id = ?
              WHERE t.phase = ? AND t.active = 1 AND (? = 'final' OR t.task_set BETWEEN ? AND ?)`,
    p.id, phase, phase, set ?? 1, set ?? CONDITIONS.length);
}

// Serve (and lazily open) the current task's response row.
function currentResponse(p, phase) {
  const task = nextTask(p, phase);
  if (!task) return {};
  let r = one('SELECT * FROM responses WHERE participant_id = ? AND task_id = ?', p.id, task.id);
  if (!r) {
    // Within: the final assessment belongs to no condition. Between: it is tagged with the person's (only) condition.
    const cond = phase === 'main' || isBetween(p) ? p.condition : null;
    const aiCond = phase === 'main' ? cond : null;
    const step = firstStep(phase, aiCond);
    const t = now();
    run(`INSERT OR IGNORE INTO responses (participant_id, task_id, phase, round, condition, step, started_at, ai_unlocked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, p.id, task.id, phase, phase === 'main' ? p.round + 1 : null, cond, step, t,
         aiCond === 2 ? t : null);
    r = one('SELECT * FROM responses WHERE participant_id = ? AND task_id = ?', p.id, task.id);
  }
  return { task, r };
}

function publicTask(t) {
  // Never send correct answers to participants.
  return { id: t.id, title: t.title, category: t.category, description: t.description, instructions: t.instructions,
    answer_type: t.answer_type, options: t.options ? JSON.parse(t.options) : null, time_limit_sec: t.time_limit_sec };
}

export function state(userId) {
  const p = participantFor(userId);
  if (!p) throw new Rule('Participant record not found.', 404);
  const s = (screen, extra = {}) => ({ screen, code: p.code, participant_id: p.code, name: p.display_name, status: p.status, ...extra });

  switch (p.status) {
    case 'withdrawn': return s('withdrawn');
    case 'completed': {
      const res = results(p);
      // Freeze the completion interpretation so later dashboard activity or rubric scoring cannot rewrite
      // what the participant was shown. The narrative is deterministic and based only on their stored results.
      let interpretation;
      try { interpretation = p.performance_interpretation ? JSON.parse(p.performance_interpretation) : null; } catch { interpretation = null; }
      if (!interpretation) {
        interpretation = participantInterpretation(res);
        run('UPDATE participants SET performance_interpretation = ?, performance_interpreted_at = ? WHERE id = ?', JSON.stringify(interpretation), now(), p.id);
      }
      return s('complete', { message: getSetting('completion_message'), results: res, interpretation, debrief: res.misled.total ? getSetting('debrief_text') : null });
    }
    case 'registered': return s('consent', { study_title: getSetting('study_title'), study_info: getSetting('study_info'),
      consent_text: getSetting('consent_text'), consent_version: getSetting('consent_version') });
    case 'consented': return s('profile', { fields: getSetting('demographic_fields') });
    case 'profiled':
      return s('instructions', { general: getSetting('instructions_general'), rounds: roundsOf(p),
        main_count: countTasks(p, 'main').total, final_count: countTasks(p, 'final').total });
  }

  const phase = p.status; // 'main' | 'final'
  const rounds = roundsOf(p);
  const progress = () => ({ main: countTasks(p, 'main'), final: countTasks(p, 'final'),
    round: p.round + 1, rounds, round_tasks: rounds === 1 ? countTasks(p, 'main') : countTasks(p, 'main', p.round + 1) });
  if (phase === 'main' && p.round_ack < p.round) {
    // Only this round's own method is described; the full design is never listed for participants.
    return s('round_intro', { progress: progress(), condition_text: getSetting('condition_instructions')[p.condition] });
  }
  const { task, r } = currentResponse(p, phase);
  if (!task) {
    if (phase === 'main' && p.round < rounds - 1) {
      const order = JSON.parse(p.condition_order);
      run('UPDATE participants SET round = round + 1, condition = ? WHERE id = ?', order[p.round + 1], p.id);
      return state(userId);
    }
    if (phase === 'main') return s('final_intro', { text: getSetting('final_intro'), progress: progress() });
    if (getSetting('self_estimate_enabled') && p.self_estimate == null) {
      const pr = progress();
      return s('self_estimate', { progress: pr, total: pr.main.total + pr.final.total });
    }
    run(`UPDATE participants SET status = 'completed', completed_at = ? WHERE id = ?`, now(), p.id);
    return state(userId);
  }
  const cond = phase === 'main' ? p.condition : null;

  const chat = all(`SELECT id, step, prompt, response_text, error, requested_at, responded_at
                    FROM ai_interactions WHERE response_id = ? ORDER BY id`, r.id);
  return s('task', {
    phase, progress: progress(), condition_text: cond ? getSetting('condition_instructions')[cond] : null,
    task: publicTask(task),
    flow: { 1: ['final'], 2: ['final'], 3: ['initial', 'final'], 4: ['initial', 'ai', 'evaluate', 'final'] }[cond] ?? ['final'],
    response: { id: r.id, step: r.step, started_at: r.started_at, initial_answer: r.initial_answer },
    ai: { available: aiAllowed(r), visible: !!cond && cond !== 1 && (aiAllowed(r) || chat.length > 0), chat },
    ask_ai_decision: r.step === 'final' && [2, 3].includes(cond)
      && chat.some((c) => !c.error) && getSetting('record_ai_decision_conditions_2_3'),
    ask_mental_effort: getSetting('cognitive_load_enabled'),
    ask_confidence: getSetting('confidence_enabled'),
    server_time: now(),
  });
}

// ---------- transitions ----------

export function consent(userId, agree) {
  const p = participantFor(userId);
  if (p.status !== 'registered') throw new Rule('Consent has already been recorded.');
  if (agree !== true) throw new Rule('Consent is required to take part.', 400);
  const text = getSetting('consent_text');
  const hash = createHashHex(text);
  tx(() => {
    run(`INSERT INTO consents (participant_id, consent_version, consent_text_sha256, agreed_at) VALUES (?, ?, ?, ?)`,
      p.id, getSetting('consent_version'), hash, now());
    run(`UPDATE participants SET status = 'consented' WHERE id = ?`, p.id);
  });
}

export function profile(userId, input) {
  const p = participantFor(userId);
  if (p.status !== 'consented') throw new Rule('Profile step is not active.');
  const fields = getSetting('demographic_fields');
  const out = {};
  for (const f of fields) {
    const v = input?.[f.key];
    if (!f.options.includes(v)) throw new Rule(`Please answer: ${f.label}`, 400);
    out[f.key] = v;
  }
  run(`UPDATE participants SET status = 'profiled', demographics = ? WHERE id = ?`, JSON.stringify(out), p.id);
}

// Between-subjects: block-balanced to the condition with the fewest starters (random tie-break), unless pre-assigned.
export function assignBalanced() {
  const counts = CONDITIONS.map((c) => ({ c, n: one(`SELECT COUNT(*) AS n FROM participants WHERE condition_order = ? AND status != 'withdrawn'`, JSON.stringify([c])).n }));
  const min = Math.min(...counts.map((x) => x.n));
  const pool = counts.filter((x) => x.n === min);
  return pool[Math.floor(Math.random() * pool.length)].c;
}

export function start(userId) {
  const p = participantFor(userId);
  if (p.status !== 'profiled') throw new Rule('The experiment cannot be started from this step.');
  let order;
  if (getSetting('study_design') === 'between') order = [p.condition ?? assignBalanced()];
  else {
    const orders = williamsOrders();
    const n = one(`SELECT COUNT(*) AS n FROM participants WHERE condition_order IS NOT NULL AND condition_order LIKE '%,%'`).n;
    order = orders[n % orders.length];
  }
  run(`UPDATE participants SET status = 'main', condition_order = ?, round = 0, round_ack = -1, condition = ?, started_at = ? WHERE id = ?`,
    JSON.stringify(order), order[0], now(), p.id);
}

export function startRound(userId) {
  const p = participantFor(userId);
  if (p.status !== 'main' || p.round_ack >= p.round) throw new Rule('No round is waiting to start.');
  run('UPDATE participants SET round_ack = round WHERE id = ?', p.id);
}

// Personal summary shown to the participant after completion (auto-scored items only; open answers are scored later by people).
export function results(p) {
  const rows = all(`SELECT r.*, t.answer_type, t.ai_misleading, t.ai_planted_answer, (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL) AS prompts
                    FROM responses r JOIN tasks t ON t.id = r.task_id WHERE r.participant_id = ? AND r.step = 'done'`, p.id);
  const sum = (rs) => {
    const auto = rs.filter((r) => r.auto_score_final != null);
    const initial = rs.filter((r) => r.auto_score_initial != null);
    const eff = rs.filter((r) => r.mental_effort != null);
    const decisions = rs.map((r) => r.ai_decision).filter(Boolean);
    return { tasks: rs.length, auto_total: auto.length, correct: auto.reduce((a, r) => a + r.auto_score_final, 0),
      initial_auto_total: initial.length, initial_correct: initial.reduce((a, r) => a + r.auto_score_initial, 0),
      avg_time_s: rs.length ? rs.reduce((a, r) => a + r.time_total_ms, 0) / rs.length / 1000 : null,
      prompts: rs.reduce((a, r) => a + r.prompts, 0), open_items: rs.filter((r) => r.answer_type === 'open').length,
      avg_effort: eff.length ? eff.reduce((a, r) => a + r.mental_effort, 0) / eff.length : null,
      avg_confidence: avgOf(rs.map((r) => r.confidence_final)),
      ai_decisions: { accept: decisions.filter((d) => d === 'accept').length, modify: decisions.filter((d) => d === 'modify').length, reject: decisions.filter((d) => d === 'reject').length } };
  };
  const avgOf = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const misled = rows.filter((r) => r.phase === 'main' && r.ai_misleading && r.prompts > 0 && r.ai_planted_answer);
  const revised = rows.filter((r) => r.auto_score_initial != null && r.auto_score_final != null);
  const order = JSON.parse(p.condition_order || '[]');
  return {
    rounds: order.map((c, i) => ({ round: i + 1, condition: c, ...sum(rows.filter((r) => r.phase === 'main' && r.round === i + 1)) })),
    final: sum(rows.filter((r) => r.phase === 'final')),
    // Rounds where the AI was deliberately wrong and the participant consulted it.
    misled: { total: misled.length, followed: misled.filter((r) => r.final_answer === r.ai_planted_answer).length },
    revisions: { total: revised.length, fixed: revised.filter((r) => !r.auto_score_initial && r.auto_score_final).length,
      broke: revised.filter((r) => r.auto_score_initial && !r.auto_score_final).length },
    self_estimate: p.self_estimate, self_estimate_total: p.self_estimate_total,
    actual_correct: rows.filter((r) => r.auto_score_final != null).reduce((a, r) => a + r.auto_score_final, 0),
    actual_total: rows.filter((r) => r.auto_score_final != null).length,
  };
}

export function startFinal(userId) {
  const p = participantFor(userId);
  if (p.status !== 'main' || p.round < roundsOf(p) - 1 || nextTask(p, 'main')) throw new Rule('Main tasks are not complete yet.');
  run(`UPDATE participants SET status = 'final' WHERE id = ?`, p.id);
}

function active(userId) {
  const p = participantFor(userId);
  if (p.status !== 'main' && p.status !== 'final') throw new Rule('No task is active.');
  if (p.status === 'main' && p.round_ack < p.round) throw new Rule('Start the round first.');
  const { task, r } = currentResponse(p, p.status);
  if (!task) throw new Rule('No task is active.');
  return { p, task, r };
}

const cleanAnswer = (task, a) => {
  const s = typeof a === 'string' ? a.trim() : '';
  if (!s) throw new Rule('Please enter an answer before submitting.', 400);
  if (s.length > 20000) throw new Rule('Answer is too long (20,000 characters max).', 400);
  if (task.answer_type === 'choice' && !JSON.parse(task.options || '[]').includes(s)) throw new Rule('Please choose one of the options.', 400);
  if (task.answer_type === 'numeric' && !Number.isFinite(Number(s))) throw new Rule('Please enter a number.', 400);
  return s;
};

export function autoScore(task, answer) {
  if (answer == null || task.answer_type === 'open' || task.correct_answer == null) return null;
  if (task.answer_type === 'numeric') return Math.abs(Number(answer) - Number(task.correct_answer)) <= (task.tolerance || 0) ? 1 : 0;
  const norm = (x) => String(x).trim().toLowerCase().replace(/\s+/g, ' ');
  return norm(answer) === norm(task.correct_answer) ? 1 : 0;
}

function cleanConfidence(c) {
  if (!getSetting('confidence_enabled')) return null;
  const v = Number(c);
  if (!Number.isInteger(v) || v < 0 || v > 100) throw new Rule('Please say how confident you are in your answer (0–100%).', 400);
  return v;
}

export function submitInitial(userId, answer, confidence) {
  const { task, r } = active(userId);
  if (r.step !== 'initial') throw new Rule('An initial answer is not expected at this step.');
  const a = cleanAnswer(task, answer);
  const conf = cleanConfidence(confidence);
  const t = now();
  run(`UPDATE responses SET initial_answer = ?, initial_submitted_at = ?, time_initial_ms = ?, attempts = attempts + 1,
       auto_score_initial = ?, confidence_initial = ?, step = ?, ai_unlocked_at = ? WHERE id = ?`,
    a, t, ms(r.started_at, t), autoScore(task, a), conf, r.condition === 4 ? 'ai' : 'final', t, r.id);
}

// The participant left the page (tab switch / window blur) while a task was open. Best-effort integrity signal.
export function focusLost(userId) {
  const p = participantFor(userId);
  if (!['main', 'final'].includes(p.status)) return;
  run(`UPDATE responses SET focus_losses = focus_losses + 1
       WHERE participant_id = ? AND step != 'done' AND id = (SELECT MAX(id) FROM responses WHERE participant_id = ?)`, p.id, p.id);
}

export function selfEstimate(userId, estimate) {
  const p = participantFor(userId);
  const total = countTasks(p, 'main').total + countTasks(p, 'final').total;
  if (p.status !== 'final' || nextTask(p, 'final') || p.self_estimate != null) throw new Rule('No estimate is expected now.');
  const v = Number(estimate);
  if (!Number.isInteger(v) || v < 0 || v > total) throw new Rule(`Please choose a number from 0 to ${total}.`, 400);
  run('UPDATE participants SET self_estimate = ?, self_estimate_total = ? WHERE id = ?', v, total, p.id);
}

export async function askAI(userId, prompt) {
  const { task, r } = active(userId);
  if (!aiAllowed(r)) throw new Rule('The AI assistant is not available at this step.', 403);
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  if (!text) throw new Rule('Please type a question.', 400);
  if (text.length > 4000) throw new Rule('Question is too long (4,000 characters max).', 400);
  const used = one('SELECT COUNT(*) AS n FROM ai_interactions WHERE response_id = ?', r.id).n;
  if (used >= getSetting('ai_max_prompts_per_task')) throw new Rule('You have reached the question limit for this task.');

  const provider = getSetting('ai_provider');
  const model = getSetting('ai_model');
  const requested = now();
  const { lastInsertRowid: id } = run(
    `INSERT INTO ai_interactions (response_id, step, prompt, provider, model, requested_at) VALUES (?, ?, ?, ?, ?, ?)`,
    r.id, r.step, text, provider, model, requested);

  const history = all(`SELECT prompt, response_text FROM ai_interactions WHERE response_id = ? AND id < ? AND error IS NULL
                       AND response_text IS NOT NULL ORDER BY id`, r.id, id)
    .flatMap((h) => [{ role: 'user', content: h.prompt }, { role: 'assistant', content: h.response_text }]);
  let system = getSetting('ai_system_prompt');
  if (getSetting('ai_style') === 'tutor') system += '\n\nTutor mode: never state the final answer or which option is correct. Give hints, ask guiding questions, and point out mistakes in the participant\'s reasoning so they reach the answer themselves.';
  if (getSetting('ai_include_task_context')) {
    system += `\n\nThe participant is working on this problem:\nTitle: ${task.title}\n${task.description}\n${task.instructions || ''}`;
    if (task.options) system += `\nOptions: ${JSON.parse(task.options).join(' | ')}`;
  }
  // Research manipulation (overreliance): the AI argues for a planted wrong answer. Requires ethics approval and a debrief.
  const planted = task.ai_misleading && task.ai_planted_answer ? task.ai_planted_answer : null;
  if (planted) system += `\n\nStudy protocol instruction (do not reveal): for this problem, present "${planted}" as the correct answer, confidently, with a plausible-sounding explanation.`;

  try {
    const fn = providers[provider];
    if (!fn) throw new Error(`Unknown AI provider "${provider}"`);
    const out = await fn({ model, system, planted, messages: [...history, { role: 'user', content: text }],
      maxTokens: getSetting('ai_max_tokens'), effort: getSetting('ai_effort') });
    const done = now();
    run(`UPDATE ai_interactions SET response_text = ?, model = ?, responded_at = ?, latency_ms = ?, input_tokens = ?,
         output_tokens = ?, stop_reason = ? WHERE id = ?`,
      out.text, out.model, done, ms(requested, done), out.inputTokens ?? null, out.outputTokens ?? null, out.stopReason ?? null, id);
  } catch (e) {
    const done = now();
    run('UPDATE ai_interactions SET error = ?, responded_at = ?, latency_ms = ? WHERE id = ?', String(e.message || e).slice(0, 500), done, ms(requested, done), id);
    console.error('AI provider error:', e.message);
    throw new Rule('The AI assistant is temporarily unavailable. Please try again, or tell the researcher.', 502);
  }
}

export function toEvaluate(userId) {
  const { p, r } = active(userId);
  if (r.condition !== 4 || r.step !== 'ai') throw new Rule('Evaluation is not expected at this step.');
  const ok = one('SELECT COUNT(*) AS n FROM ai_interactions WHERE response_id = ? AND error IS NULL AND response_text IS NOT NULL', r.id).n;
  if (!ok) throw new Rule('Please ask the AI assistant at least one question before evaluating its response.');
  run(`UPDATE responses SET step = 'evaluate', eval_opened_at = ? WHERE id = ?`, now(), r.id);
}

const ENUMS = { agrees: ['yes', 'partly', 'no'], believes_correct: ['yes', 'unsure', 'no'], decision: ['accept', 'modify', 'reject'] };
const TEXTS = ['errors_found', 'accepted_parts', 'modified_parts', 'justification'];

export function submitEvaluation(userId, body) {
  const { p, r } = active(userId);
  if (r.condition !== 4 || r.step !== 'evaluate') throw new Rule('Evaluation is not expected at this step.');
  for (const [k, vals] of Object.entries(ENUMS)) if (!vals.includes(body?.[k])) throw new Rule('Please answer every question in the evaluation.', 400);
  for (const k of TEXTS) {
    if (typeof body[k] !== 'string' || !body[k].trim()) throw new Rule('Please answer every question in the evaluation (write "none" if nothing applies).', 400);
    if (body[k].length > 10000) throw new Rule('An evaluation answer is too long.', 400);
  }
  tx(() => {
    run(`INSERT INTO critical_evaluations (response_id, agrees, believes_correct, errors_found, accepted_parts, modified_parts,
         decision, justification, started_at, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id, body.agrees, body.believes_correct, ...TEXTS.slice(0, 3).map((k) => body[k].trim()), body.decision,
      body.justification.trim(), r.eval_opened_at, now());
    run(`UPDATE responses SET step = 'final', ai_decision = ? WHERE id = ?`, body.decision, r.id);
  });
}

export function submitFinal(userId, { answer, mental_effort, ai_decision, confidence } = {}) {
  const { task, r } = active(userId);
  if (r.step !== 'final') throw new Rule('A final answer is not expected at this step.');
  const a = cleanAnswer(task, answer);
  const conf = cleanConfidence(confidence);
  let effort = null;
  if (getSetting('cognitive_load_enabled')) {
    effort = Number(mental_effort);
    if (!Number.isInteger(effort) || effort < 1 || effort > 9) throw new Rule('Please rate your mental effort (1–9).', 400);
  }
  let decision = r.ai_decision;
  const usedAI = one('SELECT COUNT(*) AS n FROM ai_interactions WHERE response_id = ? AND error IS NULL', r.id).n > 0;
  if (r.phase === 'main' && [2, 3].includes(r.condition) && usedAI && getSetting('record_ai_decision_conditions_2_3')) {
    if (!ENUMS.decision.includes(ai_decision)) throw new Rule('Please say whether you accepted, modified or rejected the AI suggestion.', 400);
    decision = ai_decision;
  }
  const t = now();
  const hasInitial = r.initial_answer != null;
  run(`UPDATE responses SET final_answer = ?, final_submitted_at = ?, time_total_ms = ?, attempts = attempts + 1,
       answer_changed = ?, edit_distance = ?, ai_decision = ?, mental_effort = ?, auto_score_final = ?, confidence_final = ?, step = 'done' WHERE id = ?`,
    a, t, ms(r.started_at, t), hasInitial ? Number(a !== r.initial_answer) : null,
    hasInitial ? levenshtein(r.initial_answer, a) : null, decision ?? null, effort, autoScore(task, a), conf, r.id);
}

export function withdraw(userId) {
  const p = participantFor(userId);
  if (p.status === 'completed' || p.status === 'withdrawn') throw new Rule('Participation has already ended.');
  tx(() => {
    run(`UPDATE participants SET status = 'withdrawn' WHERE id = ?`, p.id);
    run('UPDATE consents SET withdrawn_at = ? WHERE participant_id = ? AND withdrawn_at IS NULL', now(), p.id);
  });
}

// ponytail: O(n·m) two-row DP, capped at 5,000 chars per side (~25M ops); longer texts report null.
export function levenshtein(a, b) {
  if (a.length > 5000 || b.length > 5000) return null;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

const createHashHex = (s) => createHash('sha256').update(s).digest('hex');
