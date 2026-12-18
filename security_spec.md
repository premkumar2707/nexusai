# ExamNexus AI — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Identity & Privilege Boundary**: A self-registering user creating `/users/{uid}` MUST only be assigned `role == 'student'` unless they are the verified bootstrapped administrator (`punithmahi2006@gmail.com` with `email_verified == true`). Non-admin users can NEVER elevate or mutate their `role` field.
2. **PII Isolation**: `/users/{userId}` stores private `email` addresses and is readable strictly by the owning user (`request.auth.uid == userId`) or an Admin (`isAdmin()`). Non-PII roster metadata lives separately in `/userDirectory/{userId}`.
3. **Master Gate on Questions**: A question document in `/exams/{examId}/questions/{questionId}` MUST match its parent `examId` and can only be read by students when the parent exam document exists and has `status == 'published'`. Only the owning faculty author or an Admin may create, modify, or delete questions.
4. **Relational Attempt Integrity**: A student cannot create an `/attempts/{attemptId}` document unless the referenced `/exams/{examId}` exists and is `'published'`, `studentId == request.auth.uid`, and initial `status == 'in_progress'`.
5. **Terminal State Locking**: Once an attempt reaches terminal status `'graded'`, the owning student can NEVER modify scores, answers, or status again. Only Faculty/Admin grading actions may adjust scores.
6. **Immutable Audit & Proctoring Logs**: `/proctorLogs/{logId}` and `/auditLogs/{logId}` are append-only (`allow update: if false`). Every proctor log must verify the referenced `/attempts/{attemptId}` exists and belongs to `request.auth.uid`.
7. **Temporal Integrity**: All `createdAt` and `updatedAt` fields MUST equal `request.time` (server timestamp), preventing backdated or spoofed timestamps.
8. **Path ID & Payload Exhaustion Guard**: All document IDs on single-document operations must match `^[a-zA-Z0-9_\-]+$` with length `<= 128`, and every string and list enforces explicit `.size()` ceilings.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Malicious Payload / Scenario | Expected Outcome |
|---|---|---|---|---|
| 1 | Self-Role Escalation on Create | `/users/stu_1` | `{ uid: "stu_1", role: "admin", ... }` signed in as non-admin | `PERMISSION_DENIED` |
| 2 | Self-Role Escalation on Update | `/users/stu_1` | Update `role` from `"student"` to `"faculty"` | `PERMISSION_DENIED` |
| 3 | Unverified Admin Email Spoof | `/users/other` | `email: "punithmahi2006@gmail.com"`, `email_verified: false` | `PERMISSION_DENIED` |
| 4 | Cross-User PII Scraping | `/users/stu_2` | `get` request by `stu_1` | `PERMISSION_DENIED` |
| 5 | Shadow / Ghost Field Injection | `/exams/exam_1` | Valid exam fields + `isCertified: true` | `PERMISSION_DENIED` |
| 6 | Student Reading Draft Exam | `/exams/draft_1` | `get` by student on exam with `status: "draft"` | `PERMISSION_DENIED` |
| 7 | Student Creating Exam | `/exams/exam_hack` | `create` by role `student` | `PERMISSION_DENIED` |
| 8 | Orphan Question Creation | `/exams/ghost_id/questions/q1` | Question referencing non-existent parent exam | `PERMISSION_DENIED` |
| 9 | Student Tampering Graded Attempt | `/attempts/att_1` | Student updates `score: 100` on `status: "graded"` attempt | `PERMISSION_DENIED` |
| 10 | Identity Spoofing on Attempt | `/attempts/att_2` | `studentId: "victim_uid"` while authenticated as `attacker_uid` | `PERMISSION_DENIED` |
| 11 | Tampering Immutable Proctor Log | `/proctorLogs/log_1` | Student updates `eventType` or deletes own proctor log | `PERMISSION_DENIED` |
| 12 | Document ID Poisoning / Backdating | `/studyPlans/../../evil` or `createdAt != request.time` | Oversized / invalid ID characters or client-forged timestamp | `PERMISSION_DENIED` |
