// Shared helpers: API calls, safe templating, feedback, formatting.

// Staff screens use hash routes (#/results, #/overview, #/a/3…); the participant study uses none (or #/home).
// The two have separate sessions, so the analytics can be open in another tab during the study.
export const staffView = () => !['', '#', '#/home'].includes(location.hash);

export async function api(method, url, body) {
  const headers = { ...(body ? { 'content-type': 'application/json' } : {}), ...(staffView() ? { 'x-staff': '1' } : {}) };
  const res = await fetch(url, { method, credentials: 'same-origin', headers, body: body ? JSON.stringify(body) : undefined });
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
  if (res.status === 401 && !url.startsWith('/api/login')) { location.hash = staffView() ? '#/staff' : ''; location.reload(); }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

// Tagged template: interpolations are escaped unless wrapped in raw().
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);
export function html(strings, ...vals) {
  return raw(strings.reduce((out, s, i) => out + s + (i < vals.length ? fmtVal(vals[i]) : ''), ''));
}
const fmtVal = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(fmtVal).join('') : v === false || v == null ? '' : esc(v));

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function mount(el, content) { el.innerHTML = String(content); return el; }

export function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'bad' ? 6000 : 3500);
}

// Run an async action with a button spinner and error toast.
export async function busy(btn, fn) {
  const label = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> ' + label; }
  try { return await fn(); }
  catch (e) { toast(e.message, 'bad'); }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
}

export function dialog(title, body, actions = []) {
  const d = document.createElement('dialog');
  mount(d, html`<form method="dialog"><div class="d-body"><h2>${title}</h2>${body}</div><div class="d-foot"></div></form>`);
  const foot = $('.d-foot', d);
  return new Promise((resolve) => {
    for (const a of actions) {
      const b = document.createElement('button');
      b.className = `btn ${a.cls || 'btn-ghost'}`;
      b.textContent = a.label;
      b.type = 'button';
      // onClick returning false (or throwing) keeps the dialog open.
      b.onclick = async () => {
        let result = a.value;
        if (a.onClick) {
          let failed = false;
          result = await busy(b, async () => { try { return await a.onClick(d); } catch (e) { failed = true; throw e; } });
          if (failed || result === false) return;
        }
        resolve(result ?? a.value);
        d.close();
      };
      foot.append(b);
    }
    d.addEventListener('close', () => { resolve(null); d.remove(); });
    document.body.append(d);
    d.showModal();
  });
}
export const confirmBox = (title, msg, okLabel = 'Confirm', cls = 'btn-primary') =>
  dialog(title, html`<p>${msg}</p>`, [{ label: 'Cancel', value: false }, { label: okLabel, value: true, cls }]);

export const pct = (x) => (x?.mean == null ? '—' : `${Math.round(x.mean * 100)}%`);
export const num = (x, d = 1) => (x?.mean == null ? '—' : x.mean.toFixed(d));
export const secs = (s) => {
  if (s == null) return '—';
  const v = typeof s === 'object' ? s.mean : s;
  if (v == null) return '—';
  return v < 90 ? `${Math.round(v)}s` : `${Math.floor(v / 60)}m ${String(Math.round(v % 60)).padStart(2, '0')}s`;
};
export const dt = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export const tm = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
export const CONDITIONS = { 1: 'No AI', 2: 'AI from start', 3: 'Attempt first, then AI', 4: 'Attempt, AI, critical evaluation' };
// Human-in-the-loop banks (design 'hitl3') use three different conditions under the same numbers.
export const HITL_CONDITIONS = { 1: 'Human only', 2: 'Direct AI adoption', 3: 'Human-in-the-loop' };
export const condLabels = (design) => (design === 'hitl3' ? HITL_CONDITIONS : CONDITIONS);
export const HITL_COLORS = ['#0d9488', '#2563eb', '#7c3aed']; // C1 teal · C2 blue · C3 purple
export const condDot = (c, design) => (design === 'hitl3' ? `hcond-${c}` : `cond-${c}`);
export const condBadge = (c, design) => (c ? html`<span class="badge"><span class="dot ${condDot(c, design)}"></span>C${c} · ${condLabels(design)[c]}</span>` : html`<span class="badge">Unassigned</span>`);
export const STATUS = { registered: ['Not started', ''], consented: ['Consented', 'blue'], profiled: ['Profile done', 'blue'], main: ['Main tasks', 'warn'],
  final: ['Final assessment', 'warn'], completed: ['Completed', 'good'], withdrawn: ['Withdrawn', 'bad'] };
export const statusBadge = (s) => html`<span class="badge ${STATUS[s]?.[1] || ''}">${STATUS[s]?.[0] || s}</span>`;
// Shortcut to the study-wide analytics, opened in a new tab (staff sign-in there; the study session is untouched).
export const ANALYTICS_LINK = html`<a class="btn btn-ghost btn-sm analytics-link" href="/#/results" target="_blank" rel="noopener" title="Study analytics: results of all participants (opens in a new tab)">📊 Analytics</a>`;
export const LOGO = html`<span class="logo"><span class="logo-mark" aria-hidden="true">C</span><span>Human-in-the-Loop AI Study</span></span>`;

export function download(filename, text, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const formData = (form) => Object.fromEntries(new FormData(form).entries());

export async function logout() {
  await api('POST', '/api/logout');
  location.hash = staffView() ? '#/staff' : '';
  location.reload();
}
