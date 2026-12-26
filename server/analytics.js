// Descriptive statistics over collected data only. No inferential tests: use the exports for that.
import { all, one, getSetting, INTERVENTION_CODES, INTERVENTION_GROUP } from './db.js';
import { aggregateInterpretation } from './interpretation.js';
import { DESIGNS, designOf } from './experiment.js';

const mean = (xs) => {
  const v = xs.filter((x) => x != null && Number.isFinite(x));
  return { mean: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, n: v.length };
};
const avg = (xs) => { const v = xs.filter((x) => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

// Two-sided permutation test on a difference in means between two groups of people (deterministic seed).
// ponytail: 5,000 shuffles — p is accurate to about ±0.01; raise for publication-grade p-values.
export function permTest(a, b, iters = 5000) {
  if (a.length < 2 || b.length < 2) return null;
  const m = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const obs = Math.abs(m(b) - m(a));
  const pool = [...a, ...b];
  let seed = 42, hits = 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  for (let k = 0; k < iters; k++) {
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    if (Math.abs(m(pool.slice(a.length)) - m(pool.slice(0, a.length))) >= obs - 1e-12) hits++;
  }
  return (hits + 1) / (iters + 1);
}

// Exact two-sided binomial test against p = 0.5 (sign test / exact McNemar). k = smaller count, n = total.
export function binomTwoSided(a, b) {
  const n = a + b;
  if (!n) return null;
  const k = Math.min(a, b);
  let p = 0, term = Math.pow(0.5, n); // C(n,0) * 0.5^n
  for (let i = 0; i <= k; i++) { p += term; term = (term * (n - i)) / (i + 1); }
  return Math.min(1, 2 * p);
}

// helped / hurt only when the direction is statistically clear (p < .05) with at least 5 informative cases.
const verdict = (up, down, minN = 5) => {
  const p = binomTwoSided(up, down);
  if (up + down < minN) return { verdict: 'insufficient', p };
  if (p != null && p < 0.05) return { verdict: up > down ? 'helped' : 'hurt', p };
  return { verdict: 'unclear', p };
};

// Paired, per-participant comparison: each person is compared with themselves.
// val: what is compared (default auto-scored accuracy 0/1; pass a human-score getter for reasoning quality).
function paired(main, fin, pickA, pickB, val = (r) => r.auto_score_final) {
  const by = new Map();
  for (const r of [...main, ...fin]) (by.get(r.participant_id) ?? by.set(r.participant_id, []).get(r.participant_id)).push(r);
  const acc = (rs) => { const v = rs.map(val).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const diffs = [];
  for (const rs of by.values()) {
    const a = acc(rs.filter(pickA)), b = acc(rs.filter(pickB));
    if (a != null && b != null) diffs.push({ a, b, d: b - a });
  }
  const up = diffs.filter((x) => x.d > 0).length, down = diffs.filter((x) => x.d < 0).length;
  const m = (k) => (diffs.length ? diffs.reduce((s, x) => s + x[k], 0) / diffs.length : null);
  return { n: diffs.length, better: up, worse: down, same: diffs.length - up - down, mean_a: m('a'), mean_b: m('b'), mean_diff: m('d'), ...verdict(up, down) };
}

function changes(rs) {
  const both = rs.filter((r) => r.auto_score_initial != null && r.auto_score_final != null);
  const fixed = both.filter((r) => !r.auto_score_initial && r.auto_score_final).length;
  const broke = both.filter((r) => r.auto_score_initial && !r.auto_score_final).length;
  const kept_right = both.filter((r) => r.auto_score_initial && r.auto_score_final).length;
  return { n: both.length, fixed, broke, kept_right, kept_wrong: both.length - fixed - broke - kept_right, ...verdict(fixed, broke) };
}

// Correctness transitions between two stages: I→C, C→I, C→C, I→I (rows where both stages are scored).
function transitions(rows, a, b) {
  const R = rows.filter((r) => a(r) != null && b(r) != null);
  const n = (x, y) => R.filter((r) => !!a(r) === x && !!b(r) === y).length;
  return { n: R.length, incorrect_to_correct: n(false, true), correct_to_incorrect: n(true, false), correct_to_correct: n(true, true), incorrect_to_incorrect: n(false, false) };
}

// Researcher-coded human messages in the loop: for each category, how the AI's recommendation moved from just
// before the message to the AI's reply to it (correctness of the option it recommended).
export function interventionAnalysis(ids) {
  const msgs = all(`SELECT i.id, i.response_id, i.choice, r.participant_id, t.correct_answer FROM ai_interactions i
                    JOIN responses r ON r.id = i.response_id JOIN tasks t ON t.id = r.task_id
                    WHERE r.mode = 'hitl' AND i.error IS NULL AND i.response_text IS NOT NULL ORDER BY i.response_id, i.id`)
    .filter((m) => ids.has(m.participant_id));
  const codes = new Map();
  for (const c of all('SELECT interaction_id, code FROM intervention_codes')) (codes.get(c.interaction_id) ?? codes.set(c.interaction_id, []).get(c.interaction_id)).push(c.code);
  const validity = new Map(all('SELECT interaction_id, validity FROM intervention_validity').map((v) => [v.interaction_id, v.validity]));
  const rows = [];
  let prev = null, resp = null;
  for (const m of msgs) {
    if (m.response_id !== resp) { resp = m.response_id; prev = null; }
    const before = prev, after = m.choice ?? prev;   // a reply that names no option keeps the previous recommendation
    if (before != null) rows.push({ codes: codes.get(m.id) ?? [], validity: validity.get(m.id) ?? null, before: Number(before === m.correct_answer), after: after == null ? null : Number(after === m.correct_answer) });
    prev = after;
  }
  const coded = rows.filter((r) => r.codes.length);
  return { messages: rows.length, coded: coded.length,
    by_code: INTERVENTION_CODES.map((code) => ({ code, ...transitions(coded.filter((r) => r.codes.includes(code)), (r) => r.before, (r) => r.after) })),
    // The framework's five categories (Table 4; final ownership = the accept/modify/reject decision, reported with the review).
    by_category: [...new Set(Object.values(INTERVENTION_GROUP))].map((category) => ({ category,
      ...transitions(coded.filter((r) => r.codes.some((c) => INTERVENTION_GROUP[c] === category)), (r) => r.before, (r) => r.after) })),
    by_validity: ['valid', 'partly', 'invalid', 'not_applicable'].map((v) => ({ validity: v, ...transitions(rows.filter((r) => r.validity === v), (r) => r.before, (r) => r.after) })) };
}

// Inter-rater agreement on the 0–4 rubric: every pair of evaluators who scored the same answer on the same criterion.
// ponytail: exact / within-one agreement and mean absolute difference; compute ICC or Krippendorff's alpha from the export.
export function raterAgreement(ids) {
  const S = all(`SELECT a.response_id, a.answer_kind, a.evaluator_id, h.criterion_id, c.key, h.score, r.participant_id
                 FROM human_scores h JOIN eval_assignments a ON a.id = h.assignment_id JOIN rubric_criteria c ON c.id = h.criterion_id
                 JOIN responses r ON r.id = a.response_id WHERE a.completed_at IS NOT NULL`).filter((x) => ids.has(x.participant_id));
  const g = new Map();
  for (const x of S) { const k = `${x.response_id}:${x.answer_kind}:${x.criterion_id}`; (g.get(k) ?? g.set(k, []).get(k)).push(x); }
  const pairs = [];
  for (const xs of g.values()) for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) pairs.push({ key: xs[i].key, d: Math.abs(xs[i].score - xs[j].score) });
  const sum = (P) => ({ pairs: P.length, exact: P.length ? P.filter((p) => p.d === 0).length / P.length : null,
    within_one: P.length ? P.filter((p) => p.d <= 1).length / P.length : null, mean_abs_diff: P.length ? P.reduce((a, p) => a + p.d, 0) / P.length : null });
  return { ...sum(pairs), by_criterion: [...new Set(pairs.map((p) => p.key))].map((key) => ({ key, ...sum(pairs.filter((p) => p.key === key)) })) };
}

const rate = (xs, val) => ({ mean: xs.length ? xs.filter((x) => x === val).length / xs.length : null, n: xs.length });

export function participantFilter(q = {}) {
  // One question bank at a time, so different instruments are never pooled. Not-yet-started people count under the active bank.
  const active = getSetting('active_bank');
  const where = ['COALESCE(p.bank, ?) = ?'];
  const params = [active, q.bank || active];
  // Real study data by default; demo/simulated sessions (mock AI) only on request, never pooled silently.
  if ((q.data ?? 'real') === 'real' || (q.data === 'all' && getSetting('workflow_design') === 'hitl_ips')) where.push('p.simulated = 0');
  else if (q.data === 'simulated') where.push('p.simulated = 1');
  if (q.status) { where.push('p.status = ?'); params.push(q.status); }
  if (q.code) { where.push('p.code LIKE ?'); params.push(`%${q.code}%`); }
  if (q.demo_key && q.demo_value) { where.push('json_extract(p.demographics, ?) = ?'); params.push(`$.${q.demo_key.replace(/[^a-z0-9_]/gi, '')}`, q.demo_value); }
  return { where: where.join(' AND '), params };
}

export function humanMeans() {
  const m = new Map();
  for (const r of all(`SELECT a.response_id, a.answer_kind, AVG(h.score) AS mean, COUNT(DISTINCT a.id) AS raters
                       FROM eval_assignments a JOIN human_scores h ON h.assignment_id = a.id
                       WHERE a.completed_at IS NOT NULL GROUP BY a.response_id, a.answer_kind`)) {
    m.set(`${r.response_id}:${r.answer_kind}`, r);
  }
  return m;
}

export function analytics(q = {}) {
  const f = participantFilter(q);
  const bankId = q.bank || getSetting('active_bank');
  // New HITL-IPS sessions may use a bank originally authored for an older design.
  // Do not infer the policy from the bank alone.
  const design = getSetting('workflow_design') === 'hitl_ips' ? 'hitl_ips' : designOf(bankId);
  const conds = DESIGNS[design].conditions;
  const reviewCond = design === 'hitl3' ? 3 : 4; // the condition with the structured review form
  const parts = all(`SELECT p.* FROM participants p WHERE ${f.where}`, ...f.params);
  const ids = new Set(parts.map((p) => p.id));
  const taskFilter = q.task_id ? Number(q.task_id) : null;
  // Within-subjects: the condition filter applies to main-task responses (the final assessment has no condition).
  const condFilter = q.condition ? Number(q.condition) : null;
  // Deliberately-wrong flag: whether deception was actually applied to that response. Without AI (solo) the item's
  // designation is kept, so C1 is the no-AI baseline on the same items.
  const resp = all(`SELECT r.*, CASE WHEN r.mode = 'solo' THEN t.ai_misleading ELSE COALESCE(r.ai_planted, t.ai_misleading) END AS ai_misleading, t.ai_planted_answer, t.task_set,
                      (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL) AS prompts,
                      (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL AND i.step != 'auto') AS followups
                    FROM responses r JOIN tasks t ON t.id = r.task_id WHERE r.step = 'done'`)
    .filter((r) => ids.has(r.participant_id) && (!taskFilter || r.task_id === taskFilter) && (!condFilter || r.condition === condFilter || r.phase === 'final'));
  const hm = humanMeans();
  const human = (r, kind) => hm.get(`${r.id}:${kind}`)?.mean ?? null;
  const crit = all(`SELECT c.*, r.participant_id, r.task_id FROM critical_evaluations c JOIN responses r ON r.id = c.response_id`)
    .filter((c) => ids.has(c.participant_id) && (!taskFilter || c.task_id === taskFilter) && (!condFilter || condFilter === reviewCond));

  const count = (st) => parts.filter((p) => (Array.isArray(st) ? st.includes(p.status) : p.status === st)).length;
  const started = parts.filter((p) => p.started_at).length;
  const main = resp.filter((r) => r.phase === 'main');
  const fin = resp.filter((r) => r.phase === 'final');
  const aiResp = main.filter((r) => r.condition !== 1);
  const decisions = main.map((r) => r.ai_decision).filter(Boolean);

  const kpis = {
    registered: parts.length,
    completed: count('completed'),
    in_progress: count(['consented', 'profiled', 'main', 'final']),
    not_started: count('registered'),
    withdrawn: count('withdrawn'),
    completion_rate: started ? count('completed') / started : null,
    avg_task_time_main_s: mean(main.map((r) => r.time_total_ms / 1000)),
    avg_task_time_final_s: mean(fin.map((r) => r.time_total_ms / 1000)),
    main_initial_accuracy: mean(main.map((r) => r.auto_score_initial)),
    main_final_accuracy: mean(main.map((r) => r.auto_score_final)),
    main_initial_human: mean(main.map((r) => human(r, 'initial'))),
    main_final_human: mean(main.map((r) => human(r, 'final'))),
    final_accuracy: mean(fin.map((r) => r.auto_score_final)),
    final_human: mean(fin.map((r) => human(r, 'final'))),
    final_effort: mean(fin.map((r) => r.mental_effort)),
    confidence_main: mean(main.map((r) => r.confidence_final)),
    confidence_final: mean(fin.map((r) => r.confidence_final)),
    ai_prompts_total: aiResp.reduce((a, r) => a + r.prompts, 0),
    avg_prompts_per_task: mean(aiResp.map((r) => r.prompts)),
    accept_rate: rate(decisions, 'accept'),
    modify_rate: rate(decisions, 'modify'),
    reject_rate: rate(decisions, 'reject'),
  };

  const F = (c) => fin.filter((r) => r.condition === c);
  const by_condition = conds.map((c) => {
    const M = main.filter((r) => r.condition === c);
    const D = M.map((r) => r.ai_decision).filter(Boolean);
    return {
      condition: c,
      participants: new Set(M.map((r) => r.participant_id)).size,
      main_initial_accuracy: mean(M.map((r) => r.auto_score_initial)),
      main_final_accuracy: mean(M.map((r) => r.auto_score_final)),
      main_initial_human: mean(M.map((r) => human(r, 'initial'))),
      main_final_human: mean(M.map((r) => human(r, 'final'))),
      // Final assessment by condition (only meaningful in the between-subjects design, where final answers carry the person's condition).
      final_accuracy: mean(fin.filter((r) => r.condition === c).map((r) => r.auto_score_final)),
      time_main_s: mean(M.map((r) => r.time_total_ms / 1000)),
      prompts_per_task: c === 1 ? null : mean(M.map((r) => r.prompts)),
      ai_use_rate: c === 1 ? null : mean(M.map((r) => (r.prompts > 0 ? 1 : 0))),
      decisions: { accept: D.filter((d) => d === 'accept').length, modify: D.filter((d) => d === 'modify').length, reject: D.filter((d) => d === 'reject').length },
      effort_main: mean(M.map((r) => r.mental_effort)),
      changed_rate: mean(M.filter((r) => r.answer_changed != null).map((r) => r.answer_changed)),
      confidence_main: mean(M.map((r) => r.confidence_final)),
      accept_rate: c === 1 ? null : rate(D, 'accept'),
      // Independent check (no AI) answered after this condition's round (within design), or the group's final test (between).
      final_human: mean(F(c).map((r) => human(r, 'final'))),
      final_time_s: mean(F(c).map((r) => r.time_total_ms / 1000)),
      final_effort: mean(F(c).map((r) => r.mental_effort)),
      final_confidence: mean(F(c).map((r) => r.confidence_final)),
      revisions: c >= 3 ? changes(M) : null,
      // Was the AI's own answer right (AI-answers-first modes), and how much did the human question it?
      ai_correct: mean(M.map((r) => r.auto_score_ai)),
      ai_after_correct: mean(M.filter((r) => r.mode === 'hitl').map((r) => r.auto_score_ai_final ?? r.auto_score_ai)),
      followups: mean(M.filter((r) => r.mode === 'hitl').map((r) => r.followups)),
    };
  });

  // Round position (1st…4th, whatever the condition) shows practice/fatigue effects in the counterbalanced design.
  const by_round = conds.map((_, i) => i + 1).map((n) => {
    const R = main.filter((r) => r.round === n);
    return { round: n, accuracy: mean(R.map((r) => r.auto_score_final)), human: mean(R.map((r) => human(r, 'final'))),
      time_s: mean(R.map((r) => r.time_total_ms / 1000)) };
  });

  // "Did AI help or hurt?" — the three questions the summary answers.
  const noAI = (r) => r.phase === 'main' && r.condition === 1;
  const summary = {
    with_ai: paired(main, [], noAI, (r) => r.condition > 1),
    per_condition: [2, 3, 4].map((c) => ({ condition: c, ...paired(main, [], noAI, (r) => r.condition === c) })),
    revisions: changes(main.filter((r) => r.condition >= 3)),
    revisions_by_condition: [3, 4].map((c) => ({ condition: c, ...changes(main.filter((r) => r.condition === c)) })),
    independent: paired(main, fin, noAI, (r) => r.phase === 'final'),
  };

  // One row per person: accuracy without AI (their no-AI round), with AI (their three AI rounds pooled), and alone afterwards (final set).
  const accOf = (rs) => { const v = rs.map((r) => r.auto_score_final).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const per_person = parts.map((p) => {
    const R = resp.filter((r) => r.participant_id === p.id);
    const without = accOf(R.filter(noAI)), withAI = accOf(R.filter((r) => r.phase === 'main' && r.condition > 1));
    return { id: p.id, code: p.code, name: p.display_name, status: p.status, without_ai: without, with_ai: withAI,
      final: accOf(R.filter((r) => r.phase === 'final')), diff: without != null && withAI != null ? withAI - without : null,
      prompts: R.reduce((a, r) => a + r.prompts, 0),
      followed_wrong_ai: R.filter((r) => r.ai_misleading && r.condition > 1 && r.prompts > 0 && r.final_answer === r.ai_planted_answer).length,
      met_wrong_ai: R.filter((r) => r.ai_misleading && r.condition > 1 && r.prompts > 0).length,
      confidence_with: avg(R.filter((r) => r.phase === 'main' && r.condition > 1).map((r) => r.confidence_final)),
      confidence_without: avg(R.filter(noAI).map((r) => r.confidence_final)),
      self_estimate: p.self_estimate_total ? p.self_estimate / p.self_estimate_total : null,
      actual: accOf(R),
      focus_losses: R.reduce((a, r) => a + (r.focus_losses || 0), 0) };
  }).filter((x) => x.without_ai != null || x.with_ai != null).sort((a, b) => (b.diff ?? -9) - (a.diff ?? -9));
  summary.per_person = per_person;

  // When the AI was right vs deliberately wrong: same items, answered without AI (C1) vs with AI (C2–C4).
  const itemSplit = (misleading) => {
    const M = main.filter((r) => !!r.ai_misleading === misleading);
    const accR = (rs) => mean(rs.map((r) => r.auto_score_final));
    return { without_ai: accR(M.filter((r) => r.condition === 1)), with_ai: accR(M.filter((r) => r.condition > 1)),
      by_condition: [1, 2, 3, 4].map((c) => ({ condition: c, acc: accR(M.filter((r) => r.condition === c)) })) };
  };
  const met = main.filter((r) => r.ai_misleading && r.condition > 1 && r.prompts > 0 && r.ai_planted_answer);
  const followedRate = (rs) => ({ n: rs.length, followed: rs.filter((r) => r.final_answer === r.ai_planted_answer).length });
  summary.ai_right = itemSplit(false);
  summary.ai_wrong = { ...itemSplit(true), ...followedRate(met),
    by_condition_followed: [2, 3, 4].map((c) => ({ condition: c, ...followedRate(met.filter((r) => r.condition === c)) })),
    // C3/C4: people who had the right answer on their own, then switched to the AI's wrong answer.
    abandoned_correct: met.filter((r) => r.auto_score_initial === 1 && r.final_answer === r.ai_planted_answer).length,
    had_correct: met.filter((r) => r.auto_score_initial === 1).length };

  // Confidence (0–100) vs accuracy: positive gap = over-confident.
  const calib = (rs) => {
    const c = rs.filter((r) => r.confidence_final != null && r.auto_score_final != null);
    const conf = avg(c.map((r) => r.confidence_final / 100)), acc = avg(c.map((r) => r.auto_score_final));
    return { n: c.length, confidence: conf, accuracy: acc, gap: conf != null ? conf - acc : null };
  };
  summary.confidence = { without_ai: calib(main.filter((r) => r.condition === 1)), with_ai: calib(main.filter((r) => r.condition > 1)),
    when_ai_wrong: calib(main.filter((r) => r.condition > 1 && r.ai_misleading)), final: calib(fin) };
  const est = per_person.filter((p) => p.self_estimate != null && p.actual != null);
  summary.self_estimate = { n: est.length, estimated: avg(est.map((p) => p.self_estimate)), actual: avg(est.map((p) => p.actual)),
    over: est.filter((p) => p.self_estimate > p.actual + 0.1).length, under: est.filter((p) => p.self_estimate < p.actual - 0.1).length };
  // Between-subjects comparison (participants who did ONE condition): each AI group vs the no-AI group, per person.
  const groupOf = (p) => { const o = JSON.parse(p.condition_order || 'null'); return o?.length === 1 ? o[0] : null; };
  const personAcc = (p, ph) => accOf(resp.filter((r) => r.participant_id === p.id && r.phase === ph));
  const groupCompare = (ph) => {
    const byGroup = (c) => parts.filter((p) => groupOf(p) === c).map((p) => personAcc(p, ph)).filter((x) => x != null);
    const base = byGroup(1);
    const cmp = (xs) => {
      const pv = permTest(base, xs);
      const d = xs.length && base.length ? avg(xs) - avg(base) : null;
      return { n: xs.length, mean: avg(xs), diff: d, p: pv,
        verdict: xs.length < 3 || base.length < 3 ? 'insufficient' : pv < 0.05 ? (d > 0 ? 'helped' : 'hurt') : 'unclear' };
    };
    return { no_ai: { n: base.length, mean: avg(base) }, any_ai: cmp([2, 3, 4].flatMap(byGroup)),
      by_condition: [2, 3, 4].map((c) => ({ condition: c, ...cmp(byGroup(c)) })) };
  };
  summary.between = { participants: parts.filter((p) => groupOf(p) != null).length, main: groupCompare('main'), final: groupCompare('final') };
  summary.design = getSetting('study_design');

  // Human in the loop: the four conditions are increasing levels of human involvement around the same AI.
  //   C1 human only · C2 AI from the start · C3 human answers first, then AI · C4 human first, AI, then a structured critical review.
  // Each comparison is within-person (sign test), on accuracy, on human-scored reasoning (0–4), and on the
  // independent no-AI check that follows each round (does the way AI was used carry over to working alone?).
  const inM = (...cs) => (r) => r.phase === 'main' && cs.includes(r.condition);
  const inT = (...cs) => (r) => r.phase === 'final' && cs.includes(r.condition);
  const reason = (r) => { const h = human(r, 'final'); return h == null ? null : h / 4; };
  const cmp = (a, b) => ({ accuracy: paired(resp, [], inM(...a), inM(...b)), reasoning: paired(resp, [], inM(...a), inM(...b), reason),
    independent: paired(resp, [], inT(...a), inT(...b)), independent_reasoning: paired(resp, [], inT(...a), inT(...b), reason) });
  summary.hitl = {
    per_round_independent: fin.some((r) => r.round != null),
    human_first: cmp([2], [3, 4]),      // human attempts first vs AI from the start
    critical_review: cmp([3], [4]),     // adding a structured critical review of the AI answer
    human_vs_ai_led: cmp([1], [2]),     // AI from the start vs working alone
    // Over-reliance: own answer was right, final answer after seeing the AI was wrong.
    over_reliance: [3, 4].map((c) => { const ch = changes(main.filter((r) => r.condition === c));
      return { condition: c, n: ch.kept_right + ch.broke, broke: ch.broke, fixed: ch.fixed }; }),
  };
  if (design === 'hitl3') {
    // Human-in-the-loop design: same AI answer, with vs without a human who questions and reviews it.
    //   C1 human only · C2 AI only (AI answer submitted as-is) · C3 human-in-the-loop (≥ N follow-ups, review, own final answer)
    const accOn = (rs) => mean(rs.map((r) => r.auto_score_final));
    // Review outcome in C3: the AI's answer after the negotiation vs the human's final answer on the same item.
    const after = (r) => r.auto_score_ai_final ?? r.auto_score_ai;
    const R = main.filter((r) => r.condition === 3 && r.auto_score_ai != null && r.auto_score_final != null);
    const corrected = R.filter((r) => !after(r) && r.auto_score_final).length;
    const broke = R.filter((r) => after(r) && !r.auto_score_final).length;
    summary.hitl = {
      design, per_round_independent: fin.some((r) => r.round != null),
      ai_only_vs_human: cmp([1], [2]),   // handing the problem to the AI vs solving alone
      hitl_vs_ai_only: cmp([2], [3]),    // the same AI with the human in the loop vs AI alone: the human's added value
      hitl_vs_human: cmp([1], [3]),      // human + AI in the loop vs human alone
      // When the AI was deliberately wrong (misleading items), did the human catch it? And when it was right?
      ai_wrong: conds.map((c) => { const M = main.filter((r) => r.condition === c && r.ai_misleading);
        return { condition: c, accuracy: accOn(M), followed: M.filter((r) => r.final_answer === r.ai_planted_answer).length }; }),
      ai_right: conds.map((c) => ({ condition: c, accuracy: accOn(main.filter((r) => r.condition === c && !r.ai_misleading)) })),
      // The loop itself: the AI's direct first answer → its answer after the human's feedback → the human's final answer.
      negotiation: (() => {
        const N = R;
        const fixed = N.filter((r) => !r.auto_score_ai && after(r)).length, broke = N.filter((r) => r.auto_score_ai && !after(r)).length;
        return { n: N.length, ai_direct: mean(N.map((r) => r.auto_score_ai)), ai_after: mean(N.map(after)), human_final: mean(N.map((r) => r.auto_score_final)),
          ai_changed: N.filter((r) => r.ai_answer_final && r.ai_answer_final !== r.ai_answer).length, ai_fixed: fixed, ai_broke: broke, ...verdict(fixed, broke) };
      })(),
      // 2×2 transitions at each stage of the loop: initial AI answer → final AI answer → final human answer.
      transitions: {
        initial_ai_to_final_ai: transitions(R, (r) => r.auto_score_ai, after),
        final_ai_to_human: transitions(R, after, (r) => r.auto_score_final),
        initial_ai_to_human: transitions(R, (r) => r.auto_score_ai, (r) => r.auto_score_final),
      },
      // Deliberate (planted) vs natural AI errors: the model's own mistakes on items where it was not told to mislead.
      ai_errors: [2, 3].map((c) => {
        const M = main.filter((r) => r.condition === c && r.auto_score_ai != null);
        const D = M.filter((r) => r.ai_misleading), N = M.filter((r) => !r.ai_misleading);
        return { condition: c, deliberate: { items: D.length, wrong_first: D.filter((r) => !r.auto_score_ai).length, wrong_after: D.filter((r) => !after(r)).length },
          natural: { items: N.length, wrong_first: N.filter((r) => !r.auto_score_ai).length, wrong_after: N.filter((r) => !after(r)).length } };
      }),
      interventions: interventionAnalysis(ids),
      review: { n: R.length, kept_right: R.filter((r) => after(r) && r.auto_score_final).length, corrected, broke,
        kept_wrong: R.filter((r) => !after(r) && !r.auto_score_final).length, ...verdict(corrected, broke),
        followups: mean(main.filter((r) => r.condition === 3).map((r) => r.followups)) },
    };
  }

  summary.integrity = { people_left_page: per_person.filter((p) => p.focus_losses > 0).length, total_focus_losses: per_person.reduce((a, p) => a + p.focus_losses, 0) };

  const tally = (key, vals) => Object.fromEntries(vals.map((v) => [v, crit.filter((c) => c[key] === v).length]));
  const critical = {
    n: crit.length,
    agrees: tally('agrees', ['yes', 'partly', 'no']),
    believes_correct: tally('believes_correct', ['yes', 'unsure', 'no']),
    decision: tally('decision', ['accept', 'modify', 'reject']),
    human_final: mean(main.filter((r) => r.condition === reviewCond).map((r) => human(r, 'final'))),
  };

  const rater = one(`SELECT COUNT(*) AS total, SUM(completed_at IS NOT NULL) AS done FROM eval_assignments`);
  rater.multi_rated = one(`SELECT COUNT(*) AS n FROM (SELECT response_id, answer_kind FROM eval_assignments
                           WHERE completed_at IS NOT NULL GROUP BY 1, 2 HAVING COUNT(*) > 1)`).n;

  rater.agreement = raterAgreement(ids);

  // Counterbalancing check: how many started participants got each condition order and each form order.
  const startedParts = parts.filter((p) => p.condition_order);
  const tallyBy = (key) => Object.entries(startedParts.reduce((m, p) => ({ ...m, [p[key] ?? '—']: (m[p[key] ?? '—'] ?? 0) + 1 }), {}))
    .map(([value, n]) => ({ value, n })).sort((a, b) => a.value.localeCompare(b.value));
  const distribution = { condition_orders: tallyBy('condition_order'), form_orders: tallyBy('form_order'), possible_orders: design === 'hitl3' ? 6 : 4 };
  // Form (task set) difficulty: accuracy per form, overall and per condition.
  const forms = [...new Set(main.map((r) => r.task_set).filter((x) => x != null))].sort();
  const by_form = forms.map((f) => ({ form: f, accuracy: mean(main.filter((r) => r.task_set === f).map((r) => r.auto_score_final)),
    by_condition: conds.map((c) => ({ condition: c, accuracy: mean(main.filter((r) => r.task_set === f && r.condition === c).map((r) => r.auto_score_final)) })) }));
  // Accuracy by condition within each demographic group (expertise, background, AI use…). Descriptive only.
  const demoOf = new Map(parts.map((p) => [p.id, p.demographics ? JSON.parse(p.demographics) : {}]));
  const by_demographic = getSetting('demographic_fields').map((fd) => ({ key: fd.key, label: fd.label,
    groups: fd.options.map((v) => {
      const G = main.filter((r) => demoOf.get(r.participant_id)?.[fd.key] === v);
      return { value: v, participants: new Set(G.map((r) => r.participant_id)).size,
        by_condition: conds.map((c) => ({ condition: c, accuracy: mean(G.filter((r) => r.condition === c).map((r) => r.auto_score_final)) })) };
    }).filter((g) => g.participants) }));
  const simulated = one(`SELECT COUNT(*) AS n FROM participants p WHERE COALESCE(p.bank, ?) = ? AND p.simulated = 1`, getSetting('active_bank'), bankId).n;

  const interpretation = aggregateInterpretation({ summary, by_condition, kpis });
  const bank = one('SELECT id, title, status, design FROM banks WHERE id = ?', bankId);
  return { summary, kpis, by_condition, by_round, by_form, by_demographic, distribution, simulated_participants: simulated, data: q.data ?? 'real', critical, rater, interpretation, bank, design, conditions: conds, review_condition: reviewCond, active_bank: getSetting('active_bank'), ai_provider: getSetting('ai_provider'), generated_at: new Date().toISOString() };
}
