# EXAMNEXUS AI — System Audit, Architecture & Operations Guide

## 1. Existing Repository Audit Summary
Before upgrading EXAMNEXUS AI, every live layer of the workspace was audited:
- **Live Runtime Database & Auth**: Firebase Authentication (Google Sign-In) + Cloud Firestore (`aerial-utility-470510-t0`) governed by deployed Eight-Pillars security rules (`firestore.rules`, 0 ESLint violations).
- **Companion Relational Schemas**:
  - `prisma/schema.prisma` + `prisma/seed.mjs` (MySQL 8 relational schema & demo seeder)
  - `supabase/migrations/001_examnexus_schema.sql` (PostgreSQL / Supabase migration with RLS policies)
- **Backend Server (`server.ts`)**: Express + Socket.IO + Vite middleware with cryptographic RS256 Firebase token verification, sliding-window rate limiting, security headers, server-authoritative evaluation (`/api/v1/attempts/evaluate`), PDF/TXT/MD text extraction (`/api/v1/materials/extract`), and server-side Gemini AI synthesis/grading/explanations/study assistant.
- **Specialized Python Microservice (`ai-service/app/main.py`)**: FastAPI worker for PDF extraction, chunking, evidence-gated knowledge-gap diagnostics, and optional local Ollama integration.
- **Frontend (`src/`)**: React + Vite + Tailwind CSS + Framer Motion (`motion/react` with `reducedMotion="user"`) + Recharts featuring Midnight Navy Dark & Light Liquid Glass themes, Reduced-Transparency accessibility toggle, and three distinct portals (Student, Faculty, Admin).

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ EXAMS : authors
    USERS ||--o{ EXAM_ATTEMPTS : takes
    USERS ||--o{ STUDY_PLANS : owns
    USERS ||--o{ STUDY_MATERIALS : uploads
    USERS ||--o{ AUDIT_LOGS : triggers
    EXAMS ||--o{ QUESTIONS : contains
    EXAMS ||--o{ EXAM_ATTEMPTS : receives
    EXAM_ATTEMPTS ||--o{ PROCTOR_LOGS : emits
    STUDY_PLANS ||--o{ STUDY_PLAN_TASKS : tracks

    USERS {
        string uid PK
        string email UK
        string displayName
        enum role "student | faculty | admin"
        string department
    }
    EXAMS {
        string id PK
        string title
        string subject
        int durationMinutes
        int passingScore
        float negativeMarking
        boolean resultsPublished
        boolean proctoringEnabled
        boolean isDemo
        enum status "draft | published | archived"
    }
    QUESTIONS {
        string id PK
        string examId FK
        enum type "mcq | multi_select | true_false | fill_blank | short_answer | descriptive"
        string topic
        string section
        enum difficulty "easy | medium | hard"
        enum bloomLevel
        int points
        string sourceDocument
        string sourcePage
    }
    EXAM_ATTEMPTS {
        string id PK
        string examId FK
        string studentId FK
        enum status "in_progress | submitted | graded"
        float score
        float maxScore
        float percentage
        boolean passed
        boolean manualReviewPending
        int tabSwitches
        int integrityEventsCount
    }
```

---

## 3. REST API & Socket.IO Contract

All protected endpoints verify a `Bearer <Firebase ID Token>` header and apply rate limiting.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Health check returning API version, AI configuration status, active sessions, and server UTC time. |
| `POST` | `/api/v1/attempts/evaluate` | Server-authoritative evaluation for all 6 question types with optional negative marking. |
| `POST` | `/api/v1/materials/extract` | Validates and extracts text & page chunks from `.pdf`, `.txt`, and `.md` files (up to 5 MB). |
| `POST` | `/api/v1/ai/generate-questions` | Source-grounded Gemini AI question generation across all 6 formats with citations. |
| `POST` | `/api/v1/ai/grade-short-answer` | Rubric-grounded Gemini AI grading for short-answer and descriptive responses. |
| `POST` | `/api/v1/ai/adaptive-plan` | Generates a personalized study roadmap from real topic mastery scores. |
| `POST` | `/api/v1/ai/explain-question` | Post-exam AI tutor explanation addressing the student's specific misconception. |
| `POST` | `/api/v1/ai/assistant` | Study-mode AI Learning Assistant grounded in uploaded course materials. |
| `POST` | `/api/v1/analytics/compute` | Computes psychometric distribution, 5-tier knowledge gaps, and learning recovery deltas. |
| `GET` | `/api/v1/proctor/active-sessions` | Lists currently connected live examination sessions. |

**Socket.IO Real-Time Events**:
- Student -> Server: `exam:session_start`, `exam:heartbeat`, `exam:integrity_event`, `exam:request_time_sync`, `exam:session_end`
- Proctor -> Server: `monitor:join`, `monitor:leave`, `proctor:send_notice`, `notification:broadcast`
- Server -> Clients: `proctor:sessions_sync`, `proctor:alert`, `exam:proctor_notice`, `exam:time_sync`, `notification:received`

---

## 4. Security Controls & Honest Integrity Limitations

**Implemented Controls**:
- Server-side cryptographic RS256 Firebase token verification (`src/lib/auth-verify.ts`).
- Strict Firestore Eight-Pillars RBAC & field-level schema validation (`firestore.rules`), verified with `@firebase/eslint-plugin-security-rules`.
- Sliding-window API rate limiting, security HTTP headers, Zod schema validation, upload MIME/extension/header validation, and CSV formula-injection escaping.
- Immutable `auditLogs` for role updates, exam lifecycle changes, grade overrides, and demo resets.
- Server-side scoring and result-publication gating (`resultsPublished`).

**Documented Limitations (No False "Cheat-Proof" Claims)**:
- Browser-based examinations cannot prevent external devices (phones, secondary monitors, physical notes) or OS-level screen sharing.
- Visibility, window-blur, and copy-event detection provide **reasonable integrity telemetry** for faculty review without deploying invasive webcam/microphone surveillance.
- High-stakes institutional exams should combine ExamNexus AI with supervised exam halls or institution-approved locked-down browsers.

---

## 5. Two-Developer Division & Milestone Tracker

- **Developer 1 (Frontend & UI/UX)**: Liquid Glass Dual-Theme system, Reduced-Transparency mode, Landing page, Student/Faculty/Admin portals, 6-type Exam Room, offline answer buffer, Recharts analytics, CSV/PDF exports.
- **Developer 2 (Backend, Database & AI)**: Express + Socket.IO server, Firestore rules & blueprint, Prisma/MySQL & Supabase schemas, FastAPI PDF/OCR microservice, Gemini AI pipelines, Docker/CI automation, automated test suites.

---

## 6. Deployment, Backup & Rollback Playbook

1. **Local Verification**:
   - `npm install`
   - `npm run lint && npx eslint firestore.rules && npm test && npm run build`
   - `npm run dev` (serves on port `3000`)
2. **Docker Compose Deployment**:
   - Copy `.env.example` to `.env` and set `GEMINI_API_KEY`, `MYSQL_PASSWORD`, and `MYSQL_ROOT_PASSWORD`.
   - Run `docker compose up -d --build`.
   - Apply Prisma schema & optional demo seed: `npx prisma migrate deploy && npx prisma db seed`.
3. **Database Backups**:
   - MySQL: `docker exec examnexus-mysql mysqldump -u examnexus -p examnexus > backup_$(date +%F).sql`
   - Firestore: Schedule automated `gcloud firestore export gs://<bucket>/backups` before major releases.
4. **Rollback Procedure**:
   - Revert container image or Git tag (`git checkout <last-good-tag>`), redeploy `firestore.rules` from that commit, and restore database dump only if a destructive migration occurred.
