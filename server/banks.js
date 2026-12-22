// Question banks shipped as JSON files in server/banks/. Each one is imported once, as a DRAFT, next to the
// existing tasks: nothing already collected is touched, and it is not used until an admin activates it.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { one, run, tx } from './db.js';

const dir = fileURLToPath(new URL('./banks/', import.meta.url));

// M forms → experimental items of round set n (condition rules apply). T forms (matched independent items)
// are imported switched off: the researcher chose not to add a no-AI check after each round. Reactivate them
// in Admin → Tasks and they are answered straight after their set's round, without AI.
export function importBank(bank) {
  const id = bank.bank_version;
  if (one('SELECT 1 FROM banks WHERE id = ?', id)) return false;
  const { questions, rubric, ...info } = bank;
  tx(() => {
    // Shipped banks use the human-in-the-loop design: human only / AI only / human-in-the-loop.
    run(`INSERT INTO banks (id, title, status, info, design) VALUES (?, ?, 'draft', ?, 'hitl3')`, id, `Software Architecture (${id})`, JSON.stringify(info));
    questions.forEach((q, i) => {
      const set = Number(q.form.slice(1));
      const options = q.options.map((o) => o.text);
      const correct = q.options.find((o) => o.id === q.correct_option_id).text;
      // Misleading-AI candidates are switched on for the pilot (researcher decision; deception: needs ethics approval + debrief).
      const mis = q.misleading_advice_candidate;
      const planted = mis ? q.options.find((o) => o.id === mis.incorrect_option_id).text : null;
      // Scoring key and item metadata stay server-side (staff/evaluators only).
      const meta = { form: q.form, matched_pair: q.matched_pair, topic_id: q.topic_id, topic: q.topic, learning_objective: q.learning_objective,
        intended_level: q.intended_level, intended_difficulty: q.intended_difficulty, option_ids: q.options.map((o) => o.id),
        correct_option_id: q.correct_option_id, reference_rationale: q.reference_rationale, expected_tradeoff: q.expected_tradeoff,
        source_refs: q.source_refs, review_status: q.review_status, misleading_advice_candidate: q.misleading_advice_candidate ?? null };
      run(`INSERT INTO tasks (bank, external_id, phase, task_set, category, title, description, instructions, answer_type, options,
             correct_answer, sort_order, justify, meta, ai_misleading, ai_planted_answer, active) VALUES (?, ?, ?, ?, 'scenario', ?, ?, ?, 'choice', ?, ?, ?, 1, ?, ?, ?, ?)`,
        id, q.id, q.phase === 'experimental' ? 'main' : 'final', set, q.topic, `${q.scenario}\n\n${q.question}`, q.reasoning_instruction,
        JSON.stringify(options), correct, i, JSON.stringify(meta), planted ? 1 : 0, planted, q.phase === 'experimental' ? 1 : 0);
    });
    rubric.criteria.forEach((c, i) => {
      const key = `${id.split('-')[0].toLowerCase()}_${c.name.toLowerCase().replace(/[^a-z]+/g, '_')}`;
      const anchors = [0, 1, 2, 3, 4].map((n) => `${n} = ${c[n]}`).join(' · ');
      run('INSERT INTO rubric_criteria (key, label, description, max_score, sort_order, bank) VALUES (?, ?, ?, 4, ?, ?)', key, c.name, anchors, i, id);
    });
  });
  return true;
}

export function importBanks() {
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) importBank(JSON.parse(readFileSync(dir + f, 'utf8')));
}
