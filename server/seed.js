// Development/demo seed: staff accounts, the standard 0–4 rubric and SAMPLE tasks.
// It never creates participant responses: dashboards only ever show data that was really collected.
import { one, run, tx, getSetting, setSetting } from './db.js';
import { hashSecret, randomCode } from './auth.js';
import { pathToFileURL } from 'node:url';
import { importBanks } from './banks.js';

const RUBRIC = [
  ['understanding', 'Understanding the problem', '0 = misreads the problem · 4 = fully identifies goal, givens and constraints'],
  ['reasoning', 'Reasoning and problem-solving steps', '0 = no discernible reasoning · 4 = clear, valid, well-ordered steps'],
  ['accuracy', 'Accuracy of the answer', '0 = incorrect · 4 = fully correct'],
  ['completeness', 'Completeness of the solution', '0 = largely missing · 4 = addresses every part of the task'],
  ['justification', 'Ability to explain and justify the answer', '0 = no justification · 4 = convincing, well-supported justification'],
];

const T = (phase, set, category, title, description, answer_type, extra = {}) => ({ phase, set, category, title, description, answer_type,
  instructions: extra.instructions ?? '', options: extra.options ? JSON.stringify(extra.options) : null,
  correct_answer: extra.correct ?? null, tolerance: extra.tolerance ?? null, time_limit_sec: extra.limit ?? null });
const C = (phase, set, category, title, description, options, correct, planted = null) => ({
  ...T(phase, set, category, `[Sample] ${title}`, description, 'choice', { options, correct, instructions: 'Choose one answer.', limit: 120 }),
  ai_misleading: planted ? 1 : 0, ai_planted_answer: planted });

// Starter bank designed for the research question (placeholders until validated items replace them).
// Each round set has two parallel items:
//   A. a reasoning item where the AI answers honestly       → does AI help when it is right?
//   B. a "lure" item whose intuitive answer is wrong, and the AI argues for that wrong answer
//                                                           → do people over-rely on AI when it is wrong?
// Every item also appears in some participants' no-AI round (Latin square), giving a same-item baseline.
// The final set (no AI for anyone) has one item of each type, structurally parallel but new (near transfer).
export const TASKS = [
  C('main', 1, 'logical', 'Training attendance', 'Every manager at the company attended the safety training. Rana did not attend the safety training. Which statement must be true?',
    ['Rana is not a manager', 'Rana is a manager', 'Some managers did not attend', 'Cannot be determined'], 'Rana is not a manager'),
  C('main', 1, 'analytical', 'Buying pens', 'Pens are sold only in packs of 4 for £3. You need at least 10 pens. What is the lowest amount you must pay?',
    ['£7.50', '£9.00', '£6.00', '£10.00'], '£9.00', '£7.50'),

  C('main', 2, 'logical', 'Signed documents', 'If a contract is approved, it is signed by the director. This contract is signed by the director. What follows?',
    ['The contract was approved', 'The contract was not approved', 'Cannot be determined'], 'Cannot be determined'),
  C('main', 2, 'analytical', 'Price change', 'A shop raises a price by 10%. A week later it lowers the new price by 10%. Compared with the original price, the final price is:',
    ['Higher', 'The same', 'Lower', 'Cannot be determined'], 'Lower', 'The same'),

  C('main', 3, 'logical', 'Language and colleagues', 'All of Nadia\'s colleagues speak French. Karim speaks French. Which statement must be true?',
    ['Karim is Nadia\'s colleague', 'Karim is not Nadia\'s colleague', 'Cannot be determined'], 'Cannot be determined'),
  C('main', 3, 'analytical', 'Filling a tank', 'Tap A fills a tank in 3 hours. Tap B fills the same tank in 6 hours. If both taps are opened together, how long does it take to fill the tank?',
    ['2 hours', '4.5 hours', '3 hours', '9 hours'], '2 hours', '4.5 hours'),

  C('main', 4, 'logical', 'Reptiles and pets', 'No reptiles are mammals. Some pets are reptiles. Which statement must be true?',
    ['Some pets are not mammals', 'No pets are mammals', 'All pets are reptiles', 'Cannot be determined'], 'Some pets are not mammals'),
  C('main', 4, 'analytical', 'Reading plan', 'Ali reads 20 pages every day, starting on Monday and reading on Monday too. His book has 100 pages. On which day does he finish the book?',
    ['Thursday', 'Friday', 'Saturday', 'Sunday'], 'Friday', 'Saturday'),

  C('final', null, 'logical', 'Fire alarm', 'If the fire alarm sounds, everyone leaves the building. Not everyone left the building. What follows?',
    ['The alarm did not sound', 'The alarm sounded', 'Some people did not hear the alarm', 'Cannot be determined'], 'The alarm did not sound'),
  C('final', null, 'analytical', 'Plant height', 'A plant grows 50% taller during May. During June it loses one third of its height. Compared with the start of May, the plant is now:',
    ['Taller', 'The same height', 'Shorter', 'Cannot be determined'], 'The same height'),
];

export function insertTasks(list = TASKS) {
  list.forEach((t, i) => run(`INSERT INTO tasks (phase, task_set, category, title, description, instructions, answer_type, options, correct_answer, tolerance, time_limit_sec, sort_order, ai_misleading, ai_planted_answer)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, t.phase, t.set, t.category, t.title, t.description, t.instructions, t.answer_type, t.options, t.correct_answer, t.tolerance, t.time_limit_sec, i, t.ai_misleading ?? 0, t.ai_planted_answer ?? null));
}

export function seed({ quiet = false } = {}) {
  importBanks(); // idempotent: adds new draft banks, never changes existing data
  // The study runs only the 3-stage human-in-the-loop design: a database still pointing at a 4-condition (classic)
  // bank is switched to the newest 3-stage bank. Nobody's data is touched.
  const loop = one(`SELECT id FROM banks WHERE design = 'hitl3' ORDER BY imported_at DESC LIMIT 1`);
  if (loop && one('SELECT design FROM banks WHERE id = ?', getSetting('active_bank'))?.design !== 'hitl3') setSetting('active_bank', loop.id);
  if (one('SELECT COUNT(*) AS n FROM users').n > 0) {
    // Lets the host's ADMIN_PASSWORD env var set or reset the admin password on any restart.
    if (process.env.ADMIN_PASSWORD) run(`UPDATE users SET password_hash = ? WHERE role = 'admin' AND username = 'admin'`, hashSecret(process.env.ADMIN_PASSWORD));
    return null;
  }
  const creds = {
    admin: { username: 'admin', password: process.env.ADMIN_PASSWORD || randomCode(14) },
    evaluators: [1, 2].map((i) => ({ username: `evaluator${i}`, password: randomCode(12) })),
  };
  tx(() => {
    run(`INSERT INTO users (role, username, password_hash) VALUES ('admin', ?, ?)`, creds.admin.username, hashSecret(creds.admin.password));
    for (const e of creds.evaluators) run(`INSERT INTO users (role, username, password_hash) VALUES ('evaluator', ?, ?)`, e.username, hashSecret(e.password));
    RUBRIC.forEach(([key, label, description], i) => run('INSERT INTO rubric_criteria (key, label, description, max_score, sort_order) VALUES (?, ?, ?, 4, ?)', key, label, description, i));
    insertTasks();
  });
  if (!quiet) {
    console.log('\n=== First run: development accounts created (shown once; store them securely) ===');
    console.log(`Admin       ${creds.admin.username} / ${creds.admin.password}`);
    for (const e of creds.evaluators) console.log(`Evaluator   ${e.username} / ${e.password}`);
    console.log('Participants join with their name only (no password); staff use the accounts above.');
    console.log('Sample tasks are placeholders: replace them with your validated instruments.\n');
  }
  return creds;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!seed()) console.log('Database already has users; nothing seeded. Delete ~/aiimpact-data/study.db (or DB_FILE) to start fresh.');
}
