// Descriptive statistics over collected data only. No inferential tests: use the exports for that.
import { all, one, getSetting } from './db.js';
import { aggregateInterpretation } from './interpretation.js';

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
function paired(main, fin, pickA, pickB) {
  const by = new Map();
  for (const r of [...main, ...fin]) (by.get(r.participant_id) ?? by.set(r.participant_id, []).get(r.participant_id)).push(r);
  const acc = (rs) => { const v = rs.map((r) => r.auto_score_final).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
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

const rate = (xs, val) => ({ mean: xs.length ? xs.filter((x) => x === val).length / xs.length : null, n: xs.length });

export function participantFilter(q = {}) {
  const where = ['1=1'];
  const params = [];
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
  const parts = all(`SELECT p.* FROM participants p WHERE ${f.where}`, ...f.params);
  const ids = new Set(parts.map((p) => p.id));
  const taskFilter = q.task_id ? Number(q.task_id) : null;
  // Within-subjects: the condition filter applies to main-task responses (the final assessment has no condition).
  const condFilter = q.condition ? Number(q.condition) : null;
  const resp = all(`SELECT r.*, t.ai_misleading, t.ai_planted_answer,
                      (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL) AS prompts
                    FROM responses r JOIN tasks t ON t.id = r.task_id WHERE r.step = 'done'`)
    .filter((r) => ids.has(r.participant_id) && (!taskFilter || r.task_id === taskFilter) && (!condFilter || r.condition === condFilter || r.phase === 'final'));
  const hm = humanMeans();
  const human = (r, kind) => hm.get(`${r.id}:${kind}`)?.mean ?? null;
  const crit = all(`SELECT c.*, r.participant_id, r.task_id FROM critical_evaluations c JOIN responses r ON r.id = c.response_id`)
    .filter((c) => ids.has(c.participant_id) && (!taskFilter || c.task_id === taskFilter) && (!condFilter || condFilter === 4));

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
    ai_prompts_total: aiResp.reduce((a, r) => a + r.prompts, 0),
    avg_prompts_per_task: mean(aiResp.map((r) => r.prompts)),
    accept_rate: rate(decisions, 'accept'),
    modify_rate: rate(decisions, 'modify'),
    reject_rate: rate(decisions, 'reject'),
  };

  const by_condition = [1, 2, 3, 4].map((c) => {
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
    };
  });

  // Round position (1st…4th, whatever the condition) shows practice/fatigue effects in the counterbalanced design.
  const by_round = [1, 2, 3, 4].map((n) => {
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

  summary.integrity = { people_left_page: per_person.filter((p) => p.focus_losses > 0).length, total_focus_losses: per_person.reduce((a, p) => a + p.focus_losses, 0) };

  const tally = (key, vals) => Object.fromEntries(vals.map((v) => [v, crit.filter((c) => c[key] === v).length]));
  const critical = {
    n: crit.length,
    agrees: tally('agrees', ['yes', 'partly', 'no']),
    believes_correct: tally('believes_correct', ['yes', 'unsure', 'no']),
    decision: tally('decision', ['accept', 'modify', 'reject']),
    human_final: mean(main.filter((r) => r.condition === 4).map((r) => human(r, 'final'))),
  };

  const rater = one(`SELECT COUNT(*) AS total, SUM(completed_at IS NOT NULL) AS done FROM eval_assignments`);
  rater.multi_rated = one(`SELECT COUNT(*) AS n FROM (SELECT response_id, answer_kind FROM eval_assignments
                           WHERE completed_at IS NOT NULL GROUP BY 1, 2 HAVING COUNT(*) > 1)`).n;

  const interpretation = aggregateInterpretation({ summary, by_condition, kpis });
  return { summary, kpis, by_condition, by_round, critical, rater, interpretation, ai_provider: getSetting('ai_provider'), generated_at: new Date().toISOString() };
}
