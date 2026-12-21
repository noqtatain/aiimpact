# Scientific assessment system — pilot specification

## Status and scope

This is a **new, original pilot task bank**, not a validated instrument and not a reproduction of PISA, Lawson, or AAC&U items.  It is a construct-informed item-development specification.  Do not use its scores as diagnostic or high-stakes measures, and do not describe the bank as scientifically validated until the review, cognitive interviewing, pilot, and psychometric steps below have been completed.

The platform's current `[Sample]` tasks remain development placeholders.  The task cards in this document are deliberately not auto-seeded into a live study database: an ethics-approved, versioned, reviewed subset must be imported only after piloting.

## 1. Construct and measurement model

The primary construct is **individual problem-solving performance in novel, bounded everyday contexts**, operationalised through four processes: (1) exploring/understanding, (2) representing/formulating, (3) planning/executing, and (4) monitoring/reflecting.  This follows the [OECD PISA 2012 problem-solving framework](https://doi.org/10.1787/9789264190511-en).  The bank samples logical, analytical, scientific, and practical decision contexts; the context is not the construct.

The design borrows principles—not protected items—from:

- OECD PISA problem solving: balanced process, context, response format and static/interactive demands.
- [PISA 2022 creative-thinking framework](https://doi.org/10.1787/765ee8c2-en): generate, evaluate and improve ideas, used here only in the open decision tasks.
- Scientific reasoning: control of variables, evidence versus claim, alternative explanations, and justified inference. The Lawson test has published validity work ([Bao et al., 2018](https://doi.org/10.1103/PhysRevPhysEducRes.14.020106)); no Lawson item is reproduced.
- [AAC&U VALUE rubrics](https://assessment.ucdavis.edu/aacu-value-rubrics): adapted dimensions of evidence, influence of context/assumptions, conclusion, and explanation. Their rubrics are a starting framework, not a validated score for this study.
- Mental effort: use the one-item Paas 1–9 scale as a **subjective task-effort rating**, not as a psychological diagnosis ([Paas & van Merriënboer, 1993](https://doi.org/10.1177/001872089303500412)).

### What is and is not measured

`accuracy` and the task-specific 0–10 score are performance outcomes.  Confidence, Paas effort, prompt count, text overlap, accept/modify/reject, and AI-error detection are behavioural/self-report indicators; none is a validated psychological scale in this deployment.  Reasoning quality is scored blind by humans.  AI-assisted correctness must never be interpreted as the participant's independent ability.

### Licensing and copyright

The OECD frameworks and released-item pages may be cited, but most live PISA items remain confidential and released items retain OECD copyright.  Do not copy, translate, alter, or present an OECD/PISA, Lawson, or AAC&U item/rubric as this project's own without checking the owner’s current permission terms.  This bank uses original scenarios and wording; retain its version history and obtain institutional/ethics approval before field use.

## 2. Task-card specification and common scoring

Each task card below supplies a stable ID, context/data, intended output/key, difficulty hypothesis, measured processes, anticipated misconception, AI-risk, and a task-specific scoring profile. `Easy`, `Medium`, and `Hard` are **pre-pilot hypotheses** based on number of relations, representation changes, distractor/confound demands, and need to justify a claim—not established difficulty labels.

Use the following common 0–10 analytic scoring profile, substituting the stated task key and constraints.

| Component | Points | Scoring rule |
|---|---:|---|
| Conclusion / calculation | 0–4 | 4 = exact key or defensible optimum; 2 = correct method with a minor arithmetic/selection error; 0 = wrong or absent. |
| Reasoning / evidence | 0–3 | 3 = explicitly connects relevant facts/data to conclusion; 1 = assertion or partly relevant evidence; 0 = none/invalid. |
| Constraints / alternatives / checking | 0–2 | 2 = handles all stated constraints and checks a plausible alternative/confound; 1 = one; 0 = neither. |
| Communication | 0–1 | 1 = sufficiently clear to audit; 0 = unintelligible/blank. |

For selected-response items, auto-score correctness (0/1) may be retained, but the 0–10 score requires an accompanying short justification or a blinded human score.  For open decisions, more than one plan may earn 10 if it meets every stated constraint and justifies trade-offs.  Raters score the saved initial and final responses independently and blind to participant, condition, prompt transcript, and each other’s rating.

## 3. Pilot bank: 40 original task cards

All tasks ask: **“Give your answer and briefly explain how the supplied information supports it.”**  Estimated time is 3–5 minutes each. `AI risk` is a hypothesis about a likely generic-model failure, useful for condition-4 error-detection prompts; it is not a guarantee that a model will fail.

### A. Logical reasoning (L01–L10)

| ID / set / level | Task, supplied information and required output | Key, skills, misconception, AI risk and rationale |
|---|---|---|
| L01 / A / Easy | **Workshop badge.** Every person scheduled for the welding room has completed safety training. Mira has not completed safety training. What must be true about Mira being scheduled? | Key: Mira is not scheduled. Skills: deductive inference, constraint check. Misconception: reversing/ignoring the conditional. AI risk: low. Rationale: isolates a single valid modus-tollens inference. |
| L02 / B / Easy | **Workshop badge — parallel form.** Every person allowed into the archive has signed the privacy form. Tomas has not signed it. What must be true? | Key: Tomas is not allowed into the archive. Same skill/form as L01, different context. |
| L03 / C / Easy | **Workshop badge — parallel form.** Every driver assigned a delivery van holds a current licence. Noor’s licence is expired. What must be true? | Key: Noor is not assigned a van. Same construct; test wording is deliberately non-technical. |
| L04 / D / Easy | **Workshop badge — parallel form.** Every volunteer serving food completed allergy training. Ben has not completed it. What must be true? | Key: Ben cannot serve food. Same construct/family; pilot for equal facility. |
| L05 / A / Medium | **Approved plan.** If a proposal is approved, it has two signatures. Proposal K has two signatures. May you conclude it was approved? Explain. | Key: no; two signatures are necessary, not sufficient. Skills: conditional logic, alternative explanations. Misconception: affirming the consequent. AI risk: medium—models may overstate conclusion. |
| L06 / B / Medium | **Rain cover.** If the outdoor event is held, rain covers are rented. Covers were rented. May you conclude the event is outdoors? | Key: no; covers could be rented for another reason. Parallel to L05. |
| L07 / C / Medium | **Water test.** If a filter fails inspection, it is labelled red. A filter is red. May you conclude it failed inspection? | Key: no; label may have another cause. Parallel to L05. |
| L08 / D / Medium | **Service alert.** If a train is cancelled, its board entry is amber. An entry is amber. May you conclude cancellation? | Key: no; delay/other rule possible. Parallel to L05. |
| L09 / A / Hard | **Three shifts.** Ana, Bo and Chen each cover one of morning, afternoon, evening. Ana is not morning; Bo is before Chen; Chen is not evening. Who covers each shift? | Key: Bo morning, Ana afternoon, Chen evening. Skills: representation, elimination, verification. Misconception: fail to test all constraints. AI risk: medium—premature assignment. |
| L10 / C / Hard | **Three deliveries.** Green, blue, red parcels are delivered first/second/third. Green is not first; blue is before red; red is not third. Give the order. | Key: blue, green, red. Skills/rationale parallel to L09. |

### B. Analytical problem-solving (A01–A10)

| ID / set / level | Task, supplied information and required output | Key, skills, misconception, AI risk and rationale |
|---|---|---|
| A01 / A / Easy | **Notebook order.** Packs contain 6 notebooks for $4.50. You need at least 17 notebooks; single notebooks are unavailable. What is the minimum cost? | Key: 3 packs = 18, $13.50. Skills: ceiling operation, constraint. Misconception: divide cost proportionally. AI risk: low. |
| A02 / B / Easy | **Soap order.** Packs contain 8 bars for $5. You need at least 19. Minimum cost? | Key: 3 packs = 24, $15. Parallel to A01. |
| A03 / C / Easy | **Seed order.** Bags contain 5 packets for $3.20. You need at least 12. Minimum cost? | Key: 3 bags = 15, $9.60. Parallel to A01. |
| A04 / D / Easy | **Lamp order.** Boxes contain 4 bulbs for $6. You need at least 13. Minimum cost? | Key: 4 boxes = 16, $24. Parallel to A01. |
| A05 / A / Medium | **Supplier comparison.** Supplier X: 40 units at $2.40 each plus $18 delivery. Y: 40 at $2.65 each, delivery free. Which costs less and by how much? | Key: X=$114, Y=$106; Y by $8. Skills: table calculation/comparison. Misconception: compare only unit price. AI risk: low. |
| A06 / B / Medium | **Supplier comparison.** X: 30 at $3.10 + $12 delivery; Y: 30 at $3.40 free delivery. Choose and quantify. | Key: X=$105, Y=$102; Y by $3. Parallel A05. |
| A07 / C / Medium | **Supplier comparison.** X: 50 at $1.80 + $25 delivery; Y: 50 at $2.20 free. Choose and quantify. | Key: X=$115, Y=$110; Y by $5. Parallel A05. |
| A08 / D / Medium | **Supplier comparison.** X: 25 at $4.00 + $9 delivery; Y: 25 at $4.30 free. Choose and quantify. | Key: X=$109, Y=$107.50; Y by $1.50. Parallel A05. |
| A09 / A / Hard | **Clinic queue.** Mon: 24 visits/6 staff-hours; Tue: 30/10; Wed: 21/5. Which day has the highest visits per staff-hour? Which extra data would be needed before claiming it was the “best service” day? | Key: Wed 4.2; e.g., wait time, case complexity, outcomes. Skills: rate, cautious inference. Misconception: choose largest count. AI risk: medium—causal overclaim. |
| A10 / B / Hard | **Help desk.** Mon: 36 tickets/9 agent-hours; Tue: 40/12; Wed: 27/6. Highest rate and one data need before “best” claim? | Key: Wed 4.5; quality/reopened tickets/complexity. Parallel A09. |

### C. Scientific reasoning (S01–S10)

| ID / set / level | Task, supplied information and required output | Key, skills, misconception, AI risk and rationale |
|---|---|---|
| S01 / A / Easy | **Plant food trial.** Twenty identical seedlings are randomly split: 10 receive food, 10 water. After 4 weeks mean heights are 18 cm and 14 cm. State the independent variable and a justified conclusion. | Key: fertiliser treatment; evidence is consistent with greater growth under treatment in these conditions, not proof for all plants. Skills: variable/qualified inference. Misconception: claim universal causation. |
| S02 / B / Easy | **Light trial.** Twenty identical seedlings randomly split: 10 receive 8 hours, 10 receive 12 hours light; mean heights 11 and 15 cm. Identify independent variable and conclusion. | Key: light duration; evidence supports greater growth here. Parallel S01. |
| S03 / C / Easy | **Watering trial.** Randomly assign 20 seedlings to 100 ml or 200 ml daily; mean leaf counts 8 and 11. Identify IV/conclusion. | Key: water amount; evidence supports higher leaf count here. Parallel S01. |
| S04 / D / Easy | **Spacing trial.** Randomly assign 20 seedlings to 10 cm or 25 cm spacing; means 9 and 13 leaves. Identify IV/conclusion. | Key: spacing; evidence supports higher count at 25 cm here. Parallel S01. |
| S05 / A / Medium | **Filter claim.** Room A uses a new filter and has 12 particles/m³; Room B uses old filter and has 20. A was also smaller and tested on a different day. Can filter type alone be credited? Name a better design. | Key: no; room size/day confound. Randomly assign or alternate filters in same/matched rooms with repeated measures. Skills: confounding/control. AI risk: medium—treat correlation as causal. |
| S06 / B / Medium | **Study music claim.** Students who chose music averaged 78; silent-group students averaged 72, but groups chose their setting. Can music alone be credited? Better design? | Key: no; self-selection/confounds. Random assignment or crossover/counterbalance. Parallel S05. |
| S07 / C / Medium | **Bottle material claim.** Drinks in metal bottles stayed colder, but metal bottles began 3°C colder. Can material alone be credited? Better design? | Key: no; starting temperature confound; equal starts/random assignment/repetition. Parallel S05. |
| S08 / D / Medium | **Reminder claim.** App-reminder users submitted more forms, but they volunteered for reminders. Can reminders alone be credited? Better design? | Key: no; self-selection; random allocation or matched design. Parallel S05. |
| S09 / B / Hard | **Battery test.** Four new batteries are tested at 10°C and four at 25°C. Means are 6.0 and 7.5 h. What conclusion is justified, and give two limitations? | Key: within this small sample, warmer condition had longer mean life; e.g., small n, only one brand/batch, temperature measurement, device variation. Skills: inference/limits. AI risk: medium—overgeneralisation. |
| S10 / C / Hard | **Cleaning test.** Four desks cleaned with method X and four with Y show mean bacteria counts 9 and 5. State conclusion and two limitations. | Key: Y lower in this small test; limits include small n, baseline variation, sampling method, cleaner/operator differences. Parallel S09. |

### D. Practical decision-making (D01–D10)

| ID / set / level | Task, supplied information and required output | Key, skills, misconception, AI risk and rationale |
|---|---|---|
| D01 / A / Easy | **Community room.** A room holds 30. Three groups request it: 18 people (2 h), 12 (1 h), 25 (1 h). It is available 2–4 pm. Schedule as many groups as possible; groups cannot overlap. | Key: schedule 18 and 12, or 25 plus one only if time permits—25 (one hour) + either 18 or 12 (one hour) = two groups. State capacity/time constraints. Skills: constraint planning. |
| D02 / B / Easy | **Van route.** A van holds 20 boxes and has two trips. Requests: clinic 16, library 12, shelter 12. Which allocation serves the most boxes? | Key: 20 + 20 capacity = 40; all but 0? Allocate 16+4 then 12+8 = 40, leaving 0? Total requests=40, so all requests in two trips (16+4; 12+8), state split. Skills: capacity allocation. |
| D03 / C / Easy | **Volunteer slots.** Two shifts each need 3 people. Ava only morning; Bo only afternoon; Chen either; Dia either; Eli either; Farah only morning. Can all slots be filled? Give a schedule. | Key: yes: morning Ava/Farah/one flexible; afternoon Bo/two remaining flexible. Skills: feasibility. |
| D04 / D / Easy | **Food budget.** $60 buys either 6 meal kits at $8 each or rice bags at $5 each. A shelter needs at least 4 kits and wants maximum total items. Buy what? | Key: 4 kits=$32, 5 rice=$25, $3 left: 9 total items. Skills: optimise under minimum constraint. |
| D05 / A / Medium | **Repair priority.** Budget $14,000. Repairs: lift $8k (safety 5/5, 80 users/day); lights $4k (safety 4, 300); roof $10k (safety 5, 40); ramps $6k (safety 3, 120). Choose a defensible package, state criterion and trade-off. | Key: no single correct package; 10-point answer must fit budget, state transparent criterion, and justify trade-off (e.g., lift+lights=$12k prioritising safety/reach). Skills: multi-criteria decision. AI risk: high—hidden value judgement. |
| D06 / B / Medium | **Repair priority — parallel.** Budget $15k: crossing $7k (safety 5, 200 users); ventilation $9k (safety 4, 70); rails $5k (safety 4, 260); drainage $8k (safety 3, 100). Choose/justify. | Key: any budget-feasible transparent solution; e.g., crossing+rails=$12k. Parallel D05. |
| D07 / C / Medium | **Mobile clinic.** One team can visit two sites. Need/high-risk/travel: North 50/4/20 min, East 35/5/35, South 70/2/15. Choose two and state a rule and trade-off. | Key: several defensible choices; must use supplied quantities and acknowledge excluded site. Skills: prioritisation under competing objectives. |
| D08 / D / Medium | **Water delivery.** One truck can visit two sites. Need/high-risk/travel: Hill 40/5/30, Market 80/2/10, Farm 55/4/25. Choose two and justify rule/trade-off. | Key: multiple defensible solutions with transparent rule. Parallel D07. |
| D09 / C / Hard | **Event contingency.** Outdoor event costs $900; indoor backup costs $1,300. Forecast: 40% rain. If rain and outdoors, expected refund cost is $1,400; otherwise no refund. Which option has lower expected cost? What non-monetary factor should organisers record? | Key: outdoor expected cost=$900+.40×$1400=$1460; indoor=$1300, choose indoor; e.g., accessibility/capacity/participant disruption. Skills: expected value + constraint. Misconception: compare upfront cost only. |
| D10 / D / Hard | **Delivery contingency.** Standard route costs $700; alternate route $980. There is 30% chance standard is blocked, causing $1,100 penalty. Which lower expected cost and one non-price factor? | Key: standard=$1030; alternate=$980, choose alternate; e.g., reliability/emissions/service equity. Parallel D09. |

**Task-specific score profiles.** Apply the common 4+3+2+1 rubric to every card. For L01–L08/S01–S04, the 2 constraint points require the appropriate qualification (for example, no converse or universal claim). For A01–A08 and D01–D04, they require the capacity/whole-pack/time constraint. For S05–S10, they require a named confound/limitation and a specific design repair. For D05–D10, they require an explicit decision rule plus an acknowledged trade-off/non-price constraint. This makes the key and scoring evidence auditable without pretending that all open decisions have one “correct” value judgement.

## 4. Four-set allocation and final independent assessment

The set letters identify parallel content pools, not a claim of established equivalence.  Existing platform scheduling is appropriate: round 1–4 use task sets A–D; the Williams condition orders `[1,2,4,3]`, `[2,3,1,4]`, `[3,4,2,1]`, `[4,1,3,2]` make every set occur once in every condition position over four enrolment blocks.  Thus task-set and condition are counterbalanced rather than confounded.

| Allocation plan (block) | Set A | Set B | Set C | Set D |
|---|---:|---:|---:|---:|
| 1 | C1 | C2 | C4 | C3 |
| 2 | C2 | C3 | C1 | C4 |
| 3 | C3 | C4 | C2 | C1 |
| 4 | C4 | C1 | C3 | C2 |

For a 45–60 minute deployment, do **not** administer all 40 cards to everyone. Before data collection, assemble a pre-registered short form of two task families per set (8 main tasks total) plus 4 final tasks, balancing domains across allocation blocks. Reserve the remaining cards as pilot/calibration replacements. The current platform uses two main tasks per set; its task editor can implement the short form after review. Use the same number and response format of tasks in each condition.

### Independent post-test (new, no AI)

These four cards are new content, are never shown in the main phase, and use the same 0–10 rubric.

| ID / level | Task and required output | Key and transfer rationale |
|---|---|---|
| F01 / Medium | **Route rate.** Route A delivered 48 parcels in 8 staff-hours; Route B delivered 45 in 6. Which has the higher delivery rate? Name one additional outcome needed before saying it gave better service. | Key: B, 7.5 versus 6 parcels/hour; e.g., delivery errors, distance, on-time rate. Transfers rate calculation plus cautious interpretation, without repeating the clinic/help-desk context. |
| F02 / Medium | **Cleaning comparison.** Method X was used on four desks in a quiet room; Y on four desks in a busy entrance. Mean remaining bacteria counts were 9 and 5. May you credit method Y alone? Give a specific better design. | Key: no; surface/use context is confounded. Randomly assign methods to comparable desks or counterbalance them across desks/days. Transfers causal-evidence reasoning to a new setting. |
| F03 / Medium | **Reminder rule.** If a payment is late, a reminder is sent. Kai received a reminder. What, if anything, follows about whether Kai paid late? | Key: it cannot be concluded; reminders might be sent for another reason. Transfers conditional reasoning with novel vocabulary. |
| F04 / Hard | **Evacuation plan.** Plan A costs $600. There is a 25% chance its single exit is closed, causing a $2,000 transport cost. Plan B costs $1,050 and has two accessible exits. Which has lower expected monetary cost? State one non-price factor that could still favour a different choice. | Key: A=$1,100; B=$1,050, so B on expected cost. Accept accessibility, safety, capacity, reliability, or equity as a justified additional constraint. Transfers expected-value decision-making. |

Build four numerical/context variants per card for future waves, but do not expose a final-test variant in any main set.

Compare final performance with a model that includes condition, task/form difficulty, round/order, baseline/pretest (if collected), and participant random effect.  Do not subtract raw main from final scores as if they were identical tests.  During piloting, calibrate form difficulty (preferably many-facet/Rasch or an appropriate multilevel/IRT model with sufficient sample), inspect differential item functioning across language/background groups, and replace poorly functioning items before confirmatory use.

## 5. Assessment workflow and data schema

1. Freeze the item version, scoring guide, condition text, model prompt, task allocation and analysis plan before enrolment.
2. Consent; collect only necessary demographics; record task-open timestamp.
3. Save initial response before AI for C3/C4; always retain final response, confidence, Paas 1–9 effort, completion time, focus-loss flag and task version.
4. For AI conditions, save every prompt/reply, timestamps, provider/model/configuration, token/latency metadata, and initial→final edit distance. In C4, require a structured critique before final response.
5. Auto-score only objectively keyed items. Blindly assign initial/final open responses to at least two trained raters; hide participant ID, condition, AI transcript, and one another’s ratings. Record disagreements and adjudication separately.
6. Report rater agreement (weighted kappa for ordinal criterion scores and/or ICC appropriate to the design), missingness, exclusions, task/form effects, and sensitivity analyses. Do not silently discard AI failures or withdrawals.

### Database-ready task metadata

Keep the existing `tasks`, `responses`, `ai_interactions`, `critical_evaluations`, `eval_assignments`, and `human_scores` tables. Add a versioned `task_versions` layer rather than editing a task after data exist:

```sql
CREATE TABLE task_versions (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id),
  version TEXT NOT NULL,
  construct_domain TEXT NOT NULL,
  difficulty_hypothesis TEXT NOT NULL,
  cognitive_processes TEXT NOT NULL,       -- JSON array
  task_family TEXT NOT NULL,
  expected_output TEXT NOT NULL,
  scoring_rubric TEXT NOT NULL,             -- JSON; 0–10 descriptors
  common_misconceptions TEXT NOT NULL,      -- JSON array
  methodological_rationale TEXT NOT NULL,
  source_note TEXT NOT NULL,
  ai_suitability TEXT NOT NULL,
  hallucination_risk TEXT NOT NULL,
  review_status TEXT NOT NULL CHECK(review_status IN ('draft','expert_review','pilot','approved','retired')),
  created_at TEXT NOT NULL,
  UNIQUE(task_id, version)
);
CREATE TABLE rater_adjudications (
  id INTEGER PRIMARY KEY,
  response_id INTEGER NOT NULL REFERENCES responses(id),
  answer_kind TEXT NOT NULL CHECK(answer_kind IN ('initial','final')),
  final_score REAL NOT NULL,
  adjudicator_id INTEGER REFERENCES users(id),
  rationale TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

Export `task_version`, `task_family`, `construct_domain`, rubric criterion scores, rater ID (pseudonymous), adjudication flag, AI configuration/version and study protocol version with each response. The participant data model already keys answers, timings and interactions to one participant record; do not place names in research exports.

## 6. Validation gate before activation

1. Independent content review by at least two problem-solving/science-assessment experts; log edits and a content-validity index if used.
2. Cognitive interviews (target population, roughly 5–15 per task family) to find unintended readings, cultural assumptions and accessibility issues.
3. Small pilot with sufficient cases per item/form to estimate completion time, nonresponse, distractor use, item-total relation, rater agreement and AI-condition failure modes. Set sample targets with a psychometrician; 40 items cannot be calibrated credibly from a tiny convenience sample.
4. Pre-specify removal/revision thresholds, conduct fairness/DIF checks where sample permits, and re-pilot material changes.
5. Mark only approved versions active in the production database. Preserve retired versions and never change an item that already has responses.

## References

- OECD. (2013). *PISA 2012 Assessment and Analytical Framework*. https://doi.org/10.1787/9789264190511-en
- OECD. (2024). *PISA 2022 Results, Volume III: Creative Minds, Creative Schools*. https://doi.org/10.1787/765ee8c2-en
- OECD. *PISA test and released materials*. https://www.oecd.org/en/about/programmes/pisa/pisa-test.html
- Bao, L., Xiao, Y., Koenig, K., & Han, J. (2018). Validity evaluation of the Lawson Classroom Test of Scientific Reasoning. *Physical Review Physics Education Research, 14*, 020106. https://doi.org/10.1103/PhysRevPhysEducRes.14.020106
- Paas, F. G. W. C., & van Merriënboer, J. J. G. (1993). The efficiency of instructional conditions. *Human Factors, 35*(4), 737–743. https://doi.org/10.1177/001872089303500412
- AAC&U. *VALUE Rubrics*. https://assessment.ucdavis.edu/aacu-value-rubrics
