import express from 'express';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { one, all, run, now, tx, audit, evidenceForUser, allSettings, setSetting, getSetting, DEFAULT_SETTINGS, INTERVENTION_CODES } from './db.js';
import { hashSecret, verifySecret, randomCode, createSession, destroySession, sessionCookie, loadUser, requireRole, isStaffReq, cookieName,
  loginThrottled, noteLoginFailure, clearLoginFailures } from './auth.js';
import * as X from './experiment.js';
import { providers, credentialsConfigured } from './ai.js';
import { analytics } from './analytics.js';
import { datasets, toCSV, toXLSX } from './export.js';
import { seed } from './seed.js';

const { Rule } = X;
export const app = express();
const secureCookies = process.env.NODE_ENV === 'production';
app.set('trust proxy', process.env.TRUST_PROXY === '1');

app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  next();
});
app.use(express.json({ limit: '200kb' }));
app.use(loadUser);
app.use(express.static(path.resolve('public')));
app.get('/vendor/chart.umd.min.js', (_req, res) => res.sendFile(path.resolve('node_modules/chart.js/dist/chart.umd.min.js')));

// Reject cross-site state changes: SameSite=Strict cookie + JSON-only bodies, double-checked here.
app.use('/api', (req, _res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && Number(req.headers['content-length']) > 0 && !req.is('application/json'))
    return next(new Rule('JSON body required.', 415));
  next();
});

// ---------- auth ----------
// Participants enter with their name only. The server issues a UUID as their anonymous research ID and
// the browser keeps a 30-day session so the same person can resume. Staff sign in separately.
const PARTICIPANT_HOURS = 24 * 30;
// What the entry page needs to know before anyone signs in.
// Public landing page: the study's title and introduction (step 1 of the participant journey).
app.get('/api/public-config', (_req, res) => res.json({ participant_access: getSetting('participant_access'), study_title: getSetting('study_title'),
  study_intro: getSetting('study_info'), demo: getSetting('ai_provider') === 'mock', analytics_link: getSetting('analytics_link') }));

app.post('/api/join', (req, res) => {
  if (getSetting('participant_access') !== 'name') throw new Rule('Please sign in with the participant ID and access key you were given.', 403);
  // A refresh, retry, or double-click after the session has been created must resume the same record,
  // never create a second participant. This is intentionally session-based, not name matching.
  if (req.user?.role === 'participant') {
    const participant = one('SELECT code FROM participants WHERE user_id = ?', req.user.id);
    if (participant) return res.json({ role: 'participant', participant_id: participant.code, resumed: true });
  }
  if (req.user) throw new Rule('Please sign out before starting a participant session.', 403);
  const name = String(req.body?.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 60) throw new Rule('Please enter your name (2–60 characters).', 400);
  const key = `join:${req.ip}`;
  // ponytail: 30 joins per IP per 15 min; shared-network labs may need this raised.
  if (loginThrottled(key, 30)) throw new Rule('Too many new sessions from this network. Please wait a few minutes.', 429);
  noteLoginFailure(key);
  const id = tx(() => {
    let participantId;
    do participantId = randomUUID(); while (one('SELECT 1 FROM users WHERE username = ?', participantId));
    // This is an internal session principal, not a participant account: no password is created or exposed.
    const { lastInsertRowid } = run(`INSERT INTO users (role, username, password_hash) VALUES ('participant', ?, ?)`, participantId, hashSecret(randomCode(24)));
    run('INSERT INTO participants (user_id, code, display_name) VALUES (?, ?, ?)', lastInsertRowid, participantId, name);
    return { userId: Number(lastInsertRowid), participantId };
  });
  res.set('Set-Cookie', sessionCookie(createSession(id.userId, PARTICIPANT_HOURS), secureCookies, PARTICIPANT_HOURS));
  res.json({ role: 'participant', participant_id: id.participantId, resumed: false });
});

app.post('/api/login', (req, res) => {
  const { username, password, as } = req.body || {};
  const key = `${req.ip}`;
  if (loginThrottled(key)) throw new Rule('Too many failed attempts. Please wait 15 minutes.', 429);
  // Participants sign in with ID + access key only in 'code' access mode.
  const asParticipant = as === 'participant';
  if (asParticipant && getSetting('participant_access') !== 'code') throw new Rule('Participants join by entering their name.', 403);
  const name = String(username || '').trim();
  const u = one(`SELECT * FROM users WHERE username = ? AND active = 1 AND role ${asParticipant ? "= 'participant'" : "!= 'participant'"}`, asParticipant ? name.toUpperCase() : name);
  if (!u || !verifySecret(password || '', u.password_hash)) {
    noteLoginFailure(key);
    throw new Rule(asParticipant ? 'Participant ID or access key not recognised.' : 'Username or password not recognised.', 401);
  }
  clearLoginFailures(key);
  res.set('Set-Cookie', sessionCookie(createSession(u.id, asParticipant ? PARTICIPANT_HOURS : undefined), secureCookies, asParticipant ? PARTICIPANT_HOURS : undefined, !asParticipant));
  if (!asParticipant) audit(u.id, 'login');
  res.json({ role: u.role, username: u.username });
});
app.post('/api/logout', (req, res) => {
  destroySession(req.token);
  res.set('Set-Cookie', `${cookieName(isStaffReq(req))}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`).json({ ok: true });
});
app.get('/api/me', (req, res) => res.json(req.user ? { role: req.user.role, username: req.user.username } : null));

// ---------- participant ----------
const P = express.Router();
P.use(requireRole('participant'));
// Every view first lets the AI answer the open item when the design has the AI answer first (human-in-the-loop banks).
const view = async (id) => { X.state(id); await X.ensureAutoAnswer(id); return X.state(id); };
P.get('/state', async (req, res) => res.json(await view(req.user.id)));
const act = (fn, event = null) => async (req, res) => {
  await fn(req.user.id, req.body || {});
  evidenceForUser(req.user.id, event ?? `participant${req.path}`, 'accepted', { endpoint: req.path });
  res.json(await view(req.user.id));
};
P.post('/consent', act((id, b) => X.consent(id, b.agree)));
P.post('/profile', act((id, b) => X.profile(id, b.demographics)));
P.post('/start', act(X.start));
P.post('/start-round', act(X.startRound));
P.post('/start-final', act(X.startFinal));
P.post('/initial', act((id, b) => X.submitInitial(id, b.answer, b.confidence, b.justification, b.mental_effort), 'initial.submit'));
P.post('/focus-lost', (req, res) => { X.focusLost(req.user.id); res.json({ ok: true }); });
P.post('/self-estimate', act((id, b) => X.selfEstimate(id, b.estimate)));
P.post('/ai', act((id, b) => X.askAI(id, b.prompt), 'ai.request'));
P.post('/to-evaluate', act(X.toEvaluate, 'evaluation.open'));
P.post('/evaluation', act((id, b) => X.submitEvaluation(id, b), 'evaluation.submit'));
P.post('/final', act((id, b) => X.submitFinal(id, b), 'final.submit'));
P.post('/withdraw', act(X.withdraw));
app.use('/api/p', P);

// ---------- evaluator ----------
const E = express.Router();
E.use(requireRole('evaluator'));
const rubric = (bank) => all('SELECT id, key, label, description, max_score FROM rubric_criteria WHERE active = 1 AND bank = ? ORDER BY sort_order, id', bank);
const bankOfResponse = (responseId) => one('SELECT t.bank FROM responses r JOIN tasks t ON t.id = r.task_id WHERE r.id = ?', responseId).bank;
E.get('/queue', (req, res) => res.json(all(`
  SELECT a.id, a.completed_at, a.assigned_at, t.title, t.category, t.phase FROM eval_assignments a
  JOIN responses r ON r.id = a.response_id JOIN tasks t ON t.id = r.task_id
  WHERE a.evaluator_id = ? ORDER BY a.completed_at IS NOT NULL, (a.id * 2654435761 + a.evaluator_id * 40503) % 1000003`, req.user.id)));
  // ponytail: fixed pseudo-random order per evaluator (stable across reloads), so submissions are not seen in participant/condition order.
function assignmentFor(req) {
  const a = one('SELECT * FROM eval_assignments WHERE id = ? AND evaluator_id = ?', Number(req.params.id), req.user.id);
  if (!a) throw new Rule('Assignment not found.', 404);
  return a;
}
// Blind review: no participant code, condition, answer kind, AI transcript or timestamps.
E.get('/assignments/:id', (req, res) => {
  const a = assignmentFor(req);
  const r = one('SELECT * FROM responses WHERE id = ?', a.response_id);
  const { meta, bank, ...t } = one('SELECT title, category, description, instructions, answer_type, options, correct_answer, meta, bank FROM tasks WHERE id = ?', r.task_id);
  const m = meta ? JSON.parse(meta) : {};
  const scores = Object.fromEntries(all('SELECT criterion_id, score FROM human_scores WHERE assignment_id = ?', a.id).map((s) => [s.criterion_id, s.score]));
  res.json({ id: a.id, task: { ...t, options: t.options ? JSON.parse(t.options) : null, reference_rationale: m.reference_rationale ?? null, expected_tradeoff: m.expected_tradeoff ?? null },
    answer: a.answer_kind === 'initial' ? r.initial_answer : r.final_answer,
    justification: a.answer_kind === 'initial' ? r.justification_initial : r.justification_final,
    rubric: rubric(bank), scores, comment: a.comment, completed_at: a.completed_at });
});
E.post('/assignments/:id', (req, res) => {
  const a = assignmentFor(req);
  const { scores, comment } = req.body || {};
  const crit = rubric(bankOfResponse(a.response_id));
  for (const c of crit) {
    const s = scores?.[c.id];
    if (!Number.isInteger(s) || s < 0 || s > c.max_score) throw new Rule(`Please score "${c.label}" (0–${c.max_score}).`, 400);
  }
  if (comment != null && (typeof comment !== 'string' || comment.length > 5000)) throw new Rule('Comment too long.', 400);
  tx(() => {
    run('DELETE FROM human_scores WHERE assignment_id = ?', a.id);
    for (const c of crit) run('INSERT INTO human_scores (assignment_id, criterion_id, score) VALUES (?, ?, ?)', a.id, c.id, scores[c.id]);
    run('UPDATE eval_assignments SET comment = ?, completed_at = ? WHERE id = ?', comment?.trim() || null, now(), a.id);
  });
  res.json({ ok: true });
});
app.use('/api/eval', E);

// ---------- admin ----------
const A = express.Router();
A.use(requireRole('admin'));

A.get('/analytics', (req, res) => res.json(analytics(req.query)));

A.get('/participants', (req, res) => {
  res.json(all(`SELECT p.id, p.code, p.display_name, p.bank, p.condition_order, p.form_order, p.round, p.condition, p.status, p.demographics, p.created_at, p.started_at, p.completed_at,
    (SELECT COUNT(*) FROM responses r WHERE r.participant_id = p.id AND r.step = 'done' AND r.phase = 'main') AS main_done,
    (SELECT COUNT(*) FROM responses r WHERE r.participant_id = p.id AND r.step = 'done' AND r.phase = 'final') AS final_done,
    (SELECT COUNT(*) FROM ai_interactions i JOIN responses r ON r.id = i.response_id WHERE r.participant_id = p.id) AS ai_prompts
    FROM participants p ORDER BY p.id DESC`).map((p) => ({ ...p, demographics: p.demographics ? JSON.parse(p.demographics) : null })));
});
// Admin registration of anonymous participants (ID + one-time-visible access key). No names are stored.
A.post('/participants', (req, res) => {
  const count = Number(req.body?.count ?? 1);
  const condition = req.body?.condition ? Number(req.body.condition) : null;
  if (!Number.isInteger(count) || count < 1 || count > 200) throw new Rule('Count must be 1–200.', 400);
  if (condition != null && ![1, 2, 3, 4].includes(condition)) throw new Rule('Condition must be 1–4.', 400);
  const created = tx(() => Array.from({ length: count }, () => {
    let code;
    do code = `P-${randomCode(6)}`; while (one('SELECT 1 FROM users WHERE username = ?', code));
    const key = randomCode(10);
    const { lastInsertRowid } = run(`INSERT INTO users (role, username, password_hash) VALUES ('participant', ?, ?)`, code, hashSecret(key));
    run('INSERT INTO participants (user_id, code, condition) VALUES (?, ?, ?)', lastInsertRowid, code, condition);
    return { code, key, condition };
  }));
  audit(req.user.id, 'participants.create', { count, condition, codes: created.map((c) => c.code) });
  res.json(created);
});

A.get('/task-counts', (_req, res) => res.json(one(`SELECT SUM(phase='main') AS main, SUM(phase='final') AS final FROM tasks WHERE active = 1`)));

const participantById = (id) => {
  const p = one('SELECT * FROM participants WHERE id = ?', Number(id));
  if (!p) throw new Rule('Participant not found.', 404);
  return p;
};

A.get('/participants/:id', (req, res) => {
  const p = participantById(req.params.id);
  const responses = all(`SELECT r.*, t.title, t.answer_type, t.correct_answer FROM responses r JOIN tasks t ON t.id = r.task_id
                         WHERE r.participant_id = ? ORDER BY r.phase DESC, t.sort_order, t.id`, p.id).map((r) => ({
    ...r,
    ai: all('SELECT * FROM ai_interactions WHERE response_id = ? ORDER BY id', r.id),
    evaluation: one('SELECT * FROM critical_evaluations WHERE response_id = ?', r.id) ?? null,
    human: all(`SELECT a.answer_kind, a.evaluator_id, a.comment, a.completed_at, AVG(h.score) AS mean FROM eval_assignments a
                LEFT JOIN human_scores h ON h.assignment_id = a.id WHERE a.response_id = ? GROUP BY a.id`, r.id),
  }));
  res.json({ ...p, demographics: p.demographics ? JSON.parse(p.demographics) : null,
    consent: one('SELECT * FROM consents WHERE participant_id = ?', p.id) ?? null, responses });
});

// Pre-assign a condition (used by the between-subjects design). Locked once tasks start.
A.patch('/participants/:id', (req, res) => {
  const p = participantById(req.params.id);
  const c = req.body?.condition === null ? null : Number(req.body?.condition);
  if (c !== null && ![1, 2, 3, 4].includes(c)) throw new Rule('Condition must be 1–4.', 400);
  if (!['registered', 'consented', 'profiled'].includes(p.status)) throw new Rule('Condition is locked once the participant has started tasks.');
  run('UPDATE participants SET condition = ? WHERE id = ?', c, p.id);
  audit(req.user.id, 'participant.condition', { code: p.code, from: p.condition, to: c });
  res.json({ ok: true });
});

A.post('/participants/:id/reset-key', (req, res) => {
  const p = participantById(req.params.id);
  const key = randomCode(10);
  tx(() => {
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashSecret(key), p.user_id);
    run('DELETE FROM sessions WHERE user_id = ?', p.user_id);
  });
  audit(req.user.id, 'participant.reset_key', { code: p.code });
  res.json({ code: p.code, key });
});

// Retention: permanently delete participants who finished (completed or withdrew) before a date.
A.post('/retention/purge', (req, res) => {
  const { before, confirm } = req.body || {};
  if (confirm !== 'DELETE') throw new Rule('Type DELETE to confirm.', 400);
  const d = new Date(before);
  if (!before || Number.isNaN(d.getTime())) throw new Rule('Choose a valid date.', 400);
  const rows = all(`SELECT p.user_id, p.code FROM participants p WHERE p.status IN ('completed','withdrawn')
                    AND COALESCE(p.completed_at, (SELECT withdrawn_at FROM consents c WHERE c.participant_id = p.id), p.created_at) < ?`, d.toISOString());
  tx(() => rows.forEach((r) => run('DELETE FROM users WHERE id = ?', r.user_id)));
  audit(req.user.id, 'retention.purge', { before: d.toISOString(), deleted: rows.length, codes: rows.map((r) => r.code) });
  res.json({ deleted: rows.length });
});

A.post('/participants/:id/withdraw', (req, res) => {
  const p = participantById(req.params.id);
  X.withdraw(p.user_id);
  audit(req.user.id, 'participant.withdraw', { code: p.code });
  res.json({ ok: true });
});

// Erasure (e.g. withdrawal with a deletion request, or end of retention period). Irreversible.
A.delete('/participants/:id', (req, res) => {
  const p = participantById(req.params.id);
  if (req.body?.confirm !== p.code) throw new Rule('Type the participant code to confirm deletion.', 400);
  run('DELETE FROM users WHERE id = ?', p.user_id);
  audit(req.user.id, 'participant.delete', { code: p.code });
  res.json({ ok: true });
});

// Tasks
const PHASES = ['main', 'final'], CATS = ['logical', 'analytical', 'critical', 'general', 'scenario'], TYPES = ['open', 'choice', 'numeric', 'exact'];
function taskInput(b = {}) {
  const s = (v, max = 20000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const t = { phase: b.phase, category: b.category, answer_type: b.answer_type, title: s(b.title, 200), description: s(b.description),
    instructions: s(b.instructions), options: null, correct_answer: s(b.correct_answer, 2000) || null,
    tolerance: b.tolerance === '' || b.tolerance == null ? null : Number(b.tolerance),
    time_limit_sec: b.time_limit_sec === '' || b.time_limit_sec == null ? null : Number(b.time_limit_sec),
    sort_order: Number(b.sort_order) || 0, active: b.active === false || b.active === 0 ? 0 : 1,
    task_set: b.task_set === '' || b.task_set == null ? null : Number(b.task_set),
    bank: b.bank || 'sample', justify: b.justify === true || b.justify === 'on' ? 1 : 0,
    ai_misleading: b.ai_misleading === true || b.ai_misleading === 'on' ? 1 : 0, ai_planted_answer: s(b.ai_planted_answer, 2000) || null };
  if (!t.ai_misleading) t.ai_planted_answer = null;
  if (t.ai_misleading && (t.phase !== 'main' || !t.ai_planted_answer)) throw new Rule('A misleading-AI task must be a main task with a planted (wrong) answer.', 400);
  if (t.ai_misleading && t.ai_planted_answer === t.correct_answer) throw new Rule('The planted AI answer must differ from the correct answer.', 400);
  if (t.phase === 'main' && ![1, 2, 3, 4].includes(t.task_set)) throw new Rule('Main tasks need a round set (1–4).', 400);
  if (t.task_set != null && ![1, 2, 3, 4].includes(t.task_set)) throw new Rule('Round set must be 1–4.', 400);
  if (!one('SELECT 1 FROM banks WHERE id = ?', t.bank)) throw new Rule('Unknown question bank.', 400);
  if (!PHASES.includes(t.phase) || !CATS.includes(t.category) || !TYPES.includes(t.answer_type)) throw new Rule('Phase, category and answer type are required.', 400);
  if (!t.title || !t.description) throw new Rule('Title and problem description are required.', 400);
  if (t.answer_type === 'choice') {
    const opts = (Array.isArray(b.options) ? b.options : String(b.options || '').split('\n')).map((o) => String(o).trim()).filter(Boolean);
    if (opts.length < 2) throw new Rule('Multiple-choice tasks need at least two options (one per line).', 400);
    if (t.correct_answer && !opts.includes(t.correct_answer)) throw new Rule('The correct answer must match one of the options exactly.', 400);
    if (t.ai_planted_answer && !opts.includes(t.ai_planted_answer)) throw new Rule('The AI\'s wrong answer must match one of the options exactly.', 400);
    t.options = JSON.stringify(opts);
  }
  if (t.answer_type === 'numeric' && t.correct_answer != null && !Number.isFinite(Number(t.correct_answer))) throw new Rule('Numeric tasks need a numeric correct answer.', 400);
  if (t.answer_type === 'open') { t.correct_answer = null; t.tolerance = null; }
  if (t.tolerance != null && !(t.tolerance >= 0)) throw new Rule('Tolerance must be ≥ 0.', 400);
  if (t.time_limit_sec != null && !(Number.isInteger(t.time_limit_sec) && t.time_limit_sec > 0)) throw new Rule('Time limit must be a whole number of seconds.', 400);
  return t;
}
const TASK_COLS = ['bank', 'justify', 'phase', 'task_set', 'category', 'answer_type', 'title', 'description', 'instructions', 'options', 'correct_answer', 'tolerance', 'time_limit_sec', 'sort_order', 'active', 'ai_misleading', 'ai_planted_answer'];
A.get('/tasks', (_req, res) => res.json(all(`SELECT t.*, (SELECT COUNT(*) FROM responses r WHERE r.task_id = t.id) AS response_count
                                             FROM tasks t ORDER BY t.bank, t.phase DESC, t.task_set, t.sort_order, t.id`)));

// Question banks. New participants start on the active bank and stay on it; switching never moves anyone mid-study.
// A draft bank (not yet expert-reviewed and piloted) can only be activated for a pilot, with typed confirmation.
A.get('/banks', (_req, res) => res.json({ active: getSetting('active_bank'), banks: all(`SELECT b.id, b.title, b.status, b.design, b.info, b.imported_at,
    (SELECT COUNT(*) FROM tasks t WHERE t.bank = b.id AND t.active = 1 AND t.phase = 'main') AS main_tasks,
    (SELECT COUNT(*) FROM tasks t WHERE t.bank = b.id AND t.active = 1 AND t.phase = 'final') AS independent_tasks,
    (SELECT COUNT(*) FROM participants p WHERE p.bank = b.id) AS participants
    FROM banks b ORDER BY b.imported_at`).map((b) => ({ ...b, info: b.info ? JSON.parse(b.info) : null })) }));
A.post('/banks/active', (req, res) => {
  const b = one('SELECT * FROM banks WHERE id = ?', String(req.body?.bank ?? ''));
  if (!b) throw new Rule('Unknown question bank.', 404);
  if (b.status === 'draft' && b.id !== 'sample' && req.body?.confirm !== 'PILOT')
    throw new Rule('This bank is a DRAFT (not expert-reviewed or piloted). Type PILOT to use it for pilot testing only.', 400);
  const from = getSetting('active_bank');
  setSetting('active_bank', b.id);
  audit(req.user.id, 'bank.activate', { from, to: b.id, status: b.status });
  res.json({ ok: true });
});
A.post('/banks/:id/freeze', (req, res) => {
  const b = one('SELECT * FROM banks WHERE id = ?', req.params.id);
  if (!b) throw new Rule('Unknown question bank.', 404);
  if (req.body?.confirm !== 'FREEZE') throw new Rule('Type FREEZE to confirm expert review and pilot testing are complete.', 400);
  run(`UPDATE banks SET status = 'frozen' WHERE id = ?`, b.id);
  audit(req.user.id, 'bank.freeze', { id: b.id });
  res.json({ ok: true });
});
A.post('/tasks', (req, res) => {
  const t = taskInput(req.body);
  const { lastInsertRowid } = run(`INSERT INTO tasks (${TASK_COLS}) VALUES (${TASK_COLS.map(() => '?')})`, ...TASK_COLS.map((c) => t[c]));
  audit(req.user.id, 'task.create', { id: Number(lastInsertRowid), title: t.title });
  res.json({ id: Number(lastInsertRowid) });
});
A.put('/tasks/:id', (req, res) => {
  const id = Number(req.params.id);
  const old = one('SELECT * FROM tasks WHERE id = ?', id);
  if (!old) throw new Rule('Task not found.', 404);
  const t = taskInput(req.body);
  const used = one('SELECT COUNT(*) AS n FROM responses WHERE task_id = ?', id).n;
  // Once data exists, the instrument's content must not change underneath it; only order/active/scoring key may.
  if (used && TASK_COLS.filter((c) => !['active', 'sort_order'].includes(c)).some((c) => String(old[c] ?? '') !== String(t[c] ?? '')))
    throw new Rule('This task already has responses: its content and scoring are locked. Deactivate it and create a new version instead.');
  run(`UPDATE tasks SET ${TASK_COLS.map((c) => `${c} = ?`)} WHERE id = ?`, ...TASK_COLS.map((c) => t[c]), id);
  audit(req.user.id, 'task.update', { id, title: t.title, rescore: old.correct_answer !== t.correct_answer || old.tolerance !== t.tolerance });
  if (old.correct_answer !== t.correct_answer || old.tolerance !== t.tolerance) {
    for (const r of all('SELECT id, initial_answer, final_answer FROM responses WHERE task_id = ?', id))
      run('UPDATE responses SET auto_score_initial = ?, auto_score_final = ? WHERE id = ?', X.autoScore(t, r.initial_answer), X.autoScore(t, r.final_answer), r.id);
  }
  res.json({ ok: true });
});
A.delete('/tasks/:id', (req, res) => {
  const id = Number(req.params.id);
  if (one('SELECT COUNT(*) AS n FROM responses WHERE task_id = ?', id).n) throw new Rule('Task has responses; deactivate it instead.');
  run('DELETE FROM tasks WHERE id = ?', id);
  audit(req.user.id, 'task.delete', { id });
  res.json({ ok: true });
});

// Rubric
A.get('/rubric', (_req, res) => res.json(all('SELECT * FROM rubric_criteria ORDER BY sort_order, id')));
A.post('/rubric', (req, res) => {
  const { key, label, description = '', max_score = 4, sort_order = 0 } = req.body || {};
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(key || '') || !label) throw new Rule('Key (lowercase, a–z, 0–9, _) and label are required.', 400);
  run('INSERT INTO rubric_criteria (key, label, description, max_score, sort_order) VALUES (?, ?, ?, ?, ?)', key, label, description, Number(max_score) || 4, Number(sort_order) || 0);
  audit(req.user.id, 'rubric.create', { key });
  res.json({ ok: true });
});
A.put('/rubric/:id', (req, res) => {
  const { label, description = '', sort_order = 0, active = 1 } = req.body || {};
  if (!label) throw new Rule('Label is required.', 400);
  run('UPDATE rubric_criteria SET label = ?, description = ?, sort_order = ?, active = ? WHERE id = ?', label, description, Number(sort_order) || 0, active ? 1 : 0, Number(req.params.id));
  audit(req.user.id, 'rubric.update', { id: Number(req.params.id) });
  res.json({ ok: true });
});

// Staff accounts (admins, evaluators)
A.get('/staff', (_req, res) => res.json(all(`SELECT u.id, u.role, u.username, u.active, u.created_at,
  (SELECT COUNT(*) FROM eval_assignments a WHERE a.evaluator_id = u.id) AS assigned,
  (SELECT COUNT(*) FROM eval_assignments a WHERE a.evaluator_id = u.id AND a.completed_at IS NOT NULL) AS completed
  FROM users u WHERE u.role != 'participant' ORDER BY u.role, u.id`)));
A.post('/staff', (req, res) => {
  const { role, username, password } = req.body || {};
  if (!['admin', 'evaluator'].includes(role)) throw new Rule('Role must be admin or evaluator.', 400);
  if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username || '')) throw new Rule('Username: 3–40 letters, numbers, . _ -', 400);
  if (typeof password !== 'string' || password.length < 10) throw new Rule('Password must be at least 10 characters.', 400);
  if (one('SELECT 1 FROM users WHERE username = ?', username)) throw new Rule('Username already exists.');
  run('INSERT INTO users (role, username, password_hash) VALUES (?, ?, ?)', role, username, hashSecret(password));
  audit(req.user.id, 'staff.create', { role, username });
  res.json({ ok: true });
});
A.patch('/staff/:id', (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) throw new Rule('You cannot deactivate your own account.');
  run(`UPDATE users SET active = ? WHERE id = ? AND role != 'participant'`, req.body?.active ? 1 : 0, id);
  if (!req.body?.active) run('DELETE FROM sessions WHERE user_id = ?', id);
  audit(req.user.id, 'staff.active', { id, active: !!req.body?.active });
  res.json({ ok: true });
});

// Evaluation assignments: each eligible answer goes to N distinct evaluators, least-loaded first.
A.get('/assignments', (_req, res) => {
  res.json({
    pending_answers: one(`SELECT COUNT(*) AS n FROM responses r JOIN tasks t ON t.id = r.task_id WHERE (t.answer_type = 'open' OR t.justify = 1) AND r.step = 'done'`).n,
    assignments: all(`SELECT a.id, a.answer_kind, a.assigned_at, a.completed_at, u.username AS evaluator, p.code, r.condition, t.title
                      FROM eval_assignments a JOIN users u ON u.id = a.evaluator_id JOIN responses r ON r.id = a.response_id
                      JOIN participants p ON p.id = r.participant_id JOIN tasks t ON t.id = r.task_id ORDER BY a.id DESC LIMIT 500`),
  });
});
A.post('/assignments/auto', (req, res) => {
  const per = Number(req.body?.per_answer) || allSettings().evaluators_per_answer;
  const includeObjective = !!req.body?.include_objective;
  const evaluators = all(`SELECT id FROM users WHERE role = 'evaluator' AND active = 1`);
  if (!evaluators.length) throw new Rule('Create at least one active evaluator first.');
  const load = new Map(evaluators.map((e) => [e.id, one('SELECT COUNT(*) AS n FROM eval_assignments WHERE evaluator_id = ? AND completed_at IS NULL', e.id).n]));
  const answers = all(`SELECT r.id, r.initial_answer, r.final_answer FROM responses r JOIN tasks t ON t.id = r.task_id
                       WHERE r.step = 'done' ${includeObjective ? '' : "AND (t.answer_type = 'open' OR t.justify = 1)"}`);
  let created = 0;
  tx(() => {
    for (const r of answers) for (const kind of ['initial', 'final']) {
      if ((kind === 'initial' ? r.initial_answer : r.final_answer) == null) continue;
      const have = new Set(all('SELECT evaluator_id FROM eval_assignments WHERE response_id = ? AND answer_kind = ?', r.id, kind).map((x) => x.evaluator_id));
      const pool = evaluators.filter((e) => !have.has(e.id)).sort((a, b) => load.get(a.id) - load.get(b.id) || Math.random() - 0.5);
      for (const e of pool.slice(0, Math.max(0, per - have.size))) {
        run('INSERT INTO eval_assignments (evaluator_id, response_id, answer_kind) VALUES (?, ?, ?)', e.id, r.id, kind);
        load.set(e.id, load.get(e.id) + 1);
        created++;
      }
    }
  });
  audit(req.user.id, 'assignments.auto', { per, includeObjective, created });
  res.json({ created });
});

// Settings. API keys are deliberately NOT here: they come from the server environment only.
A.get('/settings', (_req, res) => res.json({ settings: allSettings(), ai_credentials_configured: credentialsConfigured(), providers: Object.keys(providers) }));
A.put('/settings', (req, res) => {
  const body = req.body || {};
  const changed = [];
  for (const [k, v] of Object.entries(body)) {
    if (!(k in DEFAULT_SETTINGS)) throw new Rule(`Unknown setting: ${k}`, 400);
    if (k === 'active_bank' && v !== getSetting('active_bank')) throw new Rule('Change the question bank in Settings → Question banks.', 400);
    if (typeof v !== typeof DEFAULT_SETTINGS[k]) throw new Rule(`Setting ${k} has the wrong type.`, 400);
    if (k === 'ai_provider' && !providers[v]) throw new Rule('Unknown AI provider.', 400);
    if (k === 'ai_effort' && !['low', 'medium', 'high', 'xhigh', 'max'].includes(v)) throw new Rule('Invalid effort level.', 400);
    if (k === 'ai_style' && !['answer', 'tutor'].includes(v)) throw new Rule('Invalid assistant style.', 400);
    if (k === 'hitl_min_followups' && !(Number.isInteger(v) && v >= 1 && v <= 10)) throw new Rule('Follow-up questions must be a whole number from 1 to 10.', 400);
    if (k === 'hitl_min_message_chars' && !(Number.isInteger(v) && v >= 1 && v <= 500)) throw new Rule('Minimum message length must be 1–500 characters.', 400);
    if (k === 'study_design' && !['within', 'between'].includes(v)) throw new Rule('Invalid study design.', 400);
    if (k === 'participant_access' && !['name', 'code'].includes(v)) throw new Rule('Invalid participant access mode.', 400);
    if (k === 'demographic_fields' && !(Array.isArray(v) && v.every((f) => /^[a-z][a-z0-9_]*$/.test(f.key) && f.label && Array.isArray(f.options) && f.options.length)))
      throw new Rule('Each demographic field needs a key (lowercase), label and options.', 400);
  }
  if ('consent_text' in body && body.consent_text !== allSettings().consent_text && body.consent_version === allSettings().consent_version)
    throw new Rule('You changed the consent text: please also change the consent version.', 400);
  tx(() => { for (const [k, v] of Object.entries(body)) { setSetting(k, v); changed.push(k); } });
  audit(req.user.id, 'settings.update', { keys: changed });
  res.json({ ok: true });
});
A.post('/ai/test', async (req, res) => {
  const s = allSettings();
  const t0 = Date.now();
  try {
    const out = await providers[s.ai_provider]({ model: s.ai_model, system: 'Reply with the single word OK.', messages: [{ role: 'user', content: 'Connection test' }], maxTokens: 50, effort: 'low' });
    res.json({ ok: true, provider: s.ai_provider, model: out.model, text: out.text.slice(0, 300), latency_ms: Date.now() - t0 });
  } catch (e) {
    res.json({ ok: false, provider: s.ai_provider, error: String(e.message).slice(0, 300) });
  }
});

// Export
A.get('/export', async (req, res) => {
  const sets = datasets();
  const { format = 'json', dataset } = req.query;
  const stamp = new Date().toISOString().slice(0, 10);
  audit(req.user.id, 'export', { format, dataset: dataset || 'all' });
  if (format === 'csv') {
    if (!sets[dataset]) throw new Rule('Choose a dataset for CSV export.', 400);
    res.attachment(`${dataset}_${stamp}.csv`).type('text/csv').send(toCSV(sets[dataset]));
  } else if (format === 'xlsx') {
    res.attachment(`study_data_${stamp}.xlsx`).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(Buffer.from(await toXLSX(sets)));
  } else {
    res.attachment(`study_data_${stamp}.json`).json({ exported_at: new Date().toISOString(), ...sets });
  }
});
// Human intervention analysis: researchers code each human message in the human-in-the-loop dialogue.
A.get('/interventions', (req, res) => {
  const bank = req.query.bank || getSetting('active_bank');
  res.json({ codes: INTERVENTION_CODES, messages: all(`
    SELECT i.id, i.response_id, i.prompt, i.response_text, i.choice, i.requested_at, p.code, t.external_id AS item_id, t.title, t.correct_answer,
      COALESCE(r.ai_planted, 0) AS planted, p.simulated,
      (SELECT j.choice FROM ai_interactions j WHERE j.response_id = i.response_id AND j.id < i.id AND j.choice IS NOT NULL ORDER BY j.id DESC LIMIT 1) AS choice_before,
      (SELECT json_group_array(code) FROM intervention_codes c WHERE c.interaction_id = i.id) AS codes,
      (SELECT validity FROM intervention_validity v WHERE v.interaction_id = i.id) AS validity
    FROM ai_interactions i JOIN responses r ON r.id = i.response_id JOIN participants p ON p.id = r.participant_id JOIN tasks t ON t.id = r.task_id
    WHERE r.mode = 'hitl' AND i.step != 'auto' AND i.error IS NULL AND t.bank = ? ORDER BY i.response_id, i.id LIMIT 2000`, bank)
    .map(({ codes, correct_answer, ...m }) => ({ ...m, codes: JSON.parse(codes),
      before_correct: m.choice_before == null ? null : m.choice_before === correct_answer,
      after_correct: (m.choice ?? m.choice_before) == null ? null : (m.choice ?? m.choice_before) === correct_answer })) });
});
A.put('/interventions/:id', (req, res) => {
  const id = Number(req.params.id), codes = req.body?.codes, validity = req.body?.validity ?? null;
  if (!one(`SELECT 1 FROM ai_interactions i JOIN responses r ON r.id = i.response_id WHERE i.id = ? AND r.mode = 'hitl' AND i.step != 'auto'`, id))
    throw new Rule('Message not found.', 404);
  if (!Array.isArray(codes) || codes.some((c) => !INTERVENTION_CODES.includes(c))) throw new Rule('Unknown intervention category.', 400);
  if (validity != null && !['valid', 'partly', 'invalid', 'not_applicable'].includes(validity)) throw new Rule('Unknown validity.', 400);
  tx(() => {
    run('DELETE FROM intervention_validity WHERE interaction_id = ?', id);
    if (validity) run('INSERT INTO intervention_validity (interaction_id, validity, coded_by) VALUES (?, ?, ?)', id, validity, req.user.id);
    run('DELETE FROM intervention_codes WHERE interaction_id = ?', id);
    for (const c of new Set(codes)) run('INSERT INTO intervention_codes (interaction_id, code, coded_by) VALUES (?, ?, ?)', id, c, req.user.id);
  });
  res.json({ ok: true });
});

A.get('/audit', (_req, res) => res.json(all(`SELECT l.id, l.action, l.details, l.at, u.username FROM audit_log l
                                             LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 500`)));
A.get('/technical-tests', (_req, res) => res.json({
  runs: all('SELECT * FROM technical_test_runs ORDER BY id DESC LIMIT 50'),
  results: all('SELECT * FROM technical_test_results ORDER BY run_id DESC, test_id'),
}));
app.use('/api/admin', A);

app.use('/api', (_req, _res, next) => next(new Rule('Not found.', 404)));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err instanceof Rule) {
    // Rejected gates are research evidence too.  The endpoint and message make server-side
    // enforcement auditable without storing browser-only assumptions.
    if (_req.path?.startsWith('/api/p/') && _req.user?.id)
      evidenceForUser(_req.user.id, `participant${_req.path}`, 'rejected', { endpoint: _req.path, status: err.status, reason: err.message });
    return res.status(err.status).json({ error: err.message });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Your previous answers are saved.' });
});

// Start unless loaded by `node --test` (tests call app.listen themselves). Not an argv[1] check:
// hosts like Hostinger launch the app through a wrapper script, so argv[1] is not this file.
if (!process.env.NODE_TEST_CONTEXT) {
  seed();
  run('DELETE FROM sessions WHERE expires_at < ?', now());
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`Study platform on http://localhost:${port}  (AI provider: ${allSettings().ai_provider})`));
}
