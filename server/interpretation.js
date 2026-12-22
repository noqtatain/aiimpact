// Evidence-bound, bilingual result narratives. These are deterministic templates rather than free-form
// LLM output: every claim is traceable to the stored result metrics and no participant answer leaves the server.
const pct = (correct, total) => (total ? Math.round((correct / total) * 100) : null);
const fmt = (x) => (x == null ? '—' : `${x}%`);
// Keyed by mode (how the round was worked); rounds without a mode are classic and map from the condition number.
const CLASSIC = { 1: 'solo', 2: 'ai_free', 3: 'attempt_ai', 4: 'attempt_ai_review' };
const modeKey = (r) => r.mode ?? CLASSIC[r.condition];
const METHOD = {
  solo: 'working independently', ai_free: 'having AI available from the start',
  attempt_ai: 'attempting first and then using AI', attempt_ai_review: 'attempting, using AI, and critically reviewing it',
  ai_only: 'submitting the AI\'s answer unchanged', hitl: 'questioning and reviewing the AI\'s answer (human in the loop)',
};
const METHOD_AR = {
  solo: 'العمل باستقلالية', ai_free: 'إتاحة الذكاء الاصطناعي منذ البداية',
  attempt_ai: 'المحاولة أولًا ثم استخدام الذكاء الاصطناعي', attempt_ai_review: 'المحاولة ثم استخدام الذكاء الاصطناعي ومراجعته نقديًا',
  ai_only: 'تسليم إجابة الذكاء الاصطناعي كما هي', hitl: 'مناقشة إجابة الذكاء الاصطناعي ومراجعتها (الإنسان ضمن الحلقة)',
};

const pooled = (rs) => {
  const total = rs.reduce((n, r) => n + (r.auto_total || 0), 0);
  const correct = rs.reduce((n, r) => n + (r.correct || 0), 0);
  return { total, correct, value: pct(correct, total) };
};

export function participantInterpretation(R) {
  const rounds = R.rounds.filter((r) => r.auto_total);
  const noAI = pooled(rounds.filter((r) => r.condition === 1));
  const ai = pooled(rounds.filter((r) => r.condition !== 1));
  const final = { total: R.final.auto_total || 0, correct: R.final.correct || 0, value: pct(R.final.correct || 0, R.final.auto_total || 0) };
  const best = rounds.length ? rounds.reduce((a, b) => ((pct(b.correct, b.auto_total) ?? -1) > (pct(a.correct, a.auto_total) ?? -1) ? b : a)) : null;
  const prompts = rounds.reduce((n, r) => n + (r.prompts || 0), 0);
  const allScored = pooled(rounds);
  const withConfidence = rounds.filter((r) => r.condition !== 1 && r.avg_confidence != null);
  const noConfidence = rounds.filter((r) => r.condition === 1 && r.avg_confidence != null);
  const confAI = withConfidence.length ? Math.round(withConfidence.reduce((n, r) => n + r.avg_confidence, 0) / withConfidence.length) : null;
  const confNoAI = noConfidence.length ? Math.round(noConfidence.reduce((n, r) => n + r.avg_confidence, 0) / noConfidence.length) : null;
  const delta = noAI.value != null && ai.value != null ? ai.value - noAI.value : null;
  const small = Math.min(noAI.total || Infinity, ai.total || Infinity, final.total || Infinity) < 5;
  const en = [], ar = [];

  if (delta == null) {
    en.push(`Your results include too few comparable automatically scored answers to compare AI-available and independent performance; you made ${prompts} AI prompt${prompts === 1 ? '' : 's'}.`);
    ar.push(`لا تتضمن نتائجك إجابات تلقائية التقييم قابلة للمقارنة بما يكفي لمقارنة الأداء مع إتاحة الذكاء الاصطناعي وبشكل مستقل؛ وقد أرسلت ${prompts} طلب${prompts === 1 ? '' : 'ات'} للذكاء الاصطناعي.`);
  } else if (Math.abs(delta) < 1) {
    en.push(`Your results suggest no observed accuracy difference between independent work (${fmt(noAI.value)}, ${noAI.correct}/${noAI.total}) and rounds where AI was available (${fmt(ai.value)}, ${ai.correct}/${ai.total}); AI availability is distinct from use, and you made ${prompts} prompt${prompts === 1 ? '' : 's'}.`);
    ar.push(`تشير نتائجك إلى عدم وجود فرق ملحوظ في الدقة بين العمل المستقل (${fmt(noAI.value)}، ${noAI.correct}/${noAI.total}) والجولات التي أُتيح فيها الذكاء الاصطناعي (${fmt(ai.value)}، ${ai.correct}/${ai.total})؛ وإتاحة الذكاء الاصطناعي تختلف عن استخدامه الفعلي، وقد أرسلت ${prompts} طلب${prompts === 1 ? '' : 'ات'}.`);
  } else {
    const direction = delta > 0 ? 'higher' : 'lower';
    const directionAr = delta > 0 ? 'أعلى' : 'أقل';
    en.push(`Your observed accuracy was ${direction} in rounds where AI was available (${fmt(ai.value)}, ${ai.correct}/${ai.total}) than when working independently (${fmt(noAI.value)}, ${noAI.correct}/${noAI.total}), a ${Math.abs(delta)}-point descriptive difference; this does not establish an individual AI effect.`);
    ar.push(`كانت دقتك المرصودة ${directionAr} في الجولات التي أُتيح فيها الذكاء الاصطناعي (${fmt(ai.value)}، ${ai.correct}/${ai.total}) مقارنة بالعمل المستقل (${fmt(noAI.value)}، ${noAI.correct}/${noAI.total})، بفارق وصفي قدره ${Math.abs(delta)} نقطة؛ ولا يثبت ذلك أثرًا فرديًا للذكاء الاصطناعي.`);
  }

  if (best) {
    const v = pct(best.correct, best.auto_total);
    en.push(`Your performance was strongest when ${METHOD[modeKey(best)]} (${fmt(v)}, ${best.correct}/${best.auto_total}); this is a pattern within a small set of questions, not a ranking of ability.`);
    ar.push(`كان أداؤك الأقوى عند ${METHOD_AR[modeKey(best)]} (${fmt(v)}، ${best.correct}/${best.auto_total})؛ وهذا نمط ضمن عدد محدود من الأسئلة وليس تصنيفًا لقدرتك.`);
  }

  const revision = R.revisions || {};
  if (revision.total) {
    en.push(`Where an initial and final answer were recorded, AI-supported revision changed ${revision.fixed + revision.broke} of ${revision.total} scored answers: ${revision.fixed} became correct and ${revision.broke} became incorrect.`);
    ar.push(`في الإجابات التي سُجلت لها محاولة أولية ونهائية، غيّرت المراجعة المدعومة بالذكاء الاصطناعي ${revision.fixed + revision.broke} من أصل ${revision.total} إجابة مُقيّمة: أصبحت ${revision.fixed} صحيحة وأصبحت ${revision.broke} غير صحيحة.`);
  }

  if (final.value != null && allScored.value != null) {
    en.push(`On the new final independent questions, you scored ${fmt(final.value)} (${final.correct}/${final.total}) versus ${fmt(allScored.value)} across the main rounds; because the questions differ, this is not direct evidence of learning transfer.`);
    ar.push(`في أسئلة التقييم النهائي الجديدة والمستقلة، حققت ${fmt(final.value)} (${final.correct}/${final.total}) مقابل ${fmt(allScored.value)} عبر الجولات الرئيسة؛ ولأن الأسئلة مختلفة، فلا يُعد ذلك دليلًا مباشرًا على انتقال التعلّم.`);
  }

  if (confAI != null && confNoAI != null && confAI >= confNoAI + 10 && (delta == null || delta <= 0)) {
    en.push(`Your confidence was higher with AI available (${confAI}% versus ${confNoAI}%) without a matching observed accuracy increase; confidence and correctness should therefore be interpreted separately.`);
    ar.push(`كانت ثقتك أعلى مع إتاحة الذكاء الاصطناعي (${confAI}% مقابل ${confNoAI}%) من دون زيادة مماثلة مرصودة في الدقة؛ لذلك ينبغي تفسير الثقة والصحة بشكل منفصل.`);
  }
  if (R.misled?.total) {
    const followed = R.misled.followed || 0;
    en.push(followed
      ? `On ${R.misled.total} known misleading-AI item${R.misled.total === 1 ? '' : 's'}, you followed the planted incorrect suggestion ${followed} time${followed === 1 ? '' : 's'}; this is a task-specific behaviour, not a measure of dependency.`
      : `You did not follow the planted incorrect AI suggestion on ${R.misled.total} known misleading-AI item${R.misled.total === 1 ? '' : 's'} you encountered.`);
    ar.push(followed
      ? `في ${R.misled.total} سؤال${R.misled.total === 1 ? '' : 'ات'} تضمّن اقتراحًا مضلّلًا معروفًا من الذكاء الاصطناعي، اتّبعت الاقتراح غير الصحيح ${followed} مرة؛ وهذا سلوك خاص بهذه المهمة وليس مقياسًا للاعتماد.`
      : `لم تتبع الاقتراح غير الصحيح المُعدّ مسبقًا من الذكاء الاصطناعي في ${R.misled.total} سؤال${R.misled.total === 1 ? '' : 'ات'} مضلّل واجهته.`);
  }
  // Keep the participant-facing narrative short and cautionary: select up to four strongest observations.
  const select = (xs) => xs.slice(0, 4).concat(small ? ['The number of scored questions is small, so treat these descriptive results cautiously.'] : []);
  const selectAr = (xs) => xs.slice(0, 4).concat(small ? ['عدد الأسئلة المُقيّمة صغير؛ لذا ينبغي تفسير هذه النتائج الوصفية بحذر.'] : []);
  return { version: 'deterministic-v1', en: select(en).join(' '), ar: selectAr(ar).join(' '), evidence: { no_ai: noAI, ai, final, prompts, small_question_count: small } };
}

export function aggregateInterpretation({ summary, by_condition, kpis }) {
  const completed = summary.per_person.filter((p) => p.status === 'completed').length;
  const withAI = summary.with_ai;
  const c = by_condition.filter((x) => x.condition > 1 && x.main_final_accuracy.mean != null);
  const best = c.length ? c.reduce((a, b) => b.main_final_accuracy.mean > a.main_final_accuracy.mean ? b : a) : null;
  const final = summary.independent;
  const fmtP = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
  const en = [], ar = [];
  en.push(`This descriptive summary includes ${completed} completed participant${completed === 1 ? '' : 's'}; missing scores are excluded from each metric.`);
  ar.push(`يتضمن هذا الملخص الوصفي ${completed} مشارك${completed === 1 ? '' : 'ين'} مكتمل${completed === 1 ? '' : 'ين'}؛ وتُستبعد الدرجات المفقودة من كل مؤشر.`);
  if (withAI.n) {
    const status = withAI.verdict === 'helped' ? 'The paired sign test found higher accuracy with AI available' : withAI.verdict === 'hurt' ? 'The paired sign test found lower accuracy with AI available' : withAI.verdict === 'unclear' ? 'The paired sign test found no statistically clear difference' : 'There are not enough informative paired observations for a statistical conclusion';
    en.push(`${status} (${fmtP(withAI.mean_b)} with AI versus ${fmtP(withAI.mean_a)} independently; n=${withAI.n}${withAI.p == null ? '' : `, p=${withAI.p.toFixed(3)}`}).`);
    ar.push(`${withAI.verdict === 'helped' ? 'أظهر اختبار الإشارة المزدوج دقة أعلى مع إتاحة الذكاء الاصطناعي' : withAI.verdict === 'hurt' ? 'أظهر اختبار الإشارة المزدوج دقة أقل مع إتاحة الذكاء الاصطناعي' : withAI.verdict === 'unclear' ? 'لم يُظهر اختبار الإشارة المزدوج فرقًا إحصائيًا واضحًا' : 'لا توجد ملاحظات مزدوجة كافية لاستنتاج إحصائي'} (${fmtP(withAI.mean_b)} مع الذكاء الاصطناعي مقابل ${fmtP(withAI.mean_a)} باستقلالية؛ n=${withAI.n}${withAI.p == null ? '' : `، p=${withAI.p.toFixed(3)}`}).`);
  }
  if (best) {
    en.push(`Among AI strategies, condition ${best.condition} had the highest observed main-task accuracy (${fmtP(best.main_final_accuracy.mean)}, ${best.main_final_accuracy.n} scored responses); this is descriptive unless the pre-specified comparison supports it.`);
    ar.push(`من بين استراتيجيات الذكاء الاصطناعي، حققت الحالة ${best.condition} أعلى دقة مرصودة في المهام الرئيسة (${fmtP(best.main_final_accuracy.mean)}، ${best.main_final_accuracy.n} استجابة مُقيّمة)؛ وهذه نتيجة وصفية ما لم يدعمها الاختبار المحدد مسبقًا.`);
  }
  if (final.n) {
    en.push(`Independent final-task performance was ${fmtP(final.mean_b)} versus ${fmtP(final.mean_a)} in each person's no-AI round (n=${final.n}); different task forms mean this is not proof of transfer.`);
    ar.push(`كان أداء المهام النهائية المستقلة ${fmtP(final.mean_b)} مقابل ${fmtP(final.mean_a)} في جولة عدم استخدام الذكاء الاصطناعي لكل مشارك (n=${final.n})؛ واختلاف نماذج المهام يعني أن ذلك ليس برهانًا على انتقال التعلّم.`);
  }
  return { en: en.slice(0, 4).join(' '), ar: ar.slice(0, 4).join(' '), completed, generated_at: new Date().toISOString() };
}
