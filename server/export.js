// Analysis-ready flat tables (one row per unit, snake_case columns, anonymous codes only).
import ExcelJS from 'exceljs';
import { all, getSetting, INTERVENTION_GROUP } from './db.js';
import { humanMeans } from './analytics.js';

export function datasets() {
  const fields = getSetting('demographic_fields').map((f) => f.key);
  const crit = all('SELECT id, key FROM rubric_criteria ORDER BY bank, sort_order, id');

  // display_name is deliberately excluded: exports carry the anonymous code only.
  const participants = all(`SELECT p.code AS participant_code, p.classification, p.simulated, p.bank, p.condition_order, p.form_order, p.status, p.demographics, p.created_at,
                              p.started_at, p.completed_at, p.self_estimate, p.self_estimate_total, c.consent_version, c.agreed_at AS consented_at, c.withdrawn_at
                            FROM participants p LEFT JOIN consents c ON c.participant_id = p.id ORDER BY p.id`)
    .map(({ demographics, ...p }) => {
      const d = demographics ? JSON.parse(demographics) : {};
      return { ...p, ...Object.fromEntries(fields.map((k) => [`demo_${k}`, d[k] ?? null])) };
    });

  const hm = humanMeans();
  const perCrit = new Map();
  for (const r of all(`SELECT a.response_id, a.answer_kind, c.key, AVG(h.score) AS mean FROM eval_assignments a
                       JOIN human_scores h ON h.assignment_id = a.id JOIN rubric_criteria c ON c.id = h.criterion_id
                       WHERE a.completed_at IS NOT NULL GROUP BY 1, 2, 3`)) perCrit.set(`${r.response_id}:${r.answer_kind}:${r.key}`, r.mean);

  const responses = all(`SELECT r.id AS response_id, p.code AS participant_code, p.classification, p.simulated, t.bank, r.policy_version, r.task_version, r.round AS stage_order, r.condition, r.mode, r.phase, t.task_set AS form, t.id AS task_id,
                           t.external_id AS item_id, json_extract(t.meta, '$.topic_id') AS topic_id, t.title AS task_title, t.category AS task_category, t.answer_type, r.step,
                           r.started_at, r.initial_answer, r.justification_initial, r.initial_submitted_at, r.ai_unlocked_at, r.eval_opened_at,
                           r.ai_answer AS ai_initial_answer, r.auto_score_ai AS ai_initial_correct,
                           (SELECT i.response_text FROM ai_interactions i WHERE i.response_id = r.id AND i.step = 'auto' AND i.response_text IS NOT NULL ORDER BY i.id DESC LIMIT 1) AS ai_initial_explanation,
                           r.ai_answer_final AS ai_final_answer, r.auto_score_ai_final AS ai_final_correct,
                           (SELECT i.response_text FROM ai_interactions i WHERE i.response_id = r.id AND i.response_text IS NOT NULL ORDER BY i.id DESC LIMIT 1) AS ai_final_explanation,
                           (SELECT json_group_array(i.choice) FROM ai_interactions i WHERE i.response_id = r.id AND i.response_text IS NOT NULL) AS ai_recommendation_per_turn,
                           (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.step != 'auto' AND i.error IS NULL AND i.response_text IS NOT NULL) AS negotiation_rounds,
                           (SELECT i.model FROM ai_interactions i WHERE i.response_id = r.id AND i.response_text IS NOT NULL ORDER BY i.id LIMIT 1) AS ai_model,
                           r.final_answer, r.justification_final, r.justification_source, r.final_submitted_at, r.time_initial_ms, r.time_total_ms, r.attempts,
                           r.answer_changed, r.edit_distance, r.ai_decision, r.mental_effort,
                           r.auto_score_initial, r.auto_score_final, r.confidence_initial, r.confidence_final, r.mental_effort_initial, r.focus_losses,
                           t.ai_misleading AS item_designated_incorrect_ai, COALESCE(r.ai_planted, t.ai_misleading) AS ai_deliberately_incorrect, t.ai_planted_answer,
                           (r.final_answer = t.ai_planted_answer) AS followed_planted_ai,
                           (SELECT COUNT(*) FROM ai_interactions i WHERE i.response_id = r.id AND i.error IS NULL) AS ai_prompt_count
                         FROM responses r JOIN participants p ON p.id = r.participant_id JOIN tasks t ON t.id = r.task_id
                         ORDER BY p.id, r.phase DESC, r.round, t.sort_order, t.id`)
    .map((r) => {
      const row = { ...r };
      for (const kind of ['initial', 'final']) {
        const h = hm.get(`${r.response_id}:${kind}`);
        row[`human_mean_${kind}`] = h?.mean ?? null;
        row[`human_raters_${kind}`] = h?.raters ?? 0;
        for (const c of crit) row[`human_${kind}_${c.key}`] = perCrit.get(`${r.response_id}:${kind}:${c.key}`) ?? null;
      }
      return row;
    });

  const ai_interactions = all(`SELECT i.id AS interaction_id, i.response_id, p.code AS participant_code, r.round, r.condition, r.task_id,
                                 i.step, i.prompt, i.response_text, i.choice AS ai_choice, i.provider, i.model, i.requested_at, i.responded_at,
                                 i.latency_ms, i.input_tokens, i.output_tokens, i.stop_reason, i.error, i.prompt_version, i.attempts,
                                 CASE WHEN i.step = 'auto' THEN 0 ELSE (SELECT COUNT(*) FROM ai_interactions k WHERE k.response_id = i.response_id AND k.step != 'auto' AND k.error IS NULL AND k.id <= i.id) END AS interaction_round,
                                 (SELECT j.choice FROM ai_interactions j WHERE j.response_id = i.response_id AND j.id < i.id AND j.choice IS NOT NULL ORDER BY j.id DESC LIMIT 1) AS previous_ai_choice,
                                 (SELECT j.response_text FROM ai_interactions j WHERE j.response_id = i.response_id AND j.id < i.id AND j.response_text IS NOT NULL ORDER BY j.id DESC LIMIT 1) AS previous_ai_reasoning,
                                 (SELECT validity FROM intervention_validity v WHERE v.interaction_id = i.id) AS intervention_validity
                               FROM ai_interactions i JOIN responses r ON r.id = i.response_id
                               JOIN participants p ON p.id = r.participant_id ORDER BY i.id`);

  const critical_evaluations = all(`SELECT c.response_id, p.code AS participant_code, r.task_id, c.agrees, c.believes_correct,
                                      c.reasoning_correct, c.ignored_requirements, c.context_suitable, c.tradeoffs_considered, c.errors_found, c.accepted_parts, c.modified_parts, c.decision, c.justification,
                                      c.started_at, c.submitted_at
                                    FROM critical_evaluations c JOIN responses r ON r.id = c.response_id
                                    JOIN participants p ON p.id = r.participant_id ORDER BY c.id`);

  const critical_evaluation_versions = all(`SELECT v.id AS evaluation_version_id, v.response_id, p.code AS participant_code, v.evaluated_ai_interaction_id,
                                               v.status, v.invalidated_at, v.invalidation_reason, v.evaluation_json, v.submitted_at
                                            FROM critical_evaluation_versions v JOIN responses r ON r.id = v.response_id
                                            JOIN participants p ON p.id = r.participant_id ORDER BY v.id`);
  const workflow_events = all(`SELECT e.id AS event_id, p.code AS participant_code, e.response_id, e.event_type, e.outcome, e.policy_version, e.detail, e.at
                               FROM workflow_events e LEFT JOIN participants p ON p.id = e.participant_id ORDER BY e.id`);
  const technical_test_runs = all('SELECT * FROM technical_test_runs ORDER BY id');
  const technical_test_results = all('SELECT * FROM technical_test_results ORDER BY run_id, test_id');

  // evaluator_id is the internal numeric id (pseudonymous), enough for inter-rater analysis.
  const human_scores = all(`SELECT a.id AS assignment_id, a.evaluator_id, a.response_id, p.code AS participant_code, r.condition,
                              r.phase, r.task_id, a.answer_kind, c.key AS criterion, h.score, c.max_score, a.comment, a.completed_at
                            FROM human_scores h JOIN eval_assignments a ON a.id = h.assignment_id
                            JOIN rubric_criteria c ON c.id = h.criterion_id JOIN responses r ON r.id = a.response_id
                            JOIN participants p ON p.id = r.participant_id ORDER BY a.id, c.sort_order`);

  const tasks = all(`SELECT t.id AS task_id, t.bank, b.status AS bank_status, json_extract(meta, '$.review_status') AS validation_status, b.id AS question_version, external_id AS item_id, json_extract(meta, '$.form') AS form,
                       json_extract(meta, '$.topic_id') AS topic_id, json_extract(meta, '$.topic') AS topic, json_extract(meta, '$.correct_option_id') AS correct_option_id,
                       json_extract(meta, '$.reference_rationale') AS expert_explanation, json_extract(meta, '$.expected_tradeoff') AS expected_tradeoff, json_extract(meta, '$.intended_difficulty') AS difficulty, justify, phase, task_set, category, ai_misleading, ai_planted_answer, t.title, answer_type, correct_answer, tolerance, time_limit_sec, sort_order, active
                     FROM tasks t LEFT JOIN banks b ON b.id = t.bank ORDER BY t.bank, phase DESC, sort_order, t.id`);

  const intervention_codes = all(`SELECT c.interaction_id, i.response_id, p.code AS participant_code, r.task_id, c.code, c.coded_at
                                  FROM intervention_codes c JOIN ai_interactions i ON i.id = c.interaction_id JOIN responses r ON r.id = i.response_id
                                  JOIN participants p ON p.id = r.participant_id ORDER BY c.interaction_id, c.code`)

    .map((c) => ({ ...c, category: INTERVENTION_GROUP[c.code] ?? null }));

  return { participants, responses, ai_interactions, critical_evaluations, critical_evaluation_versions, workflow_events, technical_test_runs, technical_test_results, human_scores, tasks, intervention_codes };
}

const cell = (v) => {
  if (v == null) return '';
  let s = String(v);
  // Neutralise spreadsheet formula injection from free-text participant input.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !Number.isFinite(Number(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCSV(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}

export async function toXLSX(sets) {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sets)) {
    const ws = wb.addWorksheet(name.slice(0, 31));
    if (!rows.length) continue;
    ws.columns = Object.keys(rows[0]).map((k) => ({ header: k, key: k, width: Math.min(40, Math.max(10, k.length + 2)) }));
    ws.addRows(rows);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  return wb.xlsx.writeBuffer();
}
