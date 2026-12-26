# HITL-IPS gap analysis

Assessment date: 2026-12-25. This is a preliminary Design Science Research implementation review, not a report of human-participant outcomes.

Update 2026-12-26: the default policy for newly started sessions is now HITL-IPS with four conditions, independent attempts in C1/C3/C4, and required justifications, confidence and effort. Previously started sessions retain their historical design. Question content and scoring are locked after a response exists, and new responses record a content hash. The bank's matched assessment metadata is used to include its final tasks, but matching is not yet validated for every configurable bank; test scenarios remain incompletely verified. This is not certification of full compliance.

| HITL-IPS requirement | State before this change | Resolution |
|---|---|---|
| Server-authoritative C1–C4 workflow | Implemented in the response state machine | Retained; the new test suite exercises every policy through HTTP. |
| Initial answer, justification, confidence, effort and timing | Partly implemented: effort was only captured with the final answer | Initial mental effort is now required and stored separately as mental_effort_initial. |
| AI access gates and traceability | Implemented access gate and transcript; rejected requests were not a dedicated evidence dataset | Accepted and rejected workflow actions now produce immutable workflow_events. |
| C4 critical evaluation of the current AI response | Partly implemented: AI was closed after evaluation, so response-version invalidation could not occur | C4 permits clarification until final submission; a new reply archives the completed evaluation as invalidated, clears the active evaluation, and reopens the gate. |
| Preserve revisions | Initial and final answers were already separate | Retained and covered by T07; evaluation versions are now separately preserved. |
| Unaided matched assessment | Implemented as final/no-AI tasks, with server-side AI denial | Retained and verified by T08. |
| Synthetic technical testing | Demo/mock rows were separated by simulated, but no explicit testing classification or report tables | Added the explicit label SYNTHETIC TECHNICAL TEST — NOT HUMAN-PARTICIPANT DATA, test-run/result tables, export fields, and dashboard page. Human analytics continue to exclude simulated records by default. |
| Evidence export | Participants, answers, AI interactions and active critical evaluations exported | Added policy version, classification, workflow events, evaluation-history, and technical-test datasets. |
| Safe migration | Existing changes were additive, but no pre-HITL snapshot | Existing databases receive a WAL-checkpointed pre-migration backup before the migration is marked applied. |

The existing application already provided session resume, role controls, question-bank/version fields, between- or within-group allocation, blinded scoring, CSV/JSON/XLSX export, and no fabricated analytics. These were preserved.

Open research controls remain intentionally configurable: ethics-approved consent text, task validation/freeze status, allocation design, AI model, and activation of real data collection. No participant findings are claimed by this application.
