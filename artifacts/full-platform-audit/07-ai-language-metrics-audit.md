# 07 — AI Language Metrics and Evaluation Pipeline (Phase 6)

> **Re-baseline (restart requested after admin-portal changes), 2026-12-08.** Re-checked against HEAD `44b6141` (final `d5bc6ec`): backend code is unchanged since the first pass (147/147 route files identical, schema, migrations, packages and Server Actions unchanged); the admin changes are UI/performance only. Status after Phase 13: **M-1 fixed** (teacher-web profile PUT now validates proficiency). M-2..M-5 open. Still **not applicable**: no AI scoring exists; nothing was changed.

Branch: `final-backend-audit` · Date: 2026-12-08
Method: repo-wide search of manifests, source, env template and Python files, plus reading every place a learner-level or rating "metric" is produced. Nothing was run.

## 1. Verdict: **NOT APPLICABLE — there is no AI or evaluation subsystem in this codebase**

Phase 6 of the brief describes a pipeline (student activity → backend validation → AI evaluation → normalised scores → student/teacher/admin views). **None of its stages exist.** This is reported as *not implemented*, not as passing, and no AI-related test can be run, because there is nothing to run.

Evidence (all reproducible with `git grep` from the repo root):

| Check | Result |
|---|---|
| AI/ML/speech SDKs in any `package.json` (`openai`, `@anthropic-ai/*`, `@google/generative-ai`, Azure/AWS speech, `assemblyai`, `@deepgram/sdk`, `replicate`, `langchain`, `ai`, `@ai-sdk/*`, TensorFlow/ONNX, speech recognition/`expo-av`/`expo-audio`) | **none** in 4 apps and 11 packages |
| Provider hostnames or keywords in source and `.env.example` (`api.openai`, `anthropic.com`, `generativelanguage`, `speech.microsoft`, `deepgram`, `transcribe`, `speech-to-text`, `whisper`, `sentiment`, `nlp`, `llm`, `gpt-`, `claude-`) | **none** (no AI keys in the 50+ variable `.env.example` either) |
| Python code | Only `tests/security/*.py` (admin security tests). No inference or scoring service. |
| Models for evaluations, attempts, scores, transcripts, assignments, assessments | **none** among the 37 Prisma models (doc 03) |
| Queues / background workers for evaluation | none; the only scheduled jobs are payment and session reconcile crons (doc 01) |
| Recordings | `ClassSession.recordingUrl/recordingStatus` — LiveKit egress to object storage, then served back. **No transcription, captioning or analysis step** (`recording.ts` only drives egress state). |

Consequently the following brief items have no subject to audit: evaluation-to-student mapping, duplicate evaluations, malformed AI responses, timeouts/retries/quotas/token cost, evaluation status sync, AI-provider failure, cross-portal score consistency, and AI data retention. **Preserve-the-scoring-algorithm rule: nothing to preserve, nothing changed.**

## 2. The only "language metrics" that exist — reviewed for consistency

Because the brief asks that "the same evaluation is not calculated differently in different portals", I checked the non-AI learner/quality metrics that do exist.

### 2.1 `StudentProfile.proficiencyLevel` — self-declared, never computed
- Set by the student at onboarding and edited in Profile via the `LevelLadder` picker (`packages/student-portal`); read by dashboard, admin student list and mobile. Default `"A1"` (schema) with a `"Beginner"` fallback label in the admin list. No code derives or updates it from activity.
- Scale depends on language (CEFR A1–C2, JLPT N5–N1, HSK 1–6, TOPIK 1–6) via `@repo/languages`.

| ID | Sev | Finding |
|---|---|---|
| M-1 | MEDIUM | **Validation drift.** student-web validates `proficiencyLevel` against the known list (`student-web/src/lib/validation.ts:268-322`). The **teacher-web copy** of `PATCH /api/students/profile` does `proficiencyLevel.toUpperCase()` with **no type check and no allow-list** (`teacher-web/.../students/profile/route.ts:81-88`): a non-string body causes a 500, and any string (any length) is stored. The value is then shown to teachers/admins (rendered as text by React, so not an XSS issue, but it is unbounded free text in a controlled field). Same root cause as F-4.1; add to the Phase 13 port list. |
| M-2 | LOW | Admin displays `proficiencyLevel.toLowerCase()` capitalised via CSS on the detail page and `"Beginner"` fallback on the list, while stored values are CEFR/JLPT codes: the same field reads differently on two admin screens. (The admin UI is under active edit by another agent: see §4. Reported only.) |
| M-3 | LOW | `proficiencyLevel` has no relation to the chosen `languageToLearn`: a level code from one scale can be saved against a language using another (student-web validates against a flattened union of all levels, not the selected language). |

### 2.2 Teacher rating — same metric, three implementations
`Review.rating` is averaged in three places with different methods and rounding:

| Surface | Method | Rounding |
|---|---|---|
| student-web `/api/students/discover` | loads every review row per teacher, JS `reduce` | 1 decimal |
| teacher-web `/api/students/discover` | DB `groupBy` `_avg`/`_count` served by the `(teacherId, rating)` index | 1 decimal |
| mobile `/api/v1/teachers` | loads every review row, JS `reduce` | **2 decimals** (`toFixed(2)`) |

| ID | Sev | Finding |
|---|---|---|
| M-4 | LOW | Same teacher can show `4.7` on web and `4.67` on mobile; and teacher-web uses the cheaper DB aggregate while student-web/v1 pull all review rows (unbounded as reviews grow). One shared helper (DB aggregate, one rounding rule) would fix both. |
| M-5 | MEDIUM (product) | **No code path creates a `Review`** (doc 02 §1, re-verified: no `review.create/upsert` in apps or packages). All ratings, the admin "average rating", "top teachers" and the discovery rating filter therefore operate on an always-empty table (0 / no reviews). Either the review flow is missing or the UI promises something that can't happen. Needs a product decision. |

## 3. If AI features are added later — acceptance checklist
So this phase isn't silently dropped, this is what the brief requires and where it would plug in to what already exists:
1. A `*Evaluation` model keyed by `(studentId, sourceActivityId)` with a unique constraint to prevent duplicates, FK to `StudentProfile` (restrict), `status` enum, provider/model/version, normalised score JSON validated by Zod, and raw-response retention policy.
2. Evaluation runs **off the request path** (the repo has no queue; a table-backed job with the `WebhookEvent`-style `processedAt` pattern, plus the GitHub-Actions-or-cron runner, is the closest existing idiom).
3. Timeouts, bounded retries with idempotency key, per-user and global quotas, token/cost metering (the `LiveKitUsageDaily` + budget guard in `@repo/livekit/cost.ts` is the pattern to copy).
4. One scoring module in a shared package consumed by student, teacher and admin so a score can't diverge (the rating drift in M-4 shows the failure mode).
5. Authorisation: student sees own; teacher sees only students with a `Booking` (same rule as chat); admin sees aggregates.
6. Privacy: recordings and transcripts are personal data. Student date of birth is collected, but I found no age gate or minor-handling rule for students (teachers are required to be 18+), so whether minors can register is undefined. Define that, plus retention and consent, before sending audio to a third party.

## 4. Coordination note
Another agent is concurrently editing `apps/admin-panel` UI (observability/responsiveness) and committing to this same branch. This phase made **no code changes**; M-2 is reported only and deliberately left for that agent or a later pass. Findings about `apps/admin-panel` in docs 02–04 (unbounded `classes`/`payouts` lists, `analytics` pulls, unvalidated Server Actions) were re-checked against the new commits: those files were restyled but still have no `take`/pagination, so the findings stand.
