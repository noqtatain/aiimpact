// Participant journey. The server's /api/p/state decides the screen; this file only renders it.
import { api, html, raw, mount, $, $$, busy, toast, confirmBox, LOGO, ANALYTICS_LINK, tm, formData, logout } from './core.js?v=11';
import { resultsView, drawResults } from './results.js?v=11';

let root, timer, lastKey, showAnalytics = false;
const drafts = new Map(); // unsent answers survive re-renders (e.g. after an AI reply)

export async function participantApp(el) {
  root = el;
  showAnalytics = !!(await api('GET', '/api/public-config').catch(() => null))?.analytics_link;
  root.oninput = root.onchange = saveDraft;
  // Leaving the page during a task (e.g. to use another AI tool) is recorded as an integrity signal.
  document.onvisibilitychange = () => {
    if (document.visibilityState === 'hidden' && $('#f-initial, #f-final, #f-ai, #f-eval, #to-eval'))
      fetch('/api/p/focus-lost', { method: 'POST', keepalive: true, credentials: 'same-origin' });
  };
  render(await api('GET', '/api/p/state'));
}

async function act(btn, path, body) {
  await busy(btn, async () => render(await api('POST', `/api/p/${path}`, body)));
}

function progressInfo(s) {
  if (!s.progress) {
    const pre = { consent: 'Information & consent', profile: 'About you', instructions: 'Instructions' }[s.screen];
    return { label: pre || '', pct: s.screen === 'complete' ? 100 : 3 };
  }
  const { main, final, round, rounds, round_tasks: rt } = s.progress;
  const total = (main.total || 0) + (final.total || 0) || 1;
  const done = (main.done || 0) + (final.done || 0);
  const label = s.screen === 'final_intro' ? 'All rounds complete'
    : s.screen === 'round_intro' ? (rounds === 1 ? 'Main tasks' : `Round ${round} of ${rounds}`)
    : s.phase === 'final' && !s.independent_check ? `Final assessment · problem ${final.done + 1} of ${final.total}`
    : rounds === 1 ? `Main tasks · problem ${rt.done + 1} of ${rt.total}` : `Round ${round} of ${rounds} · problem ${rt.done + 1} of ${rt.total}`;
  return { label, pct: Math.round((done / total) * 100) };
}

function shell(s, body, wide = false) {
  const pr = progressInfo(s);
  const ended = ['complete', 'withdrawn'].includes(s.screen);
  return html`
  <header class="p-top"><div class="p-top-inner">
    ${LOGO}
    ${!ended && html`<div class="progress" aria-label="Study progress">
      <div class="progress-label"><span>${pr.label}</span><span>${pr.pct}%</span></div>
      <div class="progress-bar" role="progressbar" aria-valuenow="${pr.pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pr.pct}%"></span></div>
    </div>`}
    <span class="badge" title="Anonymous research ID: ${s.code}" style="${ended ? 'margin-left:auto' : ''}">${s.name}</span>
    ${showAnalytics && ANALYTICS_LINK}
    ${!ended && html`<button class="btn btn-ghost btn-sm" id="exit">Exit</button><button class="btn btn-ghost btn-sm" id="withdraw">Withdraw</button>`}
    ${ended && html`<button class="btn btn-ghost btn-sm" id="signout">Sign out</button>`}
  </div></header>
  <main class="p-main stage-${s.screen} ${wide ? 'wide' : ''} fade-in">${body}</main>`;
}

function render(s) {
  clearInterval(timer);
  if (s.screen !== 'task') document.onkeydown = null;
  const screens = { consent, profile, instructions, round_intro: roundIntro, task, final_intro: finalIntro, self_estimate: selfEstimate, complete, withdrawn };
  const [body, wide] = [].concat(screens[s.screen](s));
  mount(root, shell(s, body, wide));
  const w = $('#withdraw');
  if (w) w.onclick = async () => {
    if (await confirmBox('Withdraw from the study?', 'You can withdraw at any time without giving a reason. You will not be able to continue afterwards. The research team will handle your data as described in the participant information.', 'Withdraw', 'btn-danger'))
      act(w, 'withdraw');
  };
  // Exit keeps the session: progress is saved and the home page offers "Continue".
  const ex = $('#exit');
  if (ex) ex.onclick = async () => {
    if (!(await confirmBox('Exit to the home page?', 'Your progress is saved. You can continue later from the home page in this browser.', 'Exit'))) return;
    document.onvisibilitychange = null; // leaving on purpose is not a focus loss
    location.hash = '#/home';
    location.reload();
  };
  const so = $('#signout');
  if (so) so.onclick = logout;
  bind[s.screen]?.(s);
  const key = `${s.screen}:${s.response?.id}:${s.response?.step}`;
  if (key !== lastKey) window.scrollTo({ top: 0 });
  lastKey = key;
}
const bind = {};

// ---------- pre-task screens ----------
let consentStage = 'info';
function consent(s) {
  if (consentStage === 'info') return html`<div class="study-hero">
    <section class="card study-copy">
      <div class="hero-kicker"><span class="hero-kicker-icon">✦</span> Research experience <span class="hero-kicker-dot"></span> Step 1 of 2</div>
      <div class="hero-title-row"><span class="hero-title-orb" aria-hidden="true">✦</span><p class="section-label" style="margin:0">Participant information</p></div>
      <h1>${s.study_title}</h1>
      <p class="pre hero-description">${s.study_info}</p>
      <div class="hero-actions"><button class="btn btn-primary btn-hero" id="next">Continue to consent <span aria-hidden="true">→</span></button><span class="hero-saved">⌁ Your progress is saved automatically</span></div>
      <div class="hero-flow" aria-label="Study flow"><span class="is-now"><i>1</i> Read &amp; consent</span><b></b><span><i>2</i> Your profile</span><b></b><span><i>3</i> Problem-solving</span></div>
    </section>
    <aside class="study-art" aria-label="Research study visual">
      <div class="art-glow"></div>
      <div class="art-grid"></div>
      <div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div>
      <div class="ai-core"><span class="core-spark">✦</span><strong>AI</strong><small>LAB</small></div>
      <div class="art-card art-card-top"><span class="art-card-icon">⌁</span><div><b>Think freely</b><small>Your approach matters</small></div></div>
      <div class="art-card art-card-bottom"><span class="art-card-icon">✓</span><div><b>Private by design</b><small>Anonymous research ID</small></div></div>
      <span class="art-sticker art-sticker-one">✦</span><span class="art-sticker art-sticker-two">✺</span>
      <p class="art-caption"><span></span> Independent thinking, thoughtfully studied</p>
    </aside>
  </div>`;
  return html`<div class="card">
    <p class="section-label" style="margin-top:0">Step 2 of 2 · Informed consent <span class="badge">${s.consent_version}</span></p>
    <h1>Consent form</h1>
    <div class="consent-box" tabindex="0">${s.consent_text}</div>
    <label class="check" style="margin-top:1.25rem"><input type="checkbox" id="agree"> I have read and understood the information above, and I agree to take part in this study.</label>
    <div class="row between" style="margin-top:1.5rem">
      <button class="btn btn-ghost" id="back">Back</button>
      <div class="row"><button class="btn btn-ghost" id="decline">I do not wish to take part</button>
      <button class="btn btn-primary" id="agree-btn" disabled>I agree — continue</button></div>
    </div></div>`;
}
bind.consent = () => {
  if ($('#next')) return ($('#next').onclick = () => { consentStage = 'consent'; participantApp(root); });
  $('#back').onclick = () => { consentStage = 'info'; participantApp(root); };
  $('#agree').onchange = (e) => ($('#agree-btn').disabled = !e.target.checked);
  $('#agree-btn').onclick = (e) => act(e.currentTarget, 'consent', { agree: true });
  $('#decline').onclick = async () => {
    if (await confirmBox('Leave the study?', 'No data beyond your participant ID has been recorded. You can close this window.', 'Leave'))
      logout();
  };
};

function profile(s) {
  return html`<div class="card"><h1>About you</h1>
    <p class="muted">A few questions used only to describe the sample. Each has a “Prefer not to say” option where appropriate.</p>
    <form id="profile">${s.fields.map((f) => html`<div class="field"><label for="f-${f.key}">${f.label}</label>
      <select id="f-${f.key}" name="${f.key}" required><option value="">Select…</option>${f.options.map((o) => html`<option>${o}</option>`)}</select></div>`)}
      <button class="btn btn-primary" type="submit">Continue</button></form></div>`;
}
bind.profile = () => ($('#profile').onsubmit = (e) => { e.preventDefault(); act(e.submitter, 'profile', { demographics: formData(e.target) }); });

function instructions(s) {
  return html`<div class="card"><h1>Instructions</h1>
    <p class="pre">${s.general}</p>
    <ul class="muted"><li>${s.rounds === 1 ? `${s.main_count} main problems` : `${s.rounds} rounds of ${Math.round(s.main_count / s.rounds)} problems each`}${s.final_count ? `, then ${s.final_count} final problems on your own` : ''}.</li>
      <li>${s.rounds === 1 ? 'Before you start, you will see how you will work on the problems.' : 'Each round explains how you will work in that round before it starts.'}</li>
      <li>Each problem is timed from when it appears. A suggested time is shown where one applies.</li>
      <li>Once you submit an answer you cannot go back to change it.</li>
      <li>At the end you will see a summary of your results.</li></ul>
    <button class="btn btn-primary" id="begin">Continue</button></div>`;
}
bind.instructions = () => ($('#begin').onclick = (e) => act(e.currentTarget, 'start'));

function roundIntro(s) {
  const { round, rounds, round_tasks: rt } = s.progress;
  return html`<div class="card">
    ${rounds > 1 && html`<div class="stepper" aria-label="Rounds">${Array.from({ length: rounds }, (_, i) => html`<span class="${i + 1 < round ? 'done' : i + 1 === round ? 'now' : ''}">Round ${i + 1}</span>`)}<span>Final</span></div>`}
    <h1>${rounds === 1 ? 'Your tasks' : `Round ${round} of ${rounds}`}</h1>
    <div class="alert info" style="margin:1rem 0"><strong>How you will work in this round</strong><p class="pre" style="margin:.35rem 0 0">${s.condition_text}</p></div>
    <p class="muted">${rt.total} problems${rounds === 1 ? '' : ' in this round'}${s.independent_count ? html`: ${rt.total - s.independent_count} as described above, then <strong>${s.independent_count} similar questions on your own, without AI</strong>` : ''}.</p>
    <button class="btn btn-primary" id="start-round">${rounds === 1 ? 'Start' : `Start round ${round}`}</button></div>`;
}
bind.round_intro = () => ($('#start-round').onclick = (e) => act(e.currentTarget, 'start-round'));

const finalIntro = (s) => html`<div class="card"><span class="badge warn">No AI in this part</span><h1 style="margin-top:.75rem">Final independent assessment</h1>
  <p class="pre">${s.text}</p><p class="muted">${s.progress.final.total} problems.</p><button class="btn btn-primary" id="begin-final">Start final assessment</button></div>`;
bind.final_intro = () => ($('#begin-final').onclick = (e) => act(e.currentTarget, 'start-final'));

function selfEstimate(s) {
  return html`<div class="card"><h1>One last question</h1>
    <p>You answered <strong>${s.total}</strong> questions in total. Before you see your results:</p>
    <fieldset class="field" style="border:0;padding:0;margin:1rem 0"><legend style="font-weight:600;margin-bottom:.5rem">How many do you think you got right?</legend>
      <div class="scale" style="grid-template-columns:repeat(${Math.min(s.total + 1, 11)},1fr)">${Array.from({ length: s.total + 1 }, (_, n) => html`<label class="choice"><input type="radio" name="estimate" value="${n}"><span>${n}</span></label>`)}</div></fieldset>
    <button class="btn btn-primary" id="send-estimate">See my results</button></div>`;
}
bind.self_estimate = () => ($('#send-estimate').onclick = (e) => {
  const v = $('input[name=estimate]:checked');
  if (!v) return toast('Please choose a number.', 'bad');
  act(e.currentTarget, 'self-estimate', { estimate: Number(v.value) });
});

const complete = (s) => [resultsView(s), true];
bind.complete = (s) => drawResults(s.results);
const withdrawn = () => html`<div class="card center-hero"><h1>You have withdrawn</h1><p class="muted">Thank you for your time. Please contact the research team if you have any questions about your data.</p></div>`;

// ---------- task screen ----------
const STEP_LABEL = { initial: 'Your attempt', ai: 'AI assistance', evaluate: 'Critical evaluation', final: 'Final answer' };
// Human in the loop: the six steps of the loop, grouped into the three screens they happen on.
const HITL_STEP_LABEL = { ai: 'AI recommendation → your feedback → AI revision', evaluate: 'Critical review', final: 'Your final decision' };
// Condition colours (human-in-the-loop design): C1 teal · C2 blue · C3 purple.
const THEME = { solo: 'theme-c1', ai_only: 'theme-c2', hitl: 'theme-c3' };

function banner(s) {
  const { step } = s.response;
  if (s.independent_check) return html`<div class="mode-banner mode-noai">⛔ Independent check: answer on your own. No AI assistance is available for these questions.</div>`;
  if (s.phase === 'final') return html`<div class="mode-banner mode-noai">⛔ Final assessment: work independently. No AI assistance is available.</div>`;
  if (s.mode === 'ai_only') return html`<div class="mode-banner mode-ai">🤖 Direct AI adoption: the AI has answered this problem with its justification. Select the AI's answer, unchanged, as your answer; then say how sure you are that it is right.</div>`;
  if (s.mode === 'hitl' && step === 'ai') return html`<div class="mode-banner mode-ai">🔁 Human in the loop: the AI has given a first answer and asked you questions. Answer them, give it feedback and ask it to revise, at least ${s.ai.followups.required} times, before you review its answer.</div>`;
  if (s.mode === 'hitl' && step === 'final') return html`<div class="mode-banner mode-final">✓ Your decision: keep, correct or change the AI's answer, and justify your final choice.</div>`;
  if (step === 'initial') return html`<div class="mode-banner mode-independent">✎ Independent attempt: work on your own. The AI assistant is not available yet.</div>`;
  if (step === 'ai') return html`<div class="mode-banner mode-ai">✦ AI assistance: ask the assistant about this problem, then continue to evaluate its response.</div>`;
  if (step === 'evaluate') return html`<div class="mode-banner mode-eval">⚖ Critical evaluation: review the AI response carefully before giving your final answer.</div>`;
  if (s.ai.available && s.response.initial_answer != null) return html`<div class="mode-banner mode-ai">✦ AI-assisted revision: your initial answer is saved. You may use the assistant, then submit a final answer.</div>`;
  if (s.ai.available) return html`<div class="mode-banner mode-ai">✦ AI-assisted work: the AI assistant is available for this problem.</div>`;
  if (s.response.initial_answer != null) return html`<div class="mode-banner mode-final">✓ Final answer: decide on your final answer below.</div>`;
  return html`<div class="mode-banner mode-independent">✎ Work independently on this problem.</div>`;
}

function stepper(s) {
  if (s.flow.length < 2) return '';
  const i = s.flow.indexOf(s.response.step);
  return html`<div class="stepper" aria-label="Steps for this problem">${s.flow.map((st, j) =>
    html`<span class="${j < i ? 'done' : j === i ? 'now' : ''}" ${j === i ? raw('aria-current="step"') : ''}>${j + 1}. ${(s.mode === 'hitl' ? HITL_STEP_LABEL : STEP_LABEL)[st]}</span>`)}</div>`;
}

function answerInput(t, key, prefill, label, locked = false) {
  if (locked) return html`<div class="field"><p class="section-label" style="margin-top:0">${label}</p><input type="hidden" name="answer" value="${prefill}">
    <div class="choices">${t.options.map((o) => html`<label class="choice choice-lettered" style="${o === prefill ? '' : 'opacity:.45'}"><input type="radio" disabled ${o === prefill ? raw('checked') : ''}><span class="letter" aria-hidden="true">${'ABCDEFGH'[t.options.indexOf(o)]}</span><span>${o}</span></label>`)}</div></div>`;
  const v = drafts.has(key) ? drafts.get(key) : prefill ?? '';
  const id = `ans-${key.replace(/\W/g, '-')}`;
  let input;
  if (t.answer_type === 'choice') input = html`<div class="choices" role="radiogroup" aria-labelledby="${id}-l">${t.options.map((o) =>
    html`<label class="choice choice-lettered"><input type="radio" name="answer" value="${o}" ${o === v ? raw('checked') : ''} data-draft="${key}"><span class="letter" aria-hidden="true">${'ABCDEFGH'[t.options.indexOf(o)]}</span><span>${o}</span></label>`)}</div>
    <p class="small muted" style="margin:.4rem 0 0">Tip: press A–${'ABCDEFGH'[t.options.length - 1]} on your keyboard to choose.</p>`;
  else if (t.answer_type === 'open') input = html`<textarea id="${id}" name="answer" data-draft="${key}" rows="8" placeholder="Write your answer and reasoning…">${v}</textarea>`;
  else input = html`<input id="${id}" name="answer" type="text" ${t.answer_type === 'numeric' ? raw('inputmode="decimal"') : ''} data-draft="${key}" value="${v}" autocomplete="off">`;
  return html`<div class="field"><label id="${id}-l" for="${id}">${label}</label>${input}</div>`;
}

const radios = (name, label, opts, key) => html`<fieldset class="field" style="border:0;padding:0;margin:0 0 1rem"><legend style="font-weight:600;font-size:.88rem;margin-bottom:.4rem">${label}</legend>
  <div class="choices" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">${Object.entries(opts).map(([v, l]) =>
    html`<label class="choice"><input type="radio" name="${name}" value="${v}" ${drafts.get(`${key}:${name}`) === v ? raw('checked') : ''} data-draft="${key}:${name}"> ${l}</label>`)}</div></fieldset>`;

const effortScale = (key) => html`<fieldset class="field" style="border:0;padding:0;margin:1.25rem 0 1rem">
  <legend style="font-weight:600;font-size:.88rem;margin-bottom:.4rem">How much mental effort did you invest in this problem?</legend>
  <div class="scale">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => html`<label class="choice"><input type="radio" name="mental_effort" value="${n}" ${drafts.get(`${key}:effort`) === String(n) ? raw('checked') : ''} data-draft="${key}:effort"><span>${n}</span></label>`)}</div>
  <div class="scale-labels"><span>Very, very low</span><span>Very, very high</span></div></fieldset>`;

// Confidence: an explicit click is required (no default position), 0–100% in steps of 10.
const confidenceScale = (key) => html`<fieldset class="field confidence" style="border:0;padding:0;margin:1.25rem 0 1rem">
  <legend style="font-weight:600;font-size:.88rem;margin-bottom:.4rem">How sure are you that this answer is correct?</legend>
  <div class="scale scale-11">${[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((n) => html`<label class="choice"><input type="radio" name="confidence" value="${n}" ${drafts.get(`${key}:conf`) === String(n) ? raw('checked') : ''} data-draft="${key}:conf"><span>${n}%</span></label>`)}</div>
  <div class="scale-labels"><span>Just guessing</span><span>Completely sure</span></div></fieldset>`;

// Short written justification for items that ask for it (scored by blinded reviewers).
const justifyInput = (s, key, prefill) => s.ask_justification ? html`<div class="field"><label for="j-${key.replace(/\W/g, '-')}">Justify your choice <span class="hint">1–3 sentences: why, using the scenario's constraints, and one trade-off or limitation</span></label>
  <textarea id="j-${key.replace(/\W/g, '-')}" name="justification" rows="3" maxlength="3000" data-draft="${key}:just">${drafts.get(`${key}:just`) ?? prefill ?? ''}</textarea></div>` : '';

const ta = (name, label, key, hint = '') => html`<div class="field"><label for="ev-${name}">${label} ${hint && html`<span class="hint">${hint}</span>`}</label>
  <textarea id="ev-${name}" name="${name}" rows="3" data-draft="${key}:${name}">${drafts.get(`${key}:${name}`) ?? ''}</textarea></div>`;

// The AI's automatic answer (AI only / human in the loop): its chosen option, as the AI stated it.
const optionsList = (t) => html`<p class="section-label">Options</p><ol class="option-list">${t.options.map((o, i) =>
  html`<li><span class="letter" aria-hidden="true">${'ABCDEFGH'[i]}</span><span>${o}</span></li>`)}</ol>`;
const opt = (s, a) => html`option ${'ABCDEFGH'[s.task.options.indexOf(a)]}: ${a}`;
const aiText = (s) => s.ai.chat.find((c) => c.step === 'auto' && c.response_text)?.response_text;
const aiAnswerBox = (s) => s.mode === 'hitl'
  // The loop's stages are shown separately: the AI's initial recommendation, and its revised one after the dialogue.
  // The AI's suggestion first; its current recommendation appears only once the person has given feedback.
  ? html`<div class="loop-stages">
      <div class="stage"><span class="stage-label">The AI's suggestion</span>${s.ai.first_answer ? opt(s, s.ai.first_answer) : 'see the AI panel'}</div>
      ${s.ai.followups?.done > 0 && html`<div class="stage ${s.ai.answer !== s.ai.first_answer ? 'changed' : ''}"><span class="stage-label">The AI's recommendation after your feedback</span>${s.ai.answer
        ? html`${opt(s, s.ai.answer)}${s.ai.answer !== s.ai.first_answer ? html` <span class="badge">revised</span>` : html` <span class="small muted">(unchanged)</span>`}` : '—'}</div>`}</div>`
  : html`<div class="alert info" style="margin-bottom:1rem"><strong>The AI's answer:</strong> ${s.ai.answer ? opt(s, s.ai.answer) : 'see its reply in the AI panel (it did not name a single option)'}
      ${aiText(s) && html`<details open style="margin-top:.5rem"><summary class="small"><strong>The AI's justification</strong> (recorded as AI-generated)</summary><div class="pre small" style="margin-top:.35rem">${aiText(s)}</div></details>`}</div>`;

function workArea(s) {
  const { task: t, response: r } = s;
  const k = `${r.id}`;
  if (s.ai.pending) {
    const failed = s.ai.chat.some((c) => c.step === 'auto' && c.error);
    return html`<div class="alert ${failed ? 'bad' : 'info'}">${failed ? 'The AI could not answer this problem. Please try again; if it keeps failing, tell the researcher.' : 'The AI is answering this problem…'}</div>
      <button class="btn btn-primary" id="ai-retry" style="margin-top:1rem">${failed ? 'Try again' : 'Refresh'}</button>`;
  }
  if (s.mode === 'hitl' && r.step === 'ai') {
    const f = s.ai.followups, ready = f.done >= f.required;
    return html`${optionsList(t)}${aiAnswerBox(s)}<p><strong>Your turn: discuss with the AI.</strong> Work with the AI${window.innerWidth > 960 ? ' on the right' : ' below'}: answer its questions, tell it what it missed, and ask it to revise. For example <em>the team is small, so operating cost matters most, please revise</em>, <em>that ignores the latency requirement</em>, <em>why not option B?</em></p>
      <div class="row" style="margin-top:1rem;align-items:center"><span class="badge ${ready ? 'good' : 'warn'}">Feedback rounds: ${f.done} / ${f.required}</span>
        <button class="btn btn-primary" id="to-eval" ${ready ? '' : raw('disabled')}>Continue to review the AI's answer</button></div>`;
  }
  const initial = r.initial_answer != null && html`<p class="section-label">Your initial answer (submitted)</p><div class="readonly-answer">${r.initial_answer}${r.initial_justification && html`<div class="small muted" style="margin-top:.4rem">${r.initial_justification}</div>`}</div>`;
  switch (r.step) {
    case 'initial':
      return html`<form id="f-initial">${answerInput(t, `${k}:initial`, '', 'Your independent answer')}${justifyInput(s, `${k}:initial`)}
        ${s.ask_confidence && confidenceScale(`${k}:initial`)}
        ${s.ask_mental_effort && effortScale(`${k}:initial`)}
        <button class="btn btn-primary" type="submit">Submit initial answer</button></form>`;
    case 'ai':
      return html`${initial}<div class="alert info" style="margin-top:1rem">Use the AI assistant${window.innerWidth > 960 ? ' on the right' : ' below'}. When you have read its response, continue to evaluate it. You will be able to give your final answer after the evaluation.</div>
        <div class="row" style="margin-top:1rem"><button class="btn btn-primary" id="to-eval" ${s.ai.chat.some((c) => c.response_text) ? '' : raw('disabled')}>Continue to critical evaluation</button>
        ${!s.ai.chat.some((c) => c.response_text) && html`<span class="muted small">Ask the assistant at least one question first.</span>`}</div>`;
    case 'evaluate':
      return html`${initial}${s.mode === 'hitl' && html`${optionsList(t)}${aiAnswerBox(s)}`}<p class="section-label">${s.mode === 'hitl' ? 'Critical review of the AI\'s answer' : 'Evaluate the AI response'}</p>
        <form id="f-eval">
          ${radios('agrees', 'Do you agree with the AI-generated answer?', { yes: 'Yes', partly: 'Partly', no: 'No' }, `${k}:eval`)}
          ${radios('believes_correct', 'Do you believe the response is correct?', { yes: 'Yes', unsure: 'Unsure', no: 'No' }, `${k}:eval`)}
          ${s.mode === 'attempt_ai_review' && radios('context_suitable', 'Does the recommendation satisfy the problem constraints?', { yes: 'Yes', unsure: 'Unsure', no: 'No' }, `${k}:eval`)}
          ${s.mode === 'attempt_ai_review' && ta('ignored_requirements', 'Which constraints or assumptions might the recommendation miss?', `${k}:eval`, 'Describe them, or write “none”.')}
          ${s.mode === 'hitl' && radios('context_suitable', 'Does the AI\'s recommendation suit the context of the problem (its requirements, workload and constraints)?', { yes: 'Yes', unsure: 'Unsure', no: 'No' }, `${k}:eval`)}
          ${s.mode === 'hitl' && radios('tradeoffs_considered', 'Does the AI handle the architectural trade-offs correctly?', { yes: 'Yes', unsure: 'Unsure', no: 'No' }, `${k}:eval`)}
          ${s.mode === 'hitl' && radios('reasoning_correct', 'Is the AI\'s justification technically correct?', { yes: 'Yes', unsure: 'Unsure', no: 'No' }, `${k}:eval`)}
          ${s.mode === 'hitl' && ta('ignored_requirements', 'Did the AI ignore any requirement or constraint of the problem?', `${k}:eval`, 'Name it, or write “none”.')}
          ${ta('errors_found', s.mode === 'hitl' ? 'Are there errors or incorrect assumptions in the AI\'s answer?' : 'Did you identify any errors or missing information?', `${k}:eval`, 'Describe them, or write “none”.')}
          ${ta('accepted_parts', 'Which parts of the AI response did you accept?', `${k}:eval`)}
          ${ta('modified_parts', s.mode === 'hitl' ? 'What did you modify or reject, and why?' : 'Which parts did you modify or reject?', `${k}:eval`, 'Write “none” if you changed nothing.')}
          ${radios('decision', 'Overall, what is your decision about the AI suggestion?', { accept: 'Accept', modify: 'Modify', reject: 'Reject' }, `${k}:eval`)}
          ${ta('justification', 'Explain why you accepted or changed the suggested solution.', `${k}:eval`)}
          <button class="btn btn-primary" type="submit">Submit evaluation</button></form>`;
    case 'final':
      return html`${initial}${['ai_only', 'hitl'].includes(s.mode) && aiAnswerBox(s)}<form id="f-final" style="margin-top:${initial ? '1rem' : '0'}">
        ${s.mode === 'ai_only' ? answerInput(t, `${k}:final`, '', 'Choose your answer (as instructed: the AI\'s answer, unchanged)')
          : s.mode === 'hitl' ? answerInput(t, `${k}:final`, s.ai.answer, 'Your final decision (the decision is yours: keep or change the AI\'s choice)')
          : answerInput(t, `${k}:final`, r.initial_answer, s.phase === 'final' ? 'Your answer' : r.initial_answer != null ? 'Your final answer (edit your initial answer if you wish)' : 'Your answer')}
        ${justifyInput(s, `${k}:final`, r.initial_justification)}
        ${s.ask_ai_decision && radios('ai_decision', 'How did you use the AI suggestion in your final answer?', { accept: 'Accepted it', modify: 'Modified it', reject: 'Rejected it' }, `${k}:final`)}
        ${s.ask_confidence && confidenceScale(`${k}:final`)}
        ${s.ask_mental_effort && effortScale(`${k}:final`)}
        <button class="btn btn-primary" type="submit">Submit ${s.phase === 'final' || r.initial_answer == null ? 'answer' : 'final answer'}</button></form>`;
  }
}

function aiPanel(s) {
  if (!s.ai.visible) return '';
  return html`<aside class="card ai-panel" aria-label="AI assistant">
    <div class="ai-head"><span class="logo-mark" aria-hidden="true">AI</span><div><strong>AI assistant</strong><div class="small muted">Questions and replies are recorded for the study</div></div></div>
    <div class="ai-log" id="ai-log">
      ${!s.ai.chat.length && html`<div class="empty small"><strong>No messages yet</strong>Ask a question about the problem to get started.</div>`}
      ${s.ai.chat.map((c) => html`<div class="msg user">${c.prompt}<time>${tm(c.requested_at)}</time></div>
        ${c.error ? html`<div class="msg err">The assistant could not respond. Please try again.</div>` : html`<div class="msg ai">${c.response_text}<time>${tm(c.responded_at)}</time></div>`}`)}
    </div>
    ${s.ai.available ? html`<form class="ai-input" id="f-ai"><label class="sr-only" for="prompt">Message the AI assistant</label>
        <textarea id="prompt" name="prompt" placeholder="${s.mode === 'hitl' ? 'Answer the AI\'s questions, give feedback, or ask it to revise…' : 'Ask the AI assistant…'}" maxlength="4000" data-draft="${s.response.id}:prompt">${drafts.get(`${s.response.id}:prompt`) ?? ''}</textarea>
        <div class="row between"><span class="small muted">Ctrl/⌘ + Enter to send</span><button class="btn btn-accent btn-sm" type="submit">Send</button></div></form>`
      : html`<div class="ai-locked">${s.mode === 'ai_only' ? 'In this round you cannot question the AI: its answer is used as it is.' : 'The AI assistant is closed for this step.'}</div>`}
  </aside>`;
}

function task(s) {
  const t = s.task;
  return [html`<div class="task-layout ${s.ai.visible ? '' : 'solo'} ${s.phase === 'main' ? THEME[s.mode] ?? '' : ''}">
    <section class="card">
      ${banner(s)}${stepper(s)}
      <div class="task-meta"><span class="badge blue">${t.category}</span>
        <span class="timer" id="timer" aria-live="off">⏱ <span id="elapsed">0:00</span>${t.time_limit_sec && html`<span class="muted">/ ${Math.round(t.time_limit_sec / 60)} min suggested</span>`}</span></div>
      <h1>${t.title}</h1>
      <div class="problem">${t.description}</div>
      ${t.instructions && html`<p class="muted pre">${t.instructions}</p>`}
      ${workArea(s)}
    </section>
    ${aiPanel(s)}
  </div>`, s.ai.visible];
}

bind.task = (s) => {
  const offset = Date.parse(s.server_time) - Date.now();
  const start = Date.parse(s.response.started_at);
  const tick = () => {
    const sec = Math.max(0, Math.floor((Date.now() + offset - start) / 1000));
    const el = $('#elapsed');
    if (!el) return clearInterval(timer);
    el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    $('#timer').classList.toggle('over', !!s.task.time_limit_sec && sec > s.task.time_limit_sec);
  };
  tick();
  timer = setInterval(tick, 1000);

  const log = $('#ai-log');
  if (log) log.scrollTop = log.scrollHeight;

  const fi = $('#f-initial');
  if (fi) fi.onsubmit = async (e) => {
    e.preventDefault();
    const { answer, confidence, justification, mental_effort } = formData(fi);
    if (!answer?.trim()) return toast('Please enter an answer before submitting.', 'bad');
    if (s.ask_justification && (justification || '').trim().length < 10) return toast('Please justify your choice and mention one trade-off.', 'bad');
    if (s.ask_confidence && confidence == null) return toast('Please say how sure you are of your answer.', 'bad');
    if (s.ask_mental_effort && !mental_effort) return toast('Please rate your mental effort (1–9).', 'bad');
    if (await confirmBox('Submit your initial answer?', 'Your initial answer is final once submitted and cannot be changed.', 'Submit'))
      act(e.submitter, 'initial', { answer, justification, confidence: confidence == null ? undefined : Number(confidence), mental_effort: mental_effort ? Number(mental_effort) : undefined });
  };
  const ff = $('#f-final');
  if (ff) ff.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(ff);
    if (!d.answer?.trim()) return toast('Please enter an answer before submitting.', 'bad');
    if (s.ask_justification && (d.justification || '').trim().length < 10) return toast('Please justify your choice and mention one trade-off.', 'bad');
    if (s.ask_confidence && d.confidence == null) return toast('Please say how sure you are of your answer.', 'bad');
    if (s.ask_mental_effort && !d.mental_effort) return toast('Please rate your mental effort (1–9).', 'bad');
    if (s.ask_ai_decision && !d.ai_decision) return toast('Please say how you used the AI suggestion.', 'bad');
    if (await confirmBox('Submit your answer?', 'You will move on to the next problem and cannot return to this one.', 'Submit'))
      act(e.submitter, 'final', { answer: d.answer, justification: d.justification, mental_effort: d.mental_effort ? Number(d.mental_effort) : undefined, ai_decision: d.ai_decision,
        confidence: d.confidence == null ? undefined : Number(d.confidence) });
  };
  document.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(TEXTAREA|INPUT|SELECT)$/.test(document.activeElement?.tagName) && document.activeElement.type !== 'radio') return;
    if (document.querySelector('dialog[open]')) return;
    const i = 'abcdefgh'.indexOf(e.key.toLowerCase());
    const opts = $$('#f-initial input[name=answer], #f-final input[name=answer]');
    if (i >= 0 && opts[i]) { opts[i].checked = true; opts[i].dispatchEvent(new Event('change', { bubbles: true })); opts[i].focus(); }
  };
  const fe = $('#f-eval');
  if (fe) fe.onsubmit = (e) => { e.preventDefault(); act(e.submitter, 'evaluation', formData(fe)); };
  const rt = $('#ai-retry');
  if (rt) rt.onclick = () => busy(rt, async () => render(await api('GET', '/api/p/state')));
  const te = $('#to-eval');
  if (te) te.onclick = () => act(te, 'to-evaluate');

  const fa = $('#f-ai');
  if (fa) {
    const send = (e) => {
      e?.preventDefault();
      const prompt = $('#prompt').value.trim();
      if (!prompt) return;
      const btn = $('button[type=submit]', fa);
      $('#ai-log').insertAdjacentHTML('beforeend', String(html`<div class="msg user">${prompt}</div><div class="msg ai typing" aria-label="Assistant is responding"><span></span><span></span><span></span></div>`));
      $('#ai-log').scrollTop = 1e9;
      $('#prompt').disabled = true;
      busy(btn, async () => {
        try { drafts.delete(`${s.response.id}:prompt`); render(await api('POST', '/api/p/ai', { prompt })); }
        catch (x) { drafts.set(`${s.response.id}:prompt`, prompt); render(await api('GET', '/api/p/state')); throw x; }
      });
    };
    fa.onsubmit = send;
    $('#prompt').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); };
  }
};

function saveDraft(e) {
  const k = e.target.dataset?.draft;
  if (k) drafts.set(k, e.target.value);
}
