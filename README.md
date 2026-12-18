# ExamNexus AI

Enterprise AI-powered examination, real-time Socket.IO proctoring, psychometric analytics, and adaptive learning ecosystem built with an Apple-inspired Liquid Glass interface (Dark, Light, and Reduced-Transparency accessibility modes).

## Architecture & Full Documentation

See [`docs/AUDIT_AND_ARCHITECTURE.md`](docs/AUDIT_AND_ARCHITECTURE.md) for the complete system architecture, ER diagram, REST & Socket.IO contracts, security controls & honest integrity limitations, 2-developer workflow, and deployment/backup/rollback runbooks.

- **Frontend**: React 19, Vite, Tailwind CSS v4, Motion (`motion/react` with `reducedMotion="user"`), Recharts, Lucide Icons, Socket.IO Client.
- **Backend (`server.ts`)**: Express + HTTP + Socket.IO server running on port `3000` with iframe-safe security headers, sliding-window rate limiting, `/api/v1/*` routes, server-authoritative 6-type exam evaluation, pure-Node PDF/TXT/MD text extraction & chunking, and real-time proctoring.
- **Persistence & Database Deliverables**:
  - Live runtime persistence via **Firebase Authentication** (Google Sign-In) and **Cloud Firestore** with hardened security rules (`firestore.rules` + `firebase-blueprint.json`).
  - Relational **Prisma + MySQL 8** schema & seed (`prisma/schema.prisma`, `prisma/seed.mjs`) and **Supabase PostgreSQL** migration (`supabase/migrations/001_examnexus_schema.sql`).
- **Specialized AI Service (`ai-service/`)**:
  - Python FastAPI microservice for PDF extraction (`pypdf`), text chunking, optional Ollama integration, and evidence-gated knowledge-gap diagnostics.
- **DevOps & CI**:
  - Multi-stage `Dockerfile`, `docker-compose.yml` (App + MySQL 8 + FastAPI AI service with persistent volumes), and `.github/workflows/ci.yml`.

## Three Distinct Portals

1. **Student Portal**: Published exam catalog, distraction-free timed Exam Room (6 question types, Clear Response, section-grouped palette, offline answer queue + reconnection sync, negative marking, answer-key release gating), Interactive Adaptive Practice Engine, 5-tier evidence-gated Knowledge-Gap Diagnostics + Learning Recovery tracking, Editable Study Planner, Course-Grounded AI Learning Assistant, and CSV/PDF exports.
2. **Faculty Portal**: Exam authoring studio with Blueprint Validator, PDF/TXT/MD Study Material Library + source-grounded 6-type AI Question Synthesis Studio with mandatory faculty approval, Manual Descriptive Evaluation & Score Override Queue, Live Socket.IO Proctoring Command Room, Question Quality Intelligence, and CSV/PDF exports.
3. **Admin Portal**: Institutional user & role governance (`student` / `faculty` / `admin`), exam lifecycle & answer-key release controls, live API/AI health telemetry, Demo Curriculum Seed + Authorized Demo Reset (`isDemo: true` scoped), Broadcast Announcements, organization analytics, CSV/PDF exports, and immutable audit trail.

## Local Development Commands

```bash
npm install         # Install dependencies
npm run dev         # Start full-stack Express + Socket.IO + Vite dev server on port 3000
npm run build       # Production Vite bundle
npm run lint        # TypeScript type-check (tsc --noEmit)
npm run lint:rules  # Validate Firestore security rules via @firebase/eslint-plugin-security-rules
npm test            # Run Vitest unit, exam-engine, and security-rules test suites
```

## Docker Compose (Full Local Stack)

```bash
docker compose up --build
```
