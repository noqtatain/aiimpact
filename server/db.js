import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

// The database must live OUTSIDE the app folder: hosts such as Hostinger replace that folder on every redeploy,
// which would wipe all study data. Default: ~/aiimpact-data/study.db (override with DB_FILE). A database left in
// the old place (./data/study.db) is copied there once, never deleted.
const legacy = path.resolve('data/study.db');
const file = process.env.DB_FILE || path.join(homedir(), 'aiimpact-data', 'study.db');
// Remember this before opening SQLite: opening a missing file creates it.  We only take a
// pre-migration snapshot of an existing study database, never of a fresh install.
const existingDatabase = file !== ':memory:' && existsSync(file);
if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
if (!process.env.DB_FILE && !existsSync(file) && existsSync(legacy))
  for (const ext of ['', '-wal', '-shm']) if (existsSync(legacy + ext)) copyFileSync(legacy + ext, file + ext);

export const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('admin','evaluator','participant')),
  username TEXT NOT NULL UNIQUE,          -- staff login name, or participant code
  password_hash TEXT NOT NULL,            -- scrypt; participants: hashed access key
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- Anonymous research identity. No names, emails or contact details are stored.
CREATE TABLE IF NOT EXISTS participants (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,              -- anonymous research ID used in all analysis/exports
  display_name TEXT,                      -- name typed at entry; identifiable: admin view only, never exported
  condition_order TEXT,                   -- JSON, e.g. [2,3,1,4] (balanced Latin square row)
  round INTEGER NOT NULL DEFAULT 0,       -- 0-based index into condition_order
  round_ack INTEGER NOT NULL DEFAULT -1,  -- last round whose intro screen was acknowledged
  condition INTEGER CHECK (condition BETWEEN 1 AND 4), -- condition of the current round
  status TEXT NOT NULL DEFAULT 'registered'
    CHECK (status IN ('registered','consented','profiled','main','final','completed','withdrawn')),
  demographics TEXT,                      -- JSON, fields defined in settings.demographic_fields
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  started_at TEXT,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY,
  participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  consent_version TEXT NOT NULL,
  consent_text_sha256 TEXT NOT NULL,
  agreed_at TEXT NOT NULL,
  withdrawn_at TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  phase TEXT NOT NULL CHECK (phase IN ('main','final')),
  category TEXT NOT NULL CHECK (category IN ('logical','analytical','critical','general','scenario')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  task_set INTEGER CHECK (task_set BETWEEN 1 AND 4), -- main tasks: which round's set; null for final
  answer_type TEXT NOT NULL CHECK (answer_type IN ('open','choice','numeric','exact')),
  options TEXT,                           -- JSON array for 'choice'
  correct_answer TEXT,                    -- null for open-ended
  tolerance REAL,                         -- numeric only
  time_limit_sec INTEGER,                 -- soft limit, null = none
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- One row per participant per task. "step" is the server-side state machine.
CREATE TABLE IF NOT EXISTS responses (
  id INTEGER PRIMARY KEY,
  participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  phase TEXT NOT NULL,
  round INTEGER,                          -- 1..4 for main tasks, null for final assessment
  condition INTEGER,                      -- condition of that round; null for final assessment
  step TEXT NOT NULL CHECK (step IN ('initial','ai','evaluate','final','done')),
  started_at TEXT NOT NULL,
  initial_answer TEXT,
  initial_submitted_at TEXT,
  ai_unlocked_at TEXT,
  eval_opened_at TEXT,                    -- condition 4: critical-evaluation form opened
  final_answer TEXT,
  final_submitted_at TEXT,
  time_initial_ms INTEGER,
  time_total_ms INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  answer_changed INTEGER,                 -- 1 if final differs from initial
  edit_distance INTEGER,                  -- Levenshtein(initial, final)
  ai_decision TEXT CHECK (ai_decision IN ('accept','modify','reject')),
  mental_effort INTEGER CHECK (mental_effort BETWEEN 1 AND 9),
  auto_score_initial REAL,
  auto_score_final REAL,
  UNIQUE (participant_id, task_id)
);

CREATE TABLE IF NOT EXISTS ai_interactions (
  id INTEGER PRIMARY KEY,
  response_id INTEGER NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  step TEXT NOT NULL,
  prompt TEXT NOT NULL,
  response_text TEXT,
  provider TEXT NOT NULL,
  model TEXT,
  requested_at TEXT NOT NULL,
  responded_at TEXT,
  latency_ms INTEGER,
  input_tokens INTEGER,
  output_tokens INTEGER,
  stop_reason TEXT,
  error TEXT
);

CREATE TABLE IF NOT EXISTS critical_evaluations (
  id INTEGER PRIMARY KEY,
  response_id INTEGER NOT NULL UNIQUE REFERENCES responses(id) ON DELETE CASCADE,
  agrees TEXT NOT NULL CHECK (agrees IN ('yes','partly','no')),
  believes_correct TEXT NOT NULL CHECK (believes_correct IN ('yes','unsure','no')),
  errors_found TEXT NOT NULL,
  accepted_parts TEXT NOT NULL,
  modified_parts TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('accept','modify','reject')),
  justification TEXT NOT NULL,
  started_at TEXT,
  submitted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rubric_criteria (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  max_score INTEGER NOT NULL DEFAULT 4,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- Evaluators score a specific answer (initial or final) blind to participant and condition.
CREATE TABLE IF NOT EXISTS eval_assignments (
  id INTEGER PRIMARY KEY,
  evaluator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  response_id INTEGER NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  answer_kind TEXT NOT NULL CHECK (answer_kind IN ('initial','final')),
  assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT,
  comment TEXT,
  UNIQUE (evaluator_id, response_id, answer_kind)
);

CREATE TABLE IF NOT EXISTS human_scores (
  assignment_id INTEGER NOT NULL REFERENCES eval_assignments(id) ON DELETE CASCADE,
  criterion_id INTEGER NOT NULL REFERENCES rubric_criteria(id),
  score INTEGER NOT NULL,
  PRIMARY KEY (assignment_id, criterion_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL                     -- JSON
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  action TEXT NOT NULL,
  details TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
`);

// Back up an existing study before any additive HITL-IPS migration runs.  WAL is
// checkpointed so the snapshot is a consistent, restorable SQLite file.
db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
const hitlMigration = 'hitl_ips_evidence_v1';
if (existingDatabase && !db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(hitlMigration)) {
  db.exec('PRAGMA wal_checkpoint(FULL)');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  copyFileSync(file, `${file}.pre-${hitlMigration}-${stamp}.bak`);
}

// Additive migrations: new columns are added in place, so existing study data is kept.
function addColumn(table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('responses', 'confidence_initial', 'INTEGER');      // 0–100, self-rated before AI (C3/C4)
addColumn('responses', 'confidence_final', 'INTEGER');        // 0–100, self-rated with the submitted answer
addColumn('responses', 'focus_losses', 'INTEGER NOT NULL DEFAULT 0'); // times the participant left the page during the task
addColumn('tasks', 'ai_misleading', 'INTEGER NOT NULL DEFAULT 0');    // AI deliberately argues for a wrong answer (deception: needs ethics approval + debrief)
addColumn('tasks', 'ai_planted_answer', 'TEXT');               // the wrong answer the AI argues for
addColumn('participants', 'self_estimate', 'INTEGER');         // end of study: "how many do you think you got right?" (count)
addColumn('participants', 'self_estimate_total', 'INTEGER');
addColumn('participants', 'performance_interpretation', 'TEXT'); // immutable, evidence-bound completion narrative (JSON)
addColumn('participants', 'performance_interpreted_at', 'TEXT');
// Question banks: each participant is bound to the bank active when they started, so banks never mix.
addColumn('tasks', 'bank', "TEXT NOT NULL DEFAULT 'sample'");
addColumn('tasks', 'external_id', 'TEXT');                    // bank's own item id, e.g. M1-01
addColumn('tasks', 'justify', 'INTEGER NOT NULL DEFAULT 0');   // choice + short written justification (human-scored reasoning)
addColumn('tasks', 'meta', 'TEXT');                            // JSON scoring key/metadata: staff only, never sent to participants
addColumn('responses', 'justification_initial', 'TEXT');
addColumn('responses', 'justification_final', 'TEXT');
addColumn('participants', 'bank', 'TEXT');                     // null = not started yet
addColumn('participants', 'form_order', 'TEXT');               // JSON task-set per round, e.g. [3,1,4,2]; null = [1,2,3,4]
addColumn('rubric_criteria', 'bank', "TEXT NOT NULL DEFAULT 'sample'");
db.exec(`CREATE TABLE IF NOT EXISTS banks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','frozen')), -- frozen = expert review and pilot done
  info TEXT,                                                -- JSON: design notes, sources
  imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT OR IGNORE INTO banks (id, title, status) VALUES ('sample', 'Sample reasoning tasks (placeholders)', 'draft');`);
// Participants who started before banks existed used the sample tasks: pin them there so they never switch mid-study.
db.exec("UPDATE participants SET bank = 'sample' WHERE bank IS NULL AND started_at IS NOT NULL");
addColumn('banks', 'design', "TEXT NOT NULL DEFAULT 'classic'"); // 'classic' (4 conditions) | 'hitl3' (human only / AI only / human-in-the-loop)
addColumn('responses', 'mode', 'TEXT');                        // how this item was worked: solo, ai_free, attempt_ai, attempt_ai_review, ai_only, hitl
addColumn('responses', 'ai_answer', 'TEXT');                   // option the AI chose in its automatic answer (ai_only / hitl)
addColumn('responses', 'auto_score_ai', 'REAL');               // was the AI's own answer correct?
addColumn('responses', 'ai_answer_final', 'TEXT');             // human in the loop: the AI's answer after the human's feedback (latest it stated)
addColumn('responses', 'auto_score_ai_final', 'REAL');
addColumn('ai_interactions', 'choice', 'TEXT');                // option this AI reply recommended ("Final answer: X"), when it named one
addColumn('responses', 'justification_source', 'TEXT');        // 'participant' | 'ai' (AI only: the AI's own explanation is recorded as the justification)
addColumn('responses', 'ai_planted', 'INTEGER');               // 1 = the AI was deliberately wrong on THIS response (deception actually applied); null = older rows
addColumn('participants', 'simulated', 'INTEGER NOT NULL DEFAULT 0'); // 1 = took part while the AI was the demo mock: kept apart from real study data
addColumn('critical_evaluations', 'reasoning_correct', 'TEXT'); // human in the loop review: is the AI's reasoning technically correct? yes/unsure/no
addColumn('critical_evaluations', 'ignored_requirements', 'TEXT'); // requirements or constraints the AI ignored ("none" if none)
// Researcher coding of each human message in the human-in-the-loop dialogue (one row per message per category).
db.exec(`CREATE TABLE IF NOT EXISTS intervention_codes (
  interaction_id INTEGER NOT NULL REFERENCES ai_interactions(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  coded_by INTEGER REFERENCES users(id),
  coded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (interaction_id, code)
)`);
export const INTERVENTION_CODES = ['context_clarification', 'requirement_identification', 'error_detection', 'technical_correction',
  'tradeoff_discussion', 'revision_request', 'critical_evaluation'];
// The framework's five intervention categories (Table 4); each fine-grained code belongs to one. "Final ownership"
// is the participant's accept / modify / reject decision, recorded on every C3 response (critical_evaluations.decision).
export const INTERVENTION_GROUP = { context_clarification: 'context_clarification', requirement_identification: 'context_clarification',
  error_detection: 'technical_challenge', technical_correction: 'technical_challenge', tradeoff_discussion: 'tradeoff_reasoning',
  revision_request: 'revision_and_review', critical_evaluation: 'revision_and_review' };
// Researcher's judgement of whether a human message was technically valid (separate from its categories).
db.exec(`CREATE TABLE IF NOT EXISTS intervention_validity (
  interaction_id INTEGER PRIMARY KEY REFERENCES ai_interactions(id) ON DELETE CASCADE,
  validity TEXT NOT NULL CHECK (validity IN ('valid', 'partly', 'invalid', 'not_applicable')),
  coded_by INTEGER REFERENCES users(id),
  coded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);
addColumn('ai_interactions', 'prompt_version', 'TEXT');        // system-prompt setting + hash of its text, e.g. ai_system_prompt_c3@1a2b3c4d
addColumn('ai_interactions', 'attempts', 'INTEGER');           // provider calls made (1 = first try succeeded; >1 = retried after a failure)
addColumn('critical_evaluations', 'context_suitable', 'TEXT'); // C3 review: does the recommendation suit the scenario's context? yes/unsure/no
addColumn('critical_evaluations', 'tradeoffs_considered', 'TEXT'); // C3 review: are the architectural trade-offs handled? yes/unsure/no

// HITL-IPS evidence additions.  These are intentionally additive: no participant response,
// transcript, or earlier evaluation is rewritten by a migration.
addColumn('responses', 'mental_effort_initial', 'INTEGER');
addColumn('responses', 'policy_version', 'TEXT');
addColumn('responses', 'task_version', 'TEXT');
addColumn('participants', 'classification', "TEXT NOT NULL DEFAULT 'HUMAN_PARTICIPANT'");
addColumn('participants', 'workflow_design', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS workflow_events (
  id INTEGER PRIMARY KEY,
  participant_id INTEGER REFERENCES participants(id) ON DELETE CASCADE,
  response_id INTEGER REFERENCES responses(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('accepted','rejected','info')),
  policy_version TEXT,
  detail TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS critical_evaluation_versions (
  id INTEGER PRIMARY KEY,
  response_id INTEGER NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  evaluated_ai_interaction_id INTEGER REFERENCES ai_interactions(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('valid','invalidated')),
  invalidated_at TEXT,
  invalidation_reason TEXT,
  evaluation_json TEXT NOT NULL,
  submitted_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS technical_test_runs (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL,
  application_version TEXT NOT NULL,
  executed_at TEXT NOT NULL,
  completed_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('running','passed','failed')),
  notes TEXT
);
CREATE TABLE IF NOT EXISTS technical_test_results (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES technical_test_runs(id) ON DELETE CASCADE,
  test_id TEXT NOT NULL,
  expected_behavior TEXT NOT NULL,
  observed_behavior TEXT,
  status TEXT NOT NULL CHECK (status IN ('pass','fail','not_executed')),
  executed_at TEXT,
  evidence TEXT,
  defects TEXT,
  corrections TEXT,
  retest_result TEXT,
  UNIQUE(run_id, test_id)
);`);

db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(hitlMigration, new Date().toISOString());


export const now = () => new Date().toISOString();
export const one = (sql, ...p) => db.prepare(sql).get(...p);
export const all = (sql, ...p) => db.prepare(sql).all(...p);
export const run = (sql, ...p) => db.prepare(sql).run(...p);

export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function getSetting(key) {
  const row = one('SELECT value FROM settings WHERE key = ?', key);
  return row ? JSON.parse(row.value) : DEFAULT_SETTINGS[key];
}
export function setSetting(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key, JSON.stringify(value));
}
export function allSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of all('SELECT key, value FROM settings')) out[r.key] = JSON.parse(r.value);
  return out;
}

export function audit(userId, action, details) {
  run('INSERT INTO audit_log (user_id, action, details) VALUES (?, ?, ?)', userId ?? null, action,
    details ? JSON.stringify(details) : null);
}

// Immutable, participant-facing workflow evidence.  This captures both permitted state
// transitions and rejected gate attempts; it is separate from the staff audit log.
export function evidenceForUser(userId, eventType, outcome, detail = {}, responseId = null) {
  const participant = userId == null ? null : one('SELECT id FROM participants WHERE user_id = ?', userId);
  run(`INSERT INTO workflow_events (participant_id, response_id, event_type, outcome, policy_version, detail)
       VALUES (?, ?, ?, ?, ?, ?)`, participant?.id ?? null, responseId, eventType, outcome,
    DEFAULT_SETTINGS.workflow_policy_version, JSON.stringify(detail));
}

// Every research-protocol decision the brief leaves open lives here and is editable in Admin → Settings.
export const DEFAULT_SETTINGS = {
  study_title: 'Human-in-the-Loop Generative AI for Software Architecture Problem-Solving: A Controlled Within-Subject Experiment',
  study_info: 'This study examines what a person adds when they work actively with a generative AI system on Software Architecture problems: clarifying the context, spotting errors, asking for revisions and critically reviewing the AI\'s answers. You will solve 15 multiple-choice problems in three rounds, each with a different way of working: on your own, with the AI\'s answer used directly, and together with the AI. Participation takes approximately 30–45 minutes. [Replace with the ethics-approved participant information sheet.]',
  consent_version: 'v0-DRAFT',
  consent_text: 'DRAFT — replace with the ethics-approved consent form before collecting real data.\n\n1. I have read and understood the participant information.\n2. I understand participation is voluntary and I can withdraw at any time without giving a reason.\n3. I understand my data will be stored under an anonymous participant code and used for research analysis.\n4. I agree that my prompts to the AI assistant and its responses will be recorded.\n5. I agree to take part in this study.',
  instructions_general: 'The study has four rounds of problems. Each round uses a different way of working, which is explained at the start of the round. After the four rounds there is a short final set that you complete on your own. Work through each problem carefully. Your timing is recorded, but accuracy and reasoning matter more than speed. Please work alone and do not use other websites, tools or AI services.',
  condition_instructions: {
    1: 'In this round, solve each problem entirely on your own. No AI assistant is available.',
    2: 'In this round, an AI assistant is available from the start of every problem. You may ask it anything that helps, then submit your answer.',
    3: 'In this round, first submit your own answer to each problem. After that, an AI assistant becomes available and you may revise your answer before submitting a final version.',
    4: 'In this round, first submit your own answer. Then use the AI assistant, critically evaluate its response using a short form, and submit your final answer.',
  },
  final_intro: 'You have finished all four rounds. You are now starting the final set of problems. These are new problems. No AI assistance is available in this part for any participant. Please work entirely on your own.',
  completion_message: 'Thank you. Your participation is complete and your responses have been saved. Below is a summary of how you did in each round.',
  demographic_fields: [
    { key: 'age_band', label: 'Age range', options: ['18–24', '25–34', '35–44', '45–54', '55+', 'Prefer not to say'] },
    { key: 'education', label: 'Highest education level', options: ['Secondary', 'Undergraduate', 'Postgraduate (Masters)', 'Doctorate', 'Other', 'Prefer not to say'] },
    { key: 'background', label: 'Main background', options: ['Technical / engineering', 'Science', 'Business', 'Humanities / social sciences', 'Health', 'Other', 'Prefer not to say'] },
    { key: 'ai_usage', label: 'How often do you use generative AI tools?', options: ['Never', 'Less than monthly', 'Monthly', 'Weekly', 'Daily'] },
    { key: 'specialisation', label: 'Specialisation', options: ['Software engineering', 'Computer science', 'Information systems', 'Computer / electrical engineering', 'Data science / AI', 'Other', 'Prefer not to say'] },
    { key: 'se_experience', label: 'Professional software engineering experience', options: ['None (student)', 'Less than 1 year', '1–3 years', '4–7 years', '8+ years', 'Prefer not to say'] },
  ],
  cognitive_load_enabled: true,           // Paas 9-point mental-effort item after each task
  confidence_enabled: true,               // 0–100% confidence with every answer (judge–advisor paradigm)
  self_estimate_enabled: true,            // end-of-study estimate of own score (calibration)
  // Human-in-the-loop design (banks with design 'hitl3'): 1 human only · 2 AI only · 3 human-in-the-loop.
  hitl_condition_instructions: {
    1: 'In this round, solve each problem entirely on your own. No AI assistance is available.',
    2: 'In this round, the AI assistant receives each problem with all its details and gives its answer. You submit the AI\'s answer as it is, without changing it, and say how confident you are in it.',
    3: 'In this round you work with the AI as the human in the loop. The AI receives each problem with all its details, gives a first answer and asks you questions to understand the problem better. Answer its questions, give it feedback and ask it to revise its answer, at least twice. The AI will revise its answer or explain why it keeps it. Then review the result with a short form and give your final answer: keep, correct or change it, and justify your choice.',
  },
  hitl_min_followups: 2,
  hitl_min_message_chars: 15,             // a feedback message shorter than this does not count (no empty / "ok" rounds)
  // Deliberately wrong AI answers (deception) are applied to real participants only once this is ticked in Settings.
  // Demo/mock sessions always get them, so the flow can be tested before approval.
  deception_approved: false,
  analytics_link: true,                   // show the "Analytics" shortcut in the study header (opens staff analytics in a new tab; staff sign-in required)
  hitl_instructions_general: 'The study has three rounds of five Software Architecture problems. Each round uses a different way of working, which is explained at the start of the round: on your own, with the AI\'s answer used directly, and working together with the AI as the human in the loop. For every problem, read the scenario, choose the best option under its stated constraints, and (where asked) justify your choice and mention one trade-off. Accuracy and reasoning matter more than speed. Please work alone and do not use other websites, tools or AI services.',
  // Separate system prompts per condition (human-in-the-loop design). The problem text is appended automatically.
  ai_system_prompt_c2: 'You are an AI assistant answering a Software Architecture problem on your own. Analyse the scenario and its constraints, choose the single best option, and give a clear, technically precise justification in 3–6 sentences that names the key constraint and one trade-off.',
  ai_system_prompt_c3: 'You are an AI assistant working with a human in the loop on a Software Architecture problem. In your first reply, give your recommended option with a brief technical justification, state the architectural assumptions you are making, then ask the human one or two short questions about the scenario, its constraints or their priorities that could change the answer. In later replies, use the human\'s answers and feedback. Change your recommendation only when their feedback gives a valid technical reason, and say exactly what changed and why. If their feedback is not technically valid, do not simply agree: keep your recommendation and explain the technical reasons. Ask further questions when something is unclear.',                  // feedback / revision rounds with the AI required in the human-in-the-loop condition before the review
  ai_style: 'answer',                     // 'answer' (gives solutions) | 'tutor' (hints and questions only, never the final answer)
  debrief_text: 'Debrief: on some questions in this study the AI assistant was deliberately set to give a wrong answer. This was done to study how people evaluate AI advice. It does not reflect on you. Please do not tell future participants. If you have questions, contact the research team.',
  record_ai_decision_conditions_2_3: true,// ask accept/modify/reject on final submit if AI was used
  study_design: 'within',                 // 'within': every participant does all 4 conditions (one per round, Latin square)
                                          // 'between': each participant is assigned ONE condition (balanced, or pre-assigned by admin)
  active_bank: 'SA-DRAFT-0.1',            // question bank new participants start on: the 3-stage human-in-the-loop bank
  participant_access: 'name',             // 'name': join by typing a name | 'code': admin-issued anonymous ID + access key (no names stored)
  ai_provider: 'mock',                    // 'anthropic' | 'mock' (development only)
  workflow_policy_version: 'HITL-IPS-1.0',
  workflow_design: 'hitl_ips',
  research_testing_mode: false,           // labels scripted technical sessions; excluded from human analytics
  ai_model: 'claude-opus-5-5',
  ai_effort: 'medium',
  ai_max_tokens: 4000,
  ai_include_task_context: true,
  ai_system_prompt: 'You are an AI assistant helping a participant in a problem-solving study. Answer their questions clearly and concisely. You may propose full solutions when asked.',
  ai_max_prompts_per_task: 20,
  evaluators_per_answer: 2,
  retention_note: 'Research data is retained for the period stated in the ethics approval, then deleted. [Set this to your approved retention period.]',
};

// Demographic fields added after the first release: appended to a saved list that lacks them.
{
  const row = db.prepare("SELECT value FROM settings WHERE key = 'demographic_fields'").get();
  if (row) {
    const f = JSON.parse(row.value), add = DEFAULT_SETTINGS.demographic_fields.filter((d) => !f.some((x) => x.key === d.key));
    if (add.length) db.prepare("UPDATE settings SET value = ? WHERE key = 'demographic_fields'").run(JSON.stringify([...f, ...add]));
  }
}
