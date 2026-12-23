# GenAI Usage Patterns & Independent Problem-Solving: Study Platform

Research platform for a controlled experiment with four AI-assistance conditions, a final no-AI assessment, blind human scoring and analysis-ready exports.

**Configurable design (Admin → Settings):**
- `study_design = within` (default): every participant does all four conditions, one per round. Paired analysis.
- `study_design = between`: each participant gets **one** condition, balanced or pre-assigned by the admin. Their final independent test is tagged with that condition, so group differences on new, no-AI problems can be compared. Permutation tests.
- `participant_access = name` (default): join by typing a name.
- `participant_access = code`: the admin registers anonymous IDs with one-time access keys, and no names are stored (recommended under UK GDPR data minimisation).

**Default (within-subjects, name entry):** participants see a welcome page, enter their name only, and press **Start Experiment**. The server creates an anonymous UUID Participant ID and a persistent 30-day browser session, then opens the experiment introduction. Refreshing or reopening the browser on the same device resumes that same participant and never creates a duplicate record. Each participant completes four rounds, one per condition, on four different task sets. The condition order follows a balanced Latin square (Williams design), assigned in rotation. Then comes the final no-AI assessment and a personal results page. Names are visible to admins only. All analysis and exports use the anonymous Participant ID. Staff (admin, evaluators) sign in separately with a password via the "Research staff sign in" link.

## Run

```bash
npm install
npm start            # http://localhost:3000 — first run prints admin/evaluator credentials
npm test             # end-to-end checks that condition rules cannot be bypassed
```

To use a real model, set `ANTHROPIC_API_KEY` in the server environment, then in **Admin → Settings → AI assistant** switch the provider from `mock` to `anthropic` (default model `claude-opus-5-5`; server-side refusal fallback enabled). Keys are never stored in the database or sent to browsers. For production: `NODE_ENV=production` (secure cookies), behind HTTPS, with `TRUST_PROXY=1` if you use a reverse proxy, and `ADMIN_PASSWORD` set before the first run.

## Architecture

| Layer | Choice | Why |
|---|---|---|
| Server | Node 22 + Express 5 | Small, boring, one process |
| Database | SQLite via built-in `node:sqlite` (`~/aiimpact-data/study.db`, outside the app folder so redeploys never wipe it; override with `DB_FILE`) | ~120 participants; one file to back up; no extra service |
| Frontend | Vanilla ES modules, no build step; Chart.js served locally | No third-party requests from participants' browsers |
| AI | `@anthropic-ai/sdk` behind a provider map (`server/ai.js`) | Add a provider = add one function |
| Export | CSV / XLSX (ExcelJS) / JSON | Python, R, SPSS |

```
server/db.js          schema + configurable settings (defaults = every open protocol decision)
server/experiment.js  participant state machine — the single place condition rules live
server/ai.js          LLM providers (anthropic, mock)
server/analytics.js   descriptive stats from collected data only
server/export.js      flat analysis tables
server/index.js       HTTP API, role checks, admin/evaluator/participant routes
public/js/*.js        participant flow, admin console, evaluator console
test/workflow.test.js bypass tests for all four conditions + final assessment
```

## Assessment development

The current seeded items are explicitly sample placeholders. The construct-informed pilot specification, original 40-task bank, short-form allocation strategy, post-test, blind-scoring workflow, validation gate, and database extension are in [docs/scientific-assessment-system.md](docs/scientific-assessment-system.md). It is not a validated instrument and must be expert-reviewed and piloted before any task is activated for research data collection.

### How condition restrictions are enforced
The browser never decides what is allowed. Each participant × task row in `responses` has a server-side `step`:

Each round sets the participant's current condition; responses store `round` and `condition`. Round *n* always uses task set *n*.

| Condition | Steps (main tasks) | AI allowed at |
|---|---|---|
| 1 No AI | `final` | never |
| 2 AI from start | `final` | `final` |
| 3 Attempt → AI | `initial` → `final` | `final` (after initial submitted) |
| 4 Attempt → AI → evaluate | `initial` → `ai` → `evaluate` → `final` | `ai` only (at least 1 reply required to move on) |
| Final assessment (all) | `final` | never |

Every action (`/api/p/initial`, `/ai`, `/to-evaluate`, `/evaluation`, `/final`) applies only to the participant's *current* task in the *current* round, re-checks the step, and is rejected with 403/409 otherwise. No task action is possible until the round's intro has been acknowledged. Correct answers are never sent to participants, and the instructions for other conditions are never revealed.

### What is recorded
Server timestamps for task open, initial submit, AI unlock, evaluation open/submit and final submit; `time_initial_ms`, `time_total_ms`, attempts, Levenshtein edit distance and a changed flag between initial and final answers; accept/modify/reject; mental effort (Paas 1–9); every AI prompt and reply with request/response time, latency, model, tokens, stop reason and errors; auto scores (objective items); human rubric scores per evaluator × criterion.

## Measures added from prior research
- **Same item with and without AI:** each round set has an *honest-AI* reasoning item and a *lure* item where the AI argues for the tempting wrong answer (`tasks.ai_misleading`, `ai_planted_answer`). This follows overreliance studies in the judge–advisor paradigm. Because of the Latin square, each item is also answered without AI by other participants.
- **Confidence (0–100%)** with every answer: calibration and over-confidence with vs without AI.
- **Self-estimate** of total score at the end, versus actual. Bastani et al. (PNAS 2025) found AI users over-optimistic about their learning.
- **Tutor vs answer mode** for the assistant (`ai_style`), echoing the "GPT Tutor" condition in the same study.
- **Leaving the page** during a task (`responses.focus_losses`) as an integrity flag for outside AI use.
- **Debrief** is shown automatically when a participant met a misleading-AI item (deception requires ethics approval).

The admin overview opens with **"Did AI help or hurt?"**: paired, per-person comparisons with exact sign tests, AI-right vs AI-wrong accuracy, the rate of copying the wrong AI by condition, answers fixed or broken after seeing AI, confidence gaps, and self-assessment.

## Privacy & ethics
Participants give only a name (no email or password). The name is stored in `participants.display_name`, shown only in the admin console, and excluded from exports and evaluator views. Treat it as personal data under UK GDPR, or switch to pseudonyms if the ethics approval requires it. Resuming works through a 30-day browser session on the same device. Consent is versioned and stored with a hash of the exact text. Evaluators score blind (no ID, condition or AI transcript). Admin actions are audit-logged. Per-participant withdrawal and permanent erasure are supported. Login is throttled, sessions use HttpOnly SameSite=Strict cookies, and CSP is enabled.

## Configurable decisions (not fixed by this software)
All of these are in **Admin → Settings / Tasks / Evaluation**: consent and information text (drafts must be replaced with ethics-approved wording), per-condition instructions, demographic questions, the cognitive-load item, the accept/modify/reject question for C2/C3, AI model, effort level, system prompt, whether the AI sees the task text, prompt limits, the task bank (sample tasks are placeholders), rubric criteria, evaluators per answer, and the retention statement.

## Known limits / next steps
- Task set *n* is always used in round *n*, so set difficulty is balanced across conditions by the Latin square but not crossed independently. Keep the sets parallel.
- Entering the same name again on another device starts a new participant: there is no cross-device resume.
- Time limits are soft (displayed, not enforced).
- Dashboard is descriptive only. Inter-rater reliability (ICC/κ) should be computed from the `human_scores` export.
- Retention: per-participant erasure, plus a bulk purge of participants who finished before a chosen date (Data export → Data retention). There is no automatic schedule.
- No dark mode; staff UI is English only.
