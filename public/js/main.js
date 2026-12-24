import { api, html, mount, $, busy, LOGO, formData, staffView, ANALYTICS_LINK } from './core.js?v=11';
import { participantApp } from './participant.js?v=11';
import { adminApp } from './admin.js?v=11';
import { evaluatorApp } from './evaluator.js?v=11';

const app = $('#app');

async function boot() {
  const me = await api('GET', '/api/me').catch(() => null);
  if (staffView()) {   // staff tab: analytics / admin / evaluation
    if (me?.role === 'admin') return adminApp(app, me);
    if (me?.role === 'evaluator') return evaluatorApp(app, me);
    return login('staff');
  }
  if (!me) return login();
  if (me.role === 'participant') return location.hash === '#/home' ? login('participant', true) : participantApp(app);
  if (me.role === 'admin') return adminApp(app, me);
  if (me.role === 'evaluator') return evaluatorApp(app, me);
}

let access = 'name';
async function login(as = location.hash === '#/staff' ? 'staff' : 'participant', resume = false) {
  const cfg = (await api('GET', '/api/public-config').catch(() => null)) ?? {};
  access = cfg.participant_access ?? 'name';
  const byCode = access === 'code';
  mount(app, html`
  <div class="login">
    <section class="login-brand">
      <div class="ai-stickers" aria-hidden="true">
        <span class="ai-sticker sticker-bot">✦<b>AI</b></span>
        <span class="ai-sticker sticker-brain">🧠</span>
        <span class="ai-sticker sticker-spark">✦</span>
      </div>
      ${LOGO}
      <div>
        <p class="eyebrow">Controlled experimental study</p>
        <h1>${cfg.study_title ?? 'Research study'}</h1>
        <p class="brand-extra">${cfg.study_intro ?? ''}</p>
        ${cfg.demo && html`<p class="badge warn" style="margin-top:.5rem">DEMO MODE · simulated AI · not study data</p>`}
        ${cfg.analytics_link && html`<p style="margin-top:.75rem">${ANALYTICS_LINK}</p>`}
      </div>
      <p class="small brand-extra" style="color:#8597b5">${byCode ? 'Your responses are stored under an anonymous participant ID. No names or contact details are collected.'
        : 'For analysis, responses are stored under an anonymous code. Your name is visible only to the research team and is never included in exported research data.'}</p>
    </section>
    <section class="login-form">
      <div class="card fade-in">
        ${resume ? html`<div class="welcome-mark" aria-hidden="true"><span>✦</span><b>AI</b></div><h2>Welcome back</h2>
        <p class="muted small">Your progress is saved. Continue where you left off.</p>
        <button class="btn btn-primary" id="resume" style="width:100%;margin-top:.5rem">Continue Experiment</button>`
        : as === 'participant' && byCode ? html`<h2>Join the study</h2>
        <p class="muted small">Enter the participant ID and access key from your invitation.</p>
        <form id="login-form" novalidate>
          <div class="field"><label for="u">Participant ID</label><input id="u" name="username" type="text" autocomplete="username" autocapitalize="characters" placeholder="P-XXXXXX" required></div>
          <div class="field"><label for="pw">Access key</label><input id="pw" name="password" type="password" autocomplete="current-password" required></div>
          <div id="login-err" class="alert bad" hidden role="alert"></div>
          <button class="btn btn-primary" style="width:100%;margin-top:.5rem" type="submit">Start</button>
        </form>
        <p class="small" style="margin:1.5rem 0 0;text-align:center"><a href="#/staff" class="muted">Research staff sign in</a></p>`
        : as === 'participant' ? html`<div class="welcome-mark" aria-hidden="true"><span>✦</span><b>AI</b></div><h2>Welcome</h2>
        <p class="muted small">Enter your name to begin the experiment. No account or password is needed.</p>
        <form id="join-form" novalidate>
          <div class="field"><label for="name">Your name</label><input id="name" name="name" type="text" autocomplete="name" maxlength="60" required></div>
          <div id="login-err" class="alert bad" hidden role="alert"></div>
          <button class="btn btn-primary" style="width:100%;margin-top:.5rem" type="submit">Start Experiment</button>
          <p class="small muted" style="margin-top:1rem">Your progress is saved in this browser, so you can close the page and come back on the same device to continue.</p>
        </form>
        <div class="welcome-notes" aria-label="Study features"><span>✦ No account</span><span>⌁ Progress saved</span><span>◌ Research study</span></div>
        <p class="small" style="margin:1.5rem 0 0;text-align:center"><a href="#/staff" class="muted">Research staff sign in</a></p>` : html`<h2>Staff sign in</h2>
        <p class="muted small">Administrators and human evaluators. Participants: enter your name to take the study.</p>
        <form id="login-form" novalidate>
          <div class="field"><label for="u">Username</label><input id="u" name="username" type="text" autocomplete="username" required autocapitalize="none"></div>
          <div id="login-err" class="alert bad" hidden role="alert"></div>
          <button class="btn btn-primary" style="width:100%;margin-top:.5rem" type="submit">Sign in</button>
        </form>
        <p class="small" style="margin:1.5rem 0 0;text-align:center"><a href="#/home" class="muted">← Back to participant entry</a></p>`}
      </div>
    </section>
  </div>`);
  if (resume) {
    // replaceState, not location.hash, so onhashchange doesn't re-render the home page mid-boot.
    $('#resume').onclick = () => { history.replaceState(null, '', location.pathname); boot(); };
    return;
  }
  const form = $('#join-form') || $('#login-form');
  form.onsubmit = (e) => {
    e.preventDefault();
    const err = $('#login-err');
    err.hidden = true;
    busy(e.submitter, async () => {
      try {
        let role = as;
        if (as === 'participant' && !byCode) await api('POST', '/api/join', formData(form));
        else await api('POST', '/api/login', { ...formData(form), as }).catch(async (x) => {
          // A name that is not a staff account on the staff form: sign them in as a participant (anyone may take the study).
          if (as !== 'staff' || byCode || x.message !== 'Username not recognised.') throw x;
          history.replaceState(null, '', '/');   // participant context (sid cookie), so an existing study session resumes
          await api('POST', '/api/join', { name: formData(form).username });
          role = 'participant';
        });
        // Staff land on the requested page (or Study results); participants on the study.
        if (role === 'participant') { history.replaceState(null, '', '/'); location.hash = ''; }
        else if (location.hash === '#/staff') history.replaceState(null, '', '#/results');
        boot();
      } catch (x) { err.textContent = x.message; err.hidden = false; }
    });
  };
  form.querySelector('input').focus();
}


window.onhashchange = () => { if (!document.querySelector('.shell, .p-main')) login(); };
boot();
