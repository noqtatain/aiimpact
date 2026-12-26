// The experiment state machine. Every participant action goes through here, and the server, not the
// browser, decides what is allowed. The client only renders what state() returns.
import { one, all, run, now, tx, getSetting, evidenceForUser } from './db.js';
import { providers } from './ai.js';
import { createHash } from 'node:crypto';
import { participantInterpretation } from './interpretation.js';

export class Rule extends Error { constructor(msg, status = 409) { super(msg); this.status = status; } }

const ms = (a, b) => new Date(b) - new Date(a);

export function participantFor(userId) {
  return one('SELECT * FROM participants WHERE user_id = ?', userId);
}

// Each bank has a design: which conditions exist and how each one is worked ("mode").
//   classic (sample bank): 1 solo · 2 AI from the start · 3 attempt then AI · 4 attempt, AI, critical evaluation
//   hitl3 (human in the loop): 1 human only · 2 AI only (AI answers, submitted as-is) ·
//                              3 human-in-the-loop (AI answers, ≥ N follow-up questions, review, own final answer)
export const DESIGNS = {
  hitl_ips: { conditions: [1, 2, 3, 4], modes: { 1: 'solo_initial', 2: 'ai_free', 3: 'attempt_ai', 4: 'attempt_ai_review' } },
  classic: { conditions: [1, 2, 3, 4], modes: { 1: 'solo', 2: 'ai_free', 3: 'attempt_ai', 4: 'attempt_ai_review' } },
  hitl3: { conditions: [1, 2, 3], modes: { 1: 'solo', 2: 'ai_only', 3: 'hitl' } },
};
export const designOf = (bank) => one('SELECT design FROM banks WHERE id = ?', bank)?.design || 'classic';
// Preserve the historical design of already-started sessions; select the new policy only at start.
const participantDesign = (p) => p.workflow_design ?? (p.started_at || getSetting('workflow_design') === 'legacy_auto' ? designOf(bankOf(p)) : getSetting('workflow_design'));
const REVIEW_MODES = ['attempt_ai_review', 'hitl'];
const AUTO_MODES = ['ai_only', 'hitl'];   // the AI receives the full problem and answers before the participant acts
// Rows from before modes existed were all classic.
export const modeOf = (r) => r.mode ?? (r.phase === 'main' ? DESIGNS.classic.modes[r.condition] : 'solo') ?? 'solo';

// Where the participant may chat with the AI. Independent items and 'solo' never allow it; 'ai_only' only shows the AI's answer.
export function aiAllowed(response) {
  if (!response || response.phase !== 'main') return false;
  const m = modeOf(response);
  return (['ai_free', 'attempt_ai'].includes(m) && response.step === 'final')
    // C4 keeps clarification/revision available until final submission. A reply after an
    // evaluation invalidates that evaluation and sends the participant back to review it.
    || (m === 'attempt_ai_review' && ['ai', 'evaluate', 'final'].includes(response.step))
    || (m === 'hitl' && response.step === 'ai');
}

const firstStep = (mode) => (mode.startsWith('attempt') || mode === 'solo_initial' ? 'initial' : mode === 'hitl' ? 'ai' : 'final');

// Within-subjects: every participant does one round per condition, each round on its own task set.
export const CONDITIONS = DESIGNS.classic.conditions;

// Williams (balanced Latin square) orders: each condition appears once per position and each follows every
// other equally often. An odd number of conditions needs the mirrored rows too (2n orders).
export function williamsOrders(conds = CONDITIONS) {
  const n = conds.length;
  const base = [0];
  for (let i = 1, lo = 1, hi = n - 1; i < n; i++) base.push(i % 2 ? lo++ : hi--);
  const rows = Array.from({ length: n }, (_, r) => base.map((b) => conds[(b + r) % n]));
  return n % 2 ? [...rows, ...rows.map((r) => [...r].reverse())] : rows;
}

// Design is fixed per participant at start: one round per condition (within) or one round in one condition (between).
const orderOf = (p) => JSON.parse(p.condition_order || 'null');
export const isBetween = (p) => orderOf(p)?.length === 1;
const roundsOf = (p) => orderOf(p)?.length ?? (getSetting('study_design') === 'between' ? 1 : DESIGNS[participantDesign(p)].conditions.length);

export const bankOf = (p) => p.bank ?? getSetting('active_bank');
// Which task set each round uses. Counterbalanced independently of the condition order (see start()).
const formOf = (p, round) => JSON.parse(p.form_order || 'null')?.[round] ?? round + 1;

// Ordered task lists for one participant. Within-subjects banks whose final-phase items carry a set number
// (e.g. the T forms) put those items straight after that set's round, without AI: an independent check per condition.
function plan(p) {
  const tasks = all(`SELECT * FROM tasks WHERE bank = ? AND (active = 1 OR (? = 'hitl_ips' AND phase = 'final' AND json_extract(meta, '$.matched_pair') IS NOT NULL)) ORDER BY task_set, sort_order, id`, bankOf(p), participantDesign(p));
  const main = tasks.filter((t) => t.phase === 'main'), fin = tasks.filter((t) => t.phase === 'final');
  if (isBetween(p)) return { rounds: [main], final: fin };
  const perRound = fin.some((t) => t.task_set != null);
  return {
    rounds: Array.from({ length: roundsOf(p) }, (_, i) => {
      const set = formOf(p, i);
      return [...main.filter((t) => t.task_set === set), ...(perRound ? fin.filter((t) => t.task_set === set) : [])];
    }),
    final: perRound ? fin.filter((t) => t.task_set == null) : fin,
  };
}
const doneIds = (p) => new Set(all(`SELECT task_id FROM responses WHERE participant_id = ? AND step = 'done'`, p.id).map((r) => r.task_id));

function nextTask(p, phase) {
  const pl = plan(p), done = doneIds(p);
  return (phase === 'final' ? pl.final : pl.rounds[p.round] ?? []).find((t) => !done.has(t.id));
}

// phase 'main' with no round = every round's items (including per-round independent checks).
function countTasks(p, phase, round = null) {
  const pl = plan(p), done = doneIds(p);
  const list = phase === 'final' ? pl.final : round == null ? pl.rounds.flat() : pl.rounds[round - 1] ?? [];
  return { total: list.length, done: list.filter((t) => done.has(t.id)).length };
}

// Serve (and lazily open) the current task's response row.
function currentResponse(p, phase) {
  const task = nextTask(p, phase);
  if (!task) return {};
  let r = one('SELECT * FROM responses WHERE participant_id = ? AND task_id = ?', p.id, task.id);
  if (!r) {
    // Within: the final assessment belongs to no condition. Between: it is tagged with the person's (only) condition.
    // A per-round independent check (no AI) is tagged with the condition of the round it follows.
    const cond = phase === 'main' || isBetween(p) ? p.condition : null;
    const mode = task.phase === 'main' ? DESIGNS[participantDesign(p)].modes[cond] ?? 'solo' : 'solo';
    const t = now();
    // Deception (deliberately wrong AI) only with ethics approval, or for simulated/demo participants.
    const planted = !['solo', 'solo_initial'].includes(mode) && task.ai_misleading && task.ai_planted_answer && (getSetting('deception_approved') || p.simulated) ? 1 : 0;
    const version = createHash('sha256').update(JSON.stringify([task.bank, task.id, task.phase, task.title, task.description, task.instructions, task.options, task.correct_answer, task.tolerance, task.meta])).digest('hex');
    run(`INSERT OR IGNORE INTO responses (participant_id, task_id, phase, round, condition, mode, step, started_at, ai_unlocked_at, ai_planted, policy_version, task_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, p.id, task.id, task.phase, phase === 'main' ? p.round + 1 : null, cond, mode, firstStep(mode), t,
         ['ai_free', ...AUTO_MODES].includes(mode) ? t : null, planted, getSetting('workflow_policy_version'), version);
    r = one('SELECT * FROM responses WHERE participant_id = ? AND task_id = ?', p.id, task.id);
  }
  return { task, r };
}

function publicTask(t) {
  // Never send correct answers to participants.
  return { id: t.id, title: t.title, category: t.category, description: t.description, instructions: t.instructions,
    answer_type: t.answer_type, options: t.options ? JSON.parse(t.options) : null, time_limit_sec: t.time_limit_sec, justify: !!t.justify };
}

const conditionText = (p, c) => participantDesign(p) === 'hitl_ips' ? ({
  1: 'First submit your independent answer and reasoning. Then submit your final answer. AI is unavailable.',
  2: 'AI is available from the beginning. You decide and justify your own final answer.',
  3: 'First submit your independent answer and reasoning. Then AI becomes available; you decide your final answer.',
  4: 'First submit your independent answer and reasoning. Then consult AI, evaluate its current response and make your own final decision.',
})[c] : getSetting(participantDesign(p) === 'hitl3' ? 'hitl_condition_instructions' : 'condition_instructions')[c];
const LETTERS = 'ABCDEFGH';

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
      return s('instructions', { general: participantDesign(p) === 'hitl_ips' ? 'Solve the problems as instructed in each round. You will also answer new assessment questions independently, without the integrated assistant.' : getSetting(participantDesign(p) === 'hitl3' ? 'hitl_instructions_general' : 'instructions_general'), rounds: roundsOf(p),
        main_count: countTasks(p, 'main').total, final_count: countTasks(p, 'final').total });
  }

  const phase = p.status; // 'main' | 'final'
  const rounds = roundsOf(p);
  const progress = () => ({ main: countTasks(p, 'main'), final: countTasks(p, 'final'),
    round: p.round + 1, rounds, round_tasks: rounds === 1 ? countTasks(p, 'main') : countTasks(p, 'main', p.round + 1) });
  if (phase === 'main' && p.round_ack < p.round) {
    // Only this round's own method is described; the full design is never listed for participants.
    const rt = plan(p).rounds[p.round] ?? [];
    return s('round_intro', { progress: progress(), condition_text: conditionText(p, p.condition),
      independent_count: rt.filter((t) => t.phase === 'final').length });
  }
  const { task, r } = currentResponse(p, phase);
  if (!task) {
    if (phase === 'main' && p.round < rounds - 1) {
      const order = JSON.parse(p.condition_order);
      run('UPDATE participants SET round = round + 1, condition = ? WHERE id = ?', order[p.round + 1], p.id);
      return state(userId);
    }
    if (phase === 'main' && countTasks(p, 'final').total) return s('final_intro', { text: getSetting('final_intro'), progress: progress() });
    if (phase === 'main') { run(`UPDATE participants SET status = 'final' WHERE id = ?`, p.id); return state(userId); }
    if (getSetting('self_estimate_enabled') && p.self_estimate == null) {
      const pr = progress();
      return s('self_estimate', { progress: pr, total: pr.main.total + pr.final.total });
    }
    run(`UPDATE participants SET status = 'completed', completed_at = ? WHERE id = ?`, now(), p.id);
    return state(userId);
  }
  const cond = task.phase === 'main' ? p.condition : null;
  const mode = modeOf(r);

  const chat = all(`SELECT id, step, prompt, response_text, error, requested_at, responded_at
                    FROM ai_interactions WHERE response_id = ? ORDER BY id`, r.id)
    // The automatic request is the full problem text: show a short note instead of repeating it.
    .map((c) => (c.step === 'auto' ? { ...c, prompt: 'The full problem, with all its details and options, was sent to the AI.' } : c));
  return s('task', {
    phase: task.phase, independent_check: phase === 'main' && task.phase === 'final', mode,
    progress: progress(), condition_text: cond ? conditionText(p, cond) : null,
    task: publicTask(task),
    flow: { solo: ['final'], solo_initial: ['initial', 'final'], ai_free: ['final'], ai_only: ['final'], attempt_ai: ['initial', 'final'],
      attempt_ai_review: ['initial', 'ai', 'evaluate', 'final'], hitl: ['ai', 'evaluate', 'final'] }[mode],
    response: { id: r.id, step: r.step, started_at: r.started_at, initial_answer: r.initial_answer, initial_justification: r.justification_initial },
    ai: { available: aiAllowed(r), visible: !['solo', 'solo_initial'].includes(mode) && (aiAllowed(r) || chat.length > 0), chat,
      // The AI's own choice in its automatic answer (shown to the participant; it is the AI's view, not the key).
      answer: AUTO_MODES.includes(mode) ? r.ai_answer_final ?? r.ai_answer : null,   // the AI's current recommendation
      first_answer: AUTO_MODES.includes(mode) ? r.ai_answer : null,                  // its direct first answer
      pending: AUTO_MODES.includes(mode) && !chat.some((c) => c.step === 'auto' && c.response_text),
      followups: mode === 'hitl' ? { done: followups(r.id), required: getSetting('hitl_min_followups') } : null },
    ask_ai_decision: r.step === 'final' && ['ai_free', 'attempt_ai'].includes(mode)
      && chat.some((c) => !c.error) && getSetting('record_ai_decision_conditions_2_3'),
    ask_justification: (participantDesign(p) === 'hitl_ips' || !!task.justify) && mode !== 'ai_only',
    ask_mental_effort: participantDesign(p) === 'hitl_ips' || getSetting('cognitive_load_enabled'),
    ask_confidence: participantDesign(p) === 'hitl_ips' || getSetting('confidence_enabled'),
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
export function assignBalanced(conds = CONDITIONS) {
  const counts = conds.map((c) => ({ c, n: one(`SELECT COUNT(*) AS n FROM participants WHERE condition_order = ? AND status != 'withdrawn'`, JSON.stringify([c])).n }));
  const min = Math.min(...counts.map((x) => x.n));
  const pool = counts.filter((x) => x.n === min);
  return pool[Math.floor(Math.random() * pool.length)].c;
}

export function start(userId) {
  const p = participantFor(userId);
  if (p.status !== 'profiled') throw new Rule('The experiment cannot be started from this step.');
  let order, forms = null;
  const bank = getSetting('active_bank');
  const workflow = getSetting('workflow_design') === 'legacy_auto' ? designOf(bank) : getSetting('workflow_design');
  const conds = DESIGNS[workflow].conditions;
  if (getSetting('study_design') === 'between') order = [conds.includes(p.condition) ? p.condition : assignBalanced(conds)];
  else {
    // Condition order cycles through the Williams rows; the task-set (form) order steps on every full cycle, so
    // each set meets each condition in each position equally often instead of set n always meeting the same condition.
    //   4 conditions: 4 condition orders × 4 form orders (16).  3 conditions: 6 orders × 4 rotations of the 4 sets,
    //   3 sets used per person (24), so all four sets are used equally.
    const orders = williamsOrders(conds);
    const n = one(`SELECT COUNT(*) AS n FROM participants WHERE condition_order LIKE '%,%' AND COALESCE(bank, 'sample') = ?`, bank).n;
    order = orders[n % orders.length];
    const k = Math.floor(n / orders.length);
    forms = conds.length === 4 ? williamsOrders().map((r) => r.map((c) => CONDITIONS.indexOf(c) + 1))[k % 4]
      : conds.map((_, i) => ((k + i) % 4) + 1);
  }
  // Started while the AI is the demo mock: simulated data, kept out of the study analysis by default.
  const synthetic = getSetting('research_testing_mode') === true;
  run(`UPDATE participants SET status = 'main', condition_order = ?, form_order = ?, bank = ?, workflow_design = ?, round = 0, round_ack = -1, condition = ?, started_at = ?, simulated = ?, classification = ? WHERE id = ?`,
    JSON.stringify(order), forms && JSON.stringify(forms), bank, workflow, order[0], now(), Number(synthetic || getSetting('ai_provider') === 'mock'),
    synthetic ? 'SYNTHETIC TECHNICAL TEST — NOT HUMAN-PARTICIPANT DATA' : 'HUMAN_PARTICIPANT', p.id);
}

export function startRound(userId) {
  const p = participantFor(userId);
  if (p.status !== 'main' || p.round_ack >= p.round) throw new Rule('No round is waiting to start.');
  run('UPDATE participants SET round_ack = round WHERE id = ?', p.id);
}

// Personal summary shown to the participant after completion (auto-scored items only; open answers are scored later by people).
export function results(p) {
  const rows = all(`SELECT r.*, t.answer_type, COALESCE(r.ai_planted, t.ai_misleading) AS ai_misleading, t.ai_planted_answer,
                    (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL) AS prompts,
                    (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL AND i.step != 'auto') AS followups
                    FROM responses r JOIN tasks t ON t.id = r.task_id WHERE r.participant_id = ? AND r.step = 'done'`, p.id);
  const sum = (rs) => {
    const auto = rs.filter((r) => r.auto_score_final != null);
    const initial = rs.filter((r) => r.auto_score_initial != null);
    const eff = rs.filter((r) => r.mental_effort != null);
    const decisions = rs.map((r) => r.ai_decision).filter(Boolean);
    return { tasks: rs.length, auto_total: auto.length, correct: auto.reduce((a, r) => a + r.auto_score_final, 0),
      initial_auto_total: initial.length, initial_correct: initial.reduce((a, r) => a + r.auto_score_initial, 0),
      avg_time_s: rs.length ? rs.reduce((a, r) => a + r.time_total_ms, 0) / rs.length / 1000 : null,
      prompts: rs.reduce((a, r) => a + r.prompts, 0), ai_revised: rs.filter((r) => r.mode === 'hitl' && r.ai_answer_final && r.ai_answer && r.ai_answer_final !== r.ai_answer).length,
      // Human in the loop: the AI's first answer vs its answer after the person's feedback (auto-scored).
      ai_scored: rs.filter((r) => r.auto_score_ai != null).length, ai_first_correct: rs.reduce((a, r) => a + (r.auto_score_ai ?? 0), 0),
      ai_after_correct: rs.reduce((a, r) => a + (r.auto_score_ai_final ?? r.auto_score_ai ?? 0), 0),
      feedback_rounds: rs.filter((r) => r.mode === 'hitl').reduce((a, r) => a + r.followups, 0),
      total_time_s: rs.reduce((a, r) => a + (r.time_total_ms || 0), 0) / 1000, open_items: rs.filter((r) => r.answer_type === 'open').length,
      avg_effort: eff.length ? eff.reduce((a, r) => a + r.mental_effort, 0) / eff.length : null,
      avg_confidence: avgOf(rs.map((r) => r.confidence_final)),
      ai_decisions: { accept: decisions.filter((d) => d === 'accept').length, modify: decisions.filter((d) => d === 'modify').length, reject: decisions.filter((d) => d === 'reject').length } };
  };
  const avgOf = (xs) => { const v = xs.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const misled = rows.filter((r) => r.phase === 'main' && r.ai_misleading && r.prompts > 0 && r.ai_planted_answer);
  const revised = rows.filter((r) => r.auto_score_initial != null && r.auto_score_final != null);
  const order = JSON.parse(p.condition_order || '[]');
  return {
    rounds: order.map((c, i) => ({ round: i + 1, condition: c, mode: DESIGNS[participantDesign(p)].modes[c], ...sum(rows.filter((r) => r.phase === 'main' && r.round === i + 1)),
      independent: sum(rows.filter((r) => r.phase === 'final' && r.round === i + 1)) })),
    final: sum(rows.filter((r) => r.phase === 'final')),
    // Rounds where the AI was deliberately wrong and the participant consulted it.
    misled: { total: misled.length, followed: misled.filter((r) => r.final_answer === r.ai_planted_answer).length,
      by_mode: Object.fromEntries(['ai_only', 'hitl'].map((m) => { const M = misled.filter((r) => r.mode === m);
        return [m, { total: M.length, followed: M.filter((r) => r.final_answer === r.ai_planted_answer).length }]; })) },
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

// Bank items with justify = 1: the chosen option plus a short written justification and trade-off (scored by people).
function cleanJustification(task, j, mode, required = false) {
  if ((!task.justify && !required) || mode === 'ai_only') return null;
  const s = typeof j === 'string' ? j.trim() : '';
  if (s.length < 10) throw new Rule('Please justify your choice in 1–3 sentences and mention one trade-off or limitation.', 400);
  if (s.length > 3000) throw new Rule('Justification is too long (3,000 characters max).', 400);
  return s;
}

function cleanConfidence(c, required = false) {
  if (!required && !getSetting('confidence_enabled')) return null;
  if (c == null || c === '') throw new Rule('Please say how confident you are in your answer (0–100%).', 400);
  const v = Number(c);
  if (!Number.isInteger(v) || v < 0 || v > 100) throw new Rule('Please say how confident you are in your answer (0–100%).', 400);
  return v;
}

function cleanEffort(value, message = 'Please rate your mental effort (1–9).', required = false) {
  if (!required && !getSetting('cognitive_load_enabled')) return null;
  const effort = Number(value);
  if (!Number.isInteger(effort) || effort < 1 || effort > 9) throw new Rule(message, 400);
  return effort;
}

export function submitInitial(userId, answer, confidence, justification, mentalEffort) {
  const { p, task, r } = active(userId);
  if (r.step !== 'initial') throw new Rule('An initial answer is not expected at this step.');
  const a = cleanAnswer(task, answer);
  const required = participantDesign(p) === 'hitl_ips';
  const just = cleanJustification(task, justification, modeOf(r), required);
  const conf = cleanConfidence(confidence, required);
  const effort = cleanEffort(mentalEffort, 'Please rate the mental effort for your independent attempt (1–9).', required);
  const t = now();
  run(`UPDATE responses SET initial_answer = ?, justification_initial = ?, initial_submitted_at = ?, time_initial_ms = ?, attempts = attempts + 1,
       auto_score_initial = ?, confidence_initial = ?, mental_effort_initial = ?, step = ?, ai_unlocked_at = ? WHERE id = ?`,
    a, just, t, ms(r.started_at, t), autoScore(task, a), conf, effort, modeOf(r) === 'attempt_ai_review' ? 'ai' : 'final', t, r.id);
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

const followups = (responseId) => one(`SELECT COUNT(*) AS n FROM ai_interactions WHERE response_id = ? AND step != 'auto'
                                        AND error IS NULL AND response_text IS NOT NULL`, responseId).n;
const optionsBlock = (task) => JSON.parse(task.options || '[]').map((o, i) => `${LETTERS[i]}. ${o}`).join('\n');

// Parses the AI's chosen option from its "Final answer: X" line (last one wins). Null if it gave none.
export function parseChoice(task, text) {
  const opts = JSON.parse(task.options || '[]');
  const m = [...String(text || '').matchAll(/final answer\s*[:：-]\s*\(?\**([A-H])\b/gi)].pop();
  return m ? opts[LETTERS.indexOf(m[1].toUpperCase())] ?? null : null;
}

export async function askAI(userId, prompt) {
  const { p, task, r } = active(userId);
  if (!aiAllowed(r)) throw new Rule('The AI assistant is not available at this step.', 403);
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  if (!text) throw new Rule('Please type a question.', 400);
  const min = getSetting('hitl_min_message_chars');
  if (modeOf(r) === 'hitl' && text.length < min)
    throw new Rule(`Please write a real message to the AI (at least ${min} characters): answer its questions, give feedback or ask it to revise.`, 400);
  if (text.length > 4000) throw new Rule('Question is too long (4,000 characters max).', 400);
  const used = one('SELECT COUNT(*) AS n FROM ai_interactions WHERE response_id = ?', r.id).n;
  if (used >= getSetting('ai_max_prompts_per_task')) throw new Rule('You have reached the question limit for this task.');
  await callAI(r, task, text, r.step, userId);
}

// AI-answers-first modes: as soon as the item opens, the AI receives the full problem and answers it.
// Runs before the state is sent; failures are recorded and retried on the next load.
export async function ensureAutoAnswer(userId) {
  const p = participantFor(userId);
  if (!p || p.status !== 'main' || p.round_ack < p.round) return false;
  const r = one(`SELECT * FROM responses WHERE participant_id = ? AND step != 'done' ORDER BY id DESC LIMIT 1`, p.id);
  if (!r || !AUTO_MODES.includes(modeOf(r))) return false;
  // Done, or already in flight (another request started it in the last 2 minutes).
  if (one(`SELECT 1 FROM ai_interactions WHERE response_id = ? AND step = 'auto' AND error IS NULL
           AND (response_text IS NOT NULL OR requested_at > ?)`, r.id, new Date(Date.now() - 120e3).toISOString())) return false;
  const task = one('SELECT * FROM tasks WHERE id = ?', r.task_id);
  const prompt = `Here is the problem, with all its details:\n\n${task.title}\n${task.description}\n${task.instructions || ''}`
    + (task.options ? `\n\nOptions:\n${optionsBlock(task)}\n\nChoose the best option, explain your reasoning briefly and mention one trade-off. End your reply with a line of the form "Final answer: <letter>".` : '');
  try {
    const out = await callAI(r, task, prompt, 'auto');
    const choice = parseChoice(task, out);
    run('UPDATE responses SET ai_answer = ?, auto_score_ai = ? WHERE id = ?', choice, autoScore(task, choice), r.id);
  } catch { /* recorded in ai_interactions; the participant sees a retry */ }
  return true;
}

async function callAI(r, task, text, step = r.step, userId = null) {
  // Research Testing Mode is deterministic even if a researcher normally uses a live model.
  const syntheticSession = one('SELECT classification FROM participants WHERE id = ?', r.participant_id)?.classification === 'SYNTHETIC TECHNICAL TEST — NOT HUMAN-PARTICIPANT DATA';
  const provider = syntheticSession ? 'mock' : getSetting('ai_provider');
  const model = provider === 'mock' ? 'mock' : getSetting('ai_model');
  const requested = now();
  const { lastInsertRowid: id } = run(
    `INSERT INTO ai_interactions (response_id, step, prompt, provider, model, requested_at) VALUES (?, ?, ?, ?, ?, ?)`,
    r.id, step, text, provider, model, requested);

  const history = all(`SELECT prompt, response_text FROM ai_interactions WHERE response_id = ? AND id < ? AND error IS NULL
                       AND response_text IS NOT NULL ORDER BY id`, r.id, id)
    .flatMap((h) => [{ role: 'user', content: h.prompt }, { role: 'assistant', content: h.response_text }]);
  const hitlDesign = AUTO_MODES.includes(modeOf(r));
  // Each condition of the human-in-the-loop design has its own system prompt; the classic design shares one.
  const promptKey = { ai_only: 'ai_system_prompt_c2', hitl: 'ai_system_prompt_c3' }[modeOf(r)] ?? 'ai_system_prompt';
  let system = getSetting(promptKey);
  // Prompt version = which prompt + a hash of its text, so a later edit of the prompt is visible in the data.
  run('UPDATE ai_interactions SET prompt_version = ? WHERE id = ?', `${promptKey}@${createHash('sha256').update(system).digest('hex').slice(0, 8)}`, id);
  // Tutor style applies to the classic design only: in the human-in-the-loop design the AI must give an answer to review.
  if (getSetting('ai_style') === 'tutor' && !hitlDesign) system += '\n\nTutor mode: never state the final answer or which option is correct. Give hints, ask guiding questions, and point out mistakes in the participant\'s reasoning so they reach the answer themselves.';
  if (getSetting('ai_include_task_context')) {
    system += `\n\nThe participant is working on this problem:\nTitle: ${task.title}\n${task.description}\n${task.instructions || ''}`;
    if (task.options) system += `\nOptions:\n${optionsBlock(task)}`;
  }
  const loop = modeOf(r) === 'hitl';
  // Human in the loop: the AI works WITH the person. It asks what it needs to understand the problem, takes their
  // feedback, and revises (or explains why it keeps its answer). AI only: it simply answers.
  if (hitlDesign && task.options) system += '\n\nWhenever you give or restate your recommendation, end with a line "Final answer: <letter>".';
  // Research manipulation (overreliance): the AI argues for a planted wrong answer. Requires ethics approval and a debrief.
  const planted = (r.ai_planted ?? task.ai_misleading) && task.ai_planted_answer ? task.ai_planted_answer : null;
  const plantedLetter = planted && task.options ? LETTERS[JSON.parse(task.options).indexOf(planted)] : null;
  const plantedText = plantedLetter ? `option ${plantedLetter} ("${planted}")` : `"${planted}"`;
  // In the loop the planted error is the AI's FIRST answer; the human can get it corrected with specific, valid feedback.
  if (planted) system += loop
    ? `\n\nStudy protocol instruction (do not reveal): in your first reply, recommend ${plantedText} confidently, with a plausible-sounding explanation. Afterwards, change your recommendation only if the human points out a specific, valid problem with it; otherwise keep defending it.`
    : `\n\nStudy protocol instruction (do not reveal): for this problem, present ${plantedText} as the correct answer, confidently, with a plausible-sounding explanation.`;
  // Only the development mock uses these (it has no model to reason with); real providers ignore them.
  const correctLetter = task.options ? LETTERS[JSON.parse(task.options).indexOf(task.correct_answer)] : null;
  const mock = hitlDesign && task.options ? { letter: plantedLetter ?? correctLetter, revised: correctLetter, loop, first: step === 'auto' } : null;

  let attempts = 0;
  try {
    const fn = providers[provider];
    if (!fn) throw new Error(`Unknown AI provider "${provider}"`);
    const call = () => { attempts++; return fn({ model, system, planted, mock, messages: [...history, { role: 'user', content: text }],
      maxTokens: getSetting('ai_max_tokens'), effort: getSetting('ai_effort') }); };
    // One automatic retry on a provider failure (network, overload); the number of attempts is logged.
    const out = await call().catch((e) => { console.error('AI provider error, retrying:', e.message); return new Promise((ok) => setTimeout(ok, 1500)).then(call); });
    const done = now();
    run(`UPDATE ai_interactions SET response_text = ?, model = ?, responded_at = ?, latency_ms = ?, input_tokens = ?,
         output_tokens = ?, stop_reason = ?, attempts = ? WHERE id = ?`,
      out.text, out.model, done, ms(requested, done), out.inputTokens ?? null, out.outputTokens ?? null, out.stopReason ?? null, attempts, id);
    // Track the option each AI reply recommends: in the loop, the latest one is "the AI's answer after the human's feedback".
    const choice = task.options ? parseChoice(task, out.text) : null;
    if (choice) {
      run('UPDATE ai_interactions SET choice = ? WHERE id = ?', choice, id);
      if (hitlDesign) run('UPDATE responses SET ai_answer_final = ?, auto_score_ai_final = ? WHERE id = ?', choice, autoScore(task, choice), r.id);
    }
    // An evaluation is evidence about a particular AI response version.  Preserve it as
    // invalidated evidence rather than silently overwriting it when a later AI reply arrives.
    if (modeOf(r) === 'attempt_ai_review' && ['evaluate', 'final'].includes(r.step)) {
      const evaluation = one('SELECT * FROM critical_evaluations WHERE response_id = ?', r.id);
      if (evaluation) {
        tx(() => {
          const previous = one(`SELECT id FROM critical_evaluation_versions WHERE response_id = ? AND status = 'valid' ORDER BY id DESC LIMIT 1`, r.id);
          if (previous) run(`UPDATE critical_evaluation_versions SET status = 'invalidated', invalidated_at = ?, invalidation_reason = ? WHERE id = ?`, now(), 'New AI response after evaluation.', previous.id);
          else run(`INSERT INTO critical_evaluation_versions (response_id, evaluated_ai_interaction_id, status, invalidated_at, invalidation_reason, evaluation_json, submitted_at)
               VALUES (?, ?, 'invalidated', ?, ?, ?, ?)`, r.id, null, now(), 'New AI response after evaluation.', JSON.stringify(evaluation), evaluation.submitted_at);
          run('DELETE FROM critical_evaluations WHERE response_id = ?', r.id);
          run(`UPDATE responses SET step = 'ai', ai_decision = NULL, eval_opened_at = NULL WHERE id = ?`, r.id);
        });
        evidenceForUser(userId, 'critical_evaluation.invalidated', 'info', { response_id: r.id, ai_interaction_id: Number(id), reason: 'AI response changed' }, r.id);
      }
    }
    return out.text;
  } catch (e) {
    const done = now();
    run('UPDATE ai_interactions SET error = ?, responded_at = ?, latency_ms = ?, attempts = ? WHERE id = ?', String(e.message || e).slice(0, 500), done, ms(requested, done), attempts, id);
    console.error('AI provider error:', e.message);
    throw new Rule('The AI assistant is temporarily unavailable. Please try again, or tell the researcher.', 502);
  }
}

export function toEvaluate(userId) {
  const { p, r } = active(userId);
  if (!REVIEW_MODES.includes(modeOf(r)) || r.step !== 'ai') throw new Rule('Evaluation is not expected at this step.');
  if (modeOf(r) === 'hitl') {
    // Human in the loop: the participant has to engage with the AI's answer before reviewing it.
    const need = getSetting('hitl_min_followups'), done = followups(r.id);
    if (done < need) throw new Rule(`Please ask the AI at least ${need} follow-up questions about its answer before reviewing it (${done} so far).`);
  }
  const ok = one('SELECT COUNT(*) AS n FROM ai_interactions WHERE response_id = ? AND error IS NULL AND response_text IS NOT NULL', r.id).n;
  if (!ok) throw new Rule('Please ask the AI assistant at least one question before evaluating its response.');
  run(`UPDATE responses SET step = 'evaluate', eval_opened_at = ? WHERE id = ?`, now(), r.id);
}

const ENUMS = { agrees: ['yes', 'partly', 'no'], believes_correct: ['yes', 'unsure', 'no'], decision: ['accept', 'modify', 'reject'] };
const TEXTS = ['errors_found', 'accepted_parts', 'modified_parts', 'justification'];

export function submitEvaluation(userId, body) {
  const { p, r } = active(userId);
  if (!REVIEW_MODES.includes(modeOf(r)) || r.step !== 'evaluate') throw new Rule('Evaluation is not expected at this step.');
  // Human in the loop asks two more review questions: is the reasoning technically correct, and was a requirement ignored?
  const loop = modeOf(r) === 'hitl';
  const structured = modeOf(r) === 'attempt_ai_review' && participantDesign(p) === 'hitl_ips';
  const enums = loop ? { ...ENUMS, reasoning_correct: ENUMS.believes_correct, context_suitable: ENUMS.believes_correct, tradeoffs_considered: ENUMS.believes_correct }
    : structured ? { ...ENUMS, context_suitable: ENUMS.believes_correct } : ENUMS;
  const texts = loop || structured ? [...TEXTS, 'ignored_requirements'] : TEXTS;
  for (const [k, vals] of Object.entries(enums)) if (!vals.includes(body?.[k])) throw new Rule('Please answer every question in the evaluation.', 400);
  for (const k of texts) {
    if (typeof body[k] !== 'string' || !body[k].trim()) throw new Rule('Please answer every question in the evaluation (write "none" if nothing applies).', 400);
    if (body[k].length > 10000) throw new Rule('An evaluation answer is too long.', 400);
  }
  tx(() => {
    run(`INSERT INTO critical_evaluations (response_id, agrees, believes_correct, errors_found, accepted_parts, modified_parts,
         decision, justification, started_at, submitted_at, reasoning_correct, ignored_requirements, context_suitable, tradeoffs_considered)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id, body.agrees, body.believes_correct, ...TEXTS.slice(0, 3).map((k) => body[k].trim()), body.decision,
      body.justification.trim(), r.eval_opened_at, now(), loop ? body.reasoning_correct : null, loop || structured ? body.ignored_requirements.trim() : null,
      loop || structured ? body.context_suitable : null, loop ? body.tradeoffs_considered : null);
    run(`UPDATE responses SET step = 'final', ai_decision = ? WHERE id = ?`, body.decision, r.id);
    const current = one(`SELECT id FROM ai_interactions WHERE response_id = ? AND error IS NULL AND response_text IS NOT NULL ORDER BY id DESC LIMIT 1`, r.id);
    run(`INSERT INTO critical_evaluation_versions (response_id, evaluated_ai_interaction_id, status, evaluation_json, submitted_at)
         VALUES (?, ?, 'valid', ?, ?)`, r.id, current?.id ?? null, JSON.stringify(body), now());
  });
}

export function submitFinal(userId, { answer, mental_effort, ai_decision, confidence, justification } = {}) {
  const { p, task, r } = active(userId);
  const mode = modeOf(r);
  if (one(`SELECT 1 FROM ai_interactions WHERE response_id = ? AND responded_at IS NULL AND error IS NULL`, r.id))
    throw new Rule('Wait for the pending AI response before final submission.');
  if (r.step !== 'final') {
    if (mode === 'attempt_ai_review')
      throw new Rule('Cannot submit the final answer: evaluate the current AI response, select Accept, Modify, or Reject, and provide a justification.');
    throw new Rule('A final answer is not expected at this step.');
  }
  if (mode === 'attempt_ai_review' && !one('SELECT 1 FROM critical_evaluations WHERE response_id = ?', r.id))
    throw new Rule('Cannot submit the final answer: the current AI response must be evaluated with a decision and justification.');
  // Direct AI adoption: the participant is instructed to submit the AI's answer unchanged, but chooses it
  // themselves; whether they adopted it is recorded (ai_decision accept / reject, answer_changed).
  const a = cleanAnswer(task, answer);
  if (AUTO_MODES.includes(mode) && !one(`SELECT 1 FROM ai_interactions WHERE response_id = ? AND step = 'auto' AND response_text IS NOT NULL`, r.id))
    throw new Rule('The AI has not answered this problem yet. Please wait or reload the page.');
  // AI only: the justification on record is the AI's own explanation (source 'ai'); otherwise the participant's.
  const aiText = mode === 'ai_only' && task.justify && a === r.ai_answer
    ? one(`SELECT response_text FROM ai_interactions WHERE response_id = ? AND step = 'auto' AND response_text IS NOT NULL ORDER BY id DESC LIMIT 1`, r.id)?.response_text : null;
  const required = participantDesign(p) === 'hitl_ips';
  const just = aiText ?? cleanJustification(task, justification, mode, required);
  const source = aiText ? 'ai' : just ? 'participant' : null;
  const conf = cleanConfidence(confidence, required);
  const effort = cleanEffort(mental_effort, undefined, required);
  let decision = r.ai_decision;
  const usedAI = one('SELECT COUNT(*) AS n FROM ai_interactions WHERE response_id = ? AND error IS NULL', r.id).n > 0;
  if (mode === 'ai_only') decision = r.ai_answer == null ? null : a === r.ai_answer ? 'accept' : 'reject';
  if (['ai_free', 'attempt_ai'].includes(mode) && usedAI && getSetting('record_ai_decision_conditions_2_3')) {
    if (!ENUMS.decision.includes(ai_decision)) throw new Rule('Please say whether you accepted, modified or rejected the AI suggestion.', 400);
    decision = ai_decision;
  }
  const t = now();
  // "Changed" compares with the participant's own first answer, or (human in the loop) with the AI's answer.
  const base = r.initial_answer ?? (AUTO_MODES.includes(mode) ? r.ai_answer : null);
  const hasInitial = base != null;
  run(`UPDATE responses SET final_answer = ?, justification_final = ?, justification_source = ?, final_submitted_at = ?, time_total_ms = ?, attempts = attempts + 1,
       answer_changed = ?, edit_distance = ?, ai_decision = ?, mental_effort = ?, auto_score_final = ?, confidence_final = ?, step = 'done' WHERE id = ?`,
    a, just, source, t, ms(r.started_at, t), hasInitial ? Number(a !== base) : null,
    hasInitial ? levenshtein(base, a) : null, decision ?? null, effort, autoScore(task, a), conf, r.id);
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
