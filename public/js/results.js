// Participant's personal results: headline tiles, plain-language findings, four simple charts, full table.
import { html } from './core.js?v=3';

// Labels by how a round was worked (mode); rounds from before modes existed map from the classic condition number.
const modeOf = (r) => r.mode ?? { 1: 'solo', 2: 'ai_free', 3: 'attempt_ai', 4: 'attempt_ai_review' }[r.condition];
const METHOD = { solo: 'On your own (no AI)', ai_free: 'AI available from the start', attempt_ai: 'Your attempt first, then AI', attempt_ai_review: 'Your attempt, AI, then critical evaluation',
  ai_only: 'AI only: the AI\'s answer, unchanged', hitl: 'Human in the loop: you questioned and reviewed the AI' };
const SHORT = { solo: 'No AI', ai_free: 'AI from start', attempt_ai: 'You first, then AI', attempt_ai_review: 'You, AI, then review', ai_only: 'AI only', hitl: 'You in the loop' };
const TINY = { solo: 'No AI', ai_free: 'AI at start', attempt_ai: 'You → AI', attempt_ai_review: 'You → AI → review', ai_only: 'AI only', hitl: 'AI ⇄ you' };
const COLOR = { 1: '#2a78d6', 2: '#eb6834', 3: '#1baf7a', 4: '#eda100', final: '#1c3664' };

const pctOf = (r) => (r.auto_total ? Math.round((r.correct / r.auto_total) * 100) : null);
const fmtTime = (sec) => (sec == null ? '—' : sec < 90 ? `${Math.round(sec)} seconds` : `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s`);
const shortTime = (sec) => (sec == null ? '—' : sec < 90 ? `${Math.round(sec)}s` : `${Math.floor(sec / 60)}m ${String(Math.round(sec % 60)).padStart(2, '0')}s`);
const pooled = (rs) => {
  const tot = rs.reduce((a, r) => a + r.auto_total, 0);
  return tot ? Math.round((rs.reduce((a, r) => a + r.correct, 0) / tot) * 100) : null;
};
const PHRASE = { solo: 'no AI', ai_free: 'AI from the start', attempt_ai: 'your attempt first, then AI', attempt_ai_review: 'your attempt, AI, then review',
  ai_only: 'AI only', hitl: 'you in the loop with the AI' };
const roundName = (r) => `Round ${r.round} (${PHRASE[modeOf(r)]})`;
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
// One round → "Round 3 (method)"; several → "Rounds 1, 2 and 4".
const roundsName = (rs) => (rs.length === 1 ? roundName(rs[0]) : `Rounds ${list(rs.map((r) => r.round))}`);

function parts(R) {
  return [
    ...R.rounds.map((r) => ({ ...r, key: r.condition, label: [`Round ${r.round}`, TINY[modeOf(r)]], name: roundName(r), method: METHOD[modeOf(r)] })),
    { ...R.final, key: 'final', label: ['Final set', 'No AI'], name: 'the final set', method: 'On your own (no AI), new questions' },
  ];
}

// Plain-language observations generated from the participant's own numbers. Descriptive, never diagnostic.
export function findings(R) {
  const out = [];
  const rounds = R.rounds.filter((r) => r.auto_total);
  const scored = rounds.map((r) => ({ r, p: pctOf(r) }));

  if (scored.length) {
    const max = Math.max(...scored.map((x) => x.p)), min = Math.min(...scored.map((x) => x.p));
    if (max === min) out.push(['🎯', `Your accuracy was the same (${max}%) in every round, whichever way you worked.`]);
    else {
      const best = roundsName(scored.filter((x) => x.p === max).map((x) => x.r));
      const worst = roundsName(scored.filter((x) => x.p === min).map((x) => x.r));
      out.push(['🏆', `You scored highest in ${best}: ${max}% correct.`]);
      out.push(['📉', `You scored lowest in ${worst}: ${min}% correct.`]);
    }
  }

  const noAI = rounds.filter((r) => r.condition === 1), withAI = rounds.filter((r) => r.condition !== 1);
  const a = pooled(noAI), b = pooled(withAI);
  if (a != null && b != null) {
    const verdict = b > a ? 'You did better when AI was available.' : b < a ? 'You did better when working on your own.' : 'Your results were the same with and without AI.';
    out.push(['🤖', `Without AI you got ${a}% right. In the rounds where AI was available you got ${b}% right on average. ${verdict}`]);
  }

  const all = pooled(rounds), fin = pctOf(R.final);
  if (fin != null && all != null) {
    const cmp = fin > all ? 'higher than' : fin < all ? 'lower than' : 'the same as';
    out.push(['🧠', `In the final set (new questions, no AI for anyone) you scored ${fin}%. That is ${cmp} your average of ${all}% across the four rounds. This part shows how well you solve new problems on your own.`]);
  }

  const timed = R.rounds.filter((r) => r.avg_time_s != null);
  if (timed.length > 1) {
    const fast = timed.reduce((x, y) => (y.avg_time_s < x.avg_time_s ? y : x));
    const slow = timed.reduce((x, y) => (y.avg_time_s > x.avg_time_s ? y : x));
    out.push(['⏱', `You were quickest in ${roundName(fast)} at about ${fmtTime(fast.avg_time_s)} per problem, and slowest in ${roundName(slow)} at about ${fmtTime(slow.avg_time_s)} per problem.`]);
  }

  const eff = R.rounds.filter((r) => r.avg_effort != null);
  if (eff.length > 1) {
    const hi = eff.reduce((x, y) => (y.avg_effort > x.avg_effort ? y : x));
    const lo = eff.reduce((x, y) => (y.avg_effort < x.avg_effort ? y : x));
    if (hi.avg_effort !== lo.avg_effort) out.push(['💭', `${roundName(hi)} felt the most demanding (effort ${hi.avg_effort.toFixed(1)} out of 9). ${roundName(lo)} felt the easiest (${lo.avg_effort.toFixed(1)} out of 9).`]);
  }

  const aiRounds = R.rounds.filter((r) => r.condition !== 1);
  const asked = aiRounds.reduce((x, r) => x + r.prompts, 0);
  const unused = aiRounds.filter((r) => r.prompts === 0 && r.tasks);
  if (aiRounds.length) {
    const most = aiRounds.reduce((x, y) => (y.prompts > x.prompts ? y : x));
    out.push(['💬', asked
      ? `You asked the AI ${asked} question${asked === 1 ? '' : 's'} in total, most of them in ${roundName(most)}: ${most.prompts}.${unused.length ? ` You did not ask it anything in ${roundsName(unused)}, even though it was available.` : ''}`
      : 'You did not ask the AI any questions, even in the rounds where it was available.']);
  }

  if (R.self_estimate != null && R.actual_total) {
    const est = Math.round((R.self_estimate / R.self_estimate_total) * 100), act = Math.round((R.actual_correct / R.actual_total) * 100);
    const gap = est - act;
    out.push(['🔮', `You thought you got ${R.self_estimate} of ${R.self_estimate_total} right (${est}%). You actually got ${act}% right. ${Math.abs(gap) <= 10 ? 'Your estimate was close.' : gap > 0 ? 'You overestimated how well you did.' : 'You did better than you thought.'}`]);
  }

  const cw = R.rounds.filter((r) => r.condition !== 1 && r.avg_confidence != null), cn = R.rounds.find((r) => r.condition === 1 && r.avg_confidence != null);
  if (cw.length && cn) {
    const withConf = Math.round(cw.reduce((a, r) => a + r.avg_confidence, 0) / cw.length), noConf = Math.round(cn.avg_confidence);
    out.push(['📊', `You felt ${withConf}% sure of your answers when AI was available, and ${noConf}% sure without it. ${Math.abs(withConf - noConf) < 5 ? 'Your confidence was about the same.' : withConf > noConf ? 'AI made you feel more confident.' : 'You felt more confident on your own.'}`]);
  }

  if (R.misled.total) out.push(['🧪', `On ${R.misled.total} question${R.misled.total === 1 ? '' : 's'} the AI was deliberately set to give a wrong answer (see the note below). You went along with it ${R.misled.followed} time${R.misled.followed === 1 ? '' : 's'}${R.misled.followed ? '' : ': well spotted'}.`]);

  const perRound = Math.max(0, ...R.rounds.map((r) => r.auto_total));
  out.push(['ℹ️', `Keep in mind: each round had only ${perRound} automatically scored question${perRound === 1 ? '' : 's'}, so one answer can change a round's score a lot. Treat these results as a rough picture, not a precise measurement.`]);
  return out;
}

export function resultsView(s) {
  const R = s.results;
  const I = s.interpretation;
  const P = parts(R);
  const rounds = R.rounds.filter((r) => r.auto_total);
  const best = rounds.length ? rounds.reduce((x, y) => (pctOf(y) > pctOf(x) ? y : x)) : null;
  const allSame = rounds.length && rounds.every((r) => pctOf(r) === pctOf(rounds[0]));
  const totalSec = P.reduce((a, r) => a + (r.avg_time_s ?? 0) * r.tasks, 0);
  const tile = (label, value, sub) => html`<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
  const chart = (id, title, sub) => html`<section class="card"><h3 style="margin-bottom:.15rem">${title}</h3><p class="small muted">${sub}</p>
    <div class="chart-box" style="height:240px"><canvas id="${id}" role="img" aria-label="${title}"></canvas></div></section>`;
  const bar = (v) => (v == null ? html`<span class="muted">—</span>` : html`<div class="row" style="gap:.5rem;flex-wrap:nowrap"><div class="progress-bar" style="flex:1;min-width:60px;height:8px"><span style="width:${v}%"></span></div><strong style="min-width:3ch">${v}%</strong></div>`);

  return html`
    <div class="card center-hero"><div class="icon" aria-hidden="true">✓</div><h1>Participation complete</h1><p class="pre">${s.message}</p></div>

    <h2 style="margin:1.75rem 0 .75rem">Your results at a glance</h2>
    <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
      ${tile(R.rounds.length === 1 ? 'Correct in the main tasks' : `Correct in the ${R.rounds.length} rounds`, pooled(rounds) == null ? '—' : `${pooled(rounds)}%`, `${rounds.reduce((a, r) => a + r.correct, 0)} of ${rounds.reduce((a, r) => a + r.auto_total, 0)} scored questions`)}
      ${tile('Final set (on your own)', pctOf(R.final) == null ? '—' : `${pctOf(R.final)}%`, `${R.final.correct} of ${R.final.auto_total} correct`)}
      ${tile('Your best way of working', allSame ? 'All equal' : best ? SHORT[modeOf(best)] : '—', allSame ? 'same score in every round' : best ? `${pctOf(best)}% in Round ${best.round}` : '')}
      ${tile('Questions asked to the AI', R.rounds.reduce((a, r) => a + r.prompts, 0), `${shortTime(totalSec)} spent on problems in total`)}
    </div>

    ${I && html`<section class="card interpretation-card" style="margin-top:1rem">
      <div class="interpretation-mark" aria-hidden="true">✦</div>
      <div class="interpretation-body"><p class="section-label" style="margin-top:0">Personalised descriptive summary</p><h2>What Your Results Suggest</h2>
        <p class="interpretation-text">${I.en}</p>
        <details class="interpretation-ar"><summary>العربية</summary><p dir="rtl" lang="ar">${I.ar}</p></details>
        <p class="small muted" style="margin: .8rem 0 0">Generated from your recorded scores and interactions at completion. It is descriptive, not a diagnosis or a statistical conclusion about you.</p>
      </div>
    </section>`}

    <section class="card" style="margin-top:1rem">
      <h2>What your results show</h2>
      <ul style="list-style:none;padding:0;margin:.5rem 0 0;display:grid;gap:.75rem">
        ${findings(R).map(([icon, text]) => html`<li class="row" style="align-items:flex-start;flex-wrap:nowrap;gap:.75rem"><span aria-hidden="true" style="font-size:1.25rem;line-height:1.4">${icon}</span><span style="font-size:1rem">${text}</span></li>`)}
      </ul>
    </section>

    <div class="legend" style="margin:1.5rem 0 .5rem;justify-content:center">${[...R.rounds].sort((x, y) => x.condition - y.condition).map((r) => html`<span><i style="background:${COLOR[r.condition]}"></i>${METHOD[modeOf(r)]}</span>`)}<span><i style="background:${COLOR.final}"></i>Final set</span></div>
    <div class="grid results-charts">
      ${chart('rc-acc', 'How accurate were you?', 'Percentage of scored questions you got right. Higher is better.')}
      ${chart('rc-time', 'How long did each problem take?', 'Average time per problem. Shorter is faster.')}
      ${chart('rc-effort', 'How hard did it feel?', 'Your own rating of mental effort, from 1 (very low) to 9 (very high).')}
      ${chart('rc-ai', 'How much did you use the AI?', 'Number of questions you asked the AI assistant.')}
    </div>

    <section class="card" style="margin-top:1rem">
      <h3>Full details</h3>
      ${P.some((r) => r.open_items) && html`<p class="muted small">Accuracy covers the automatically scored problems. Written answers are scored later by human evaluators, so they are not included here.</p>`}
      <div class="table-wrap"><table><thead><tr><th>Part</th><th>How you worked</th><th>Accuracy</th><th class="num">Correct</th><th class="num">Avg time / problem</th><th class="num">AI questions</th><th class="num">Mental effort</th><th class="num">How sure you felt</th></tr></thead>
      <tbody>${P.map((r) => html`<tr><td><strong>${r.label[0]}</strong></td><td>${r.method}</td><td style="min-width:150px">${bar(pctOf(r))}</td>
        <td class="num">${r.auto_total ? `${r.correct}/${r.auto_total}` : '—'}</td><td class="num">${shortTime(r.avg_time_s)}</td><td class="num">${r.prompts}</td>
        <td class="num">${r.avg_effort == null ? '—' : `${r.avg_effort.toFixed(1)}/9`}</td><td class="num">${r.avg_confidence == null ? '—' : `${Math.round(r.avg_confidence)}%`}</td></tr>`)}</tbody></table></div>
      ${s.debrief && html`<div class="alert warn" style="margin-top:1rem"><strong>Please read: study debrief</strong><p class="pre" style="margin:.35rem 0 0">${s.debrief}</p></div>`}
      <p class="small muted" style="margin-top:.75rem">These are your own results only, provided for your interest. They are not a diagnosis or a judgement of ability.</p>
    </section>`;
}

// Writes each bar's value above it, so the chart can be read without hovering.
const valueLabels = {
  id: 'valueLabels',
  afterDatasetsDraw(chart, _args, opts) {
    const { ctx } = chart;
    ctx.save();
    ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = '#0f1b2d';
    ctx.textAlign = 'center';
    chart.getDatasetMeta(0).data.forEach((bar, i) => {
      const v = chart.data.datasets[0].data[i];
      if (v != null) ctx.fillText(opts.fmt(v), bar.x, bar.y - 6);
    });
    ctx.restore();
  },
};

export function drawResults(R) {
  if (!window.Chart) return;
  const P = parts(R);
  const colors = P.map((p) => COLOR[p.key]);
  const narrow = window.matchMedia('(max-width: 600px)').matches;
  const draw = (id, data, fmt, max, hideFinal = false, step) => {
    const idx = P.map((_, i) => i).filter((i) => !(hideFinal && P[i].key === 'final'));
    new window.Chart(document.getElementById(id), {
      type: 'bar',
      // Narrow screens: short labels; the colour legend above the charts names each method.
      data: { labels: idx.map((i) => (narrow ? (P[i].key === 'final' ? 'Final' : `R${P[i].round}`) : P[i].label)), datasets: [{ data: idx.map((i) => data[i]), backgroundColor: idx.map((i) => colors[i]), borderRadius: 4, borderSkipped: 'start', maxBarThickness: 44 }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 500 }, layout: { padding: { top: 22 } },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#46546a', font: { size: 11 }, maxRotation: 0, autoSkip: false } },
          y: { beginAtZero: true, max, grace: max ? 0 : '15%', grid: { color: '#eef1f6' }, border: { display: false }, ticks: { color: '#6b778a', precision: 0, stepSize: step, callback: (v) => fmt(v, true) } },
        },
        plugins: { legend: { display: false }, valueLabels: { fmt },
          tooltip: { backgroundColor: '#0b1a33', padding: 10, callbacks: { title: (c) => P[idx[c[0].dataIndex]].method, label: (c) => ` ${fmt(c.raw)}` } } },
      },
      plugins: [valueLabels],
    });
  };
  draw('rc-acc', P.map(pctOf), (v) => `${v}%`, 100, false, 25);
  draw('rc-time', P.map((p) => (p.avg_time_s == null ? null : Math.round(p.avg_time_s))), (v, axis) => (axis ? `${v}s` : shortTime(v)));
  draw('rc-effort', P.map((p) => (p.avg_effort == null ? null : Math.round(p.avg_effort * 10) / 10)), (v) => (Number.isInteger(v) ? `${v}` : v.toFixed(1)), 9, false, 3);
  draw('rc-ai', P.map((p) => p.prompts), (v) => `${v}`, undefined, true);
}
