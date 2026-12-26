# HITL-IPS technical evaluation report

Execution: 2026-12-25T14:26:29Z  
Application version: 0.1.0  
Execution mode: SYNTHETIC TECHNICAL TEST — NOT HUMAN-PARTICIPANT DATA  
Command: npm test  
Result: 13 test suites passed; 0 failed.

The HITL-IPS suite is [test/hitl-ips-technical.test.js](../test/hitl-ips-technical.test.js). It performs HTTP requests against the Express application, verifies SQLite records, and checks the JSON export. It does not infer or report human performance.

Correction: the statuses below indicate that the assertions in the current test suite passed; they do not establish that every specified scenario passed in full. The suite runs against an in-memory sample bank rather than the default deployed design. T01 and T02 exercise C3 only; T07 does not verify a changed answer; T08 uses a direct database fixture and does not verify a matched assessment version; T09 does not complete all policies or validate every exported record. T10 checks one repeated response. The results are not persisted after the test process exits. Treat these scenarios as partially verified until the missing assertions and production workflow are tested.

Update 2026-12-26: the suite was rerun after the changes, with 14 tests passing. A separate backend test verifies early AI access for C1–C4 and initial-answer requirements for C1/C3/C4. The legacy technical scenarios still use the previous policy and do not constitute a full execution of T01–T10 against the new default policy. The table must therefore be read as historical assertion results, not as a current pass verdict for the requested technical evaluation.

| ID | Expected behaviour | Observed behaviour | Status | Supporting evidence |
|---|---|---|---|---|
| T01 | C3/C4 deny AI before initial submission | C3 request returned HTTP 403 and a rejected workflow event | Pass | HTTP gate + workflow_events query |
| T02 | Initial response is retained and AI unlocks after submission | Initial answer remained on the response; AI request succeeded | Pass | responses + ai_interactions |
| T03 | C1 denies, C2 permits AI from start | C1 returned 403; C2 returned 200; outcomes logged | Pass | HTTP responses + event rows |
| T04 | C4 blocks final without current evaluation | HTTP 409 named the required evaluation, decision, and justification | Pass | Final-gate response |
| T05 | Valid C4 evaluation permits final answer | Final submission succeeded and stored modify decision | Pass | critical_evaluations + responses |
| T06 | New AI reply invalidates completed evaluation | Prior evaluation archived as invalidated; final gate remained closed | Pass | critical_evaluation_versions |
| T07 | C3 preserves initial and final separately | Both columns were populated after AI assistance | Pass | responses |
| T08 | AI unavailable during independent assessment | Request returned 403; saved response has phase final | Pass | HTTP gate + responses.phase |
| T09 | Four policies export traceable evidence | JSON contained C1–C4 responses, interactions, and workflow events | Pass | /api/admin/export?format=json |
| T10 | Scripted AI is repeatable and identified as synthetic | Repeated mock output matched exactly; classification label persisted | Pass | ai_interactions + participants.classification |

Defects identified on review: the default bank does not use the required four policies, and the scenario coverage above is incomplete. The staff login also previously accepted a username without a password; password verification has now been added. Full protocol retesting remains necessary.

The current test suite forces an in-memory database; its run metadata is not available in the running application's dashboard.
