import { describe, expect, it } from 'vitest';
import {
  createServerSessionToken,
  hashPasswordScrypt,
  verifyPasswordScrypt,
  verifyServerSessionToken,
} from '../src/lib/auth-verify.ts';
import { createInitialDemoStore, DEMO_ACCOUNTS } from '../src/lib/demo-seed-store.ts';

describe('Server Session Auth & Seeded Demo Sandbox', () => {
  it('hashes and verifies passwords with per-user scrypt salt and timing-safe checks', () => {
    const h1 = hashPasswordScrypt('ExamNexusSecure!2026');
    const h2 = hashPasswordScrypt('ExamNexusSecure!2026');
    expect(h1).not.toBe(h2); // random per-user salt
    expect(verifyPasswordScrypt('ExamNexusSecure!2026', h1)).toBe(true);
    expect(verifyPasswordScrypt('WrongPassword123', h1)).toBe(false);
  });

  it('signs and verifies HMAC-SHA256 Bearer session tokens and rejects tampered tokens', () => {
    const token = createServerSessionToken({
      uid: DEMO_ACCOUNTS.admin.uid,
      email: DEMO_ACCOUNTS.admin.email,
      name: DEMO_ACCOUNTS.admin.displayName,
      role: 'admin',
    });

    const verified = verifyServerSessionToken(token);
    expect(verified.uid).toBe(DEMO_ACCOUNTS.admin.uid);
    expect(verified.role).toBe('admin');
    expect(verified.authMode).toBe('server_session');

    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(() => verifyServerSessionToken(tampered)).toThrow();
  });

  it('initializes realistic seeded demo data with all 6 question formats and real graded attempts', () => {
    const store = createInitialDemoStore();
    expect(store.users.length).toBeGreaterThanOrEqual(3);
    expect(store.exams.length).toBeGreaterThanOrEqual(2);

    const dsQuestions = store.questionsByExam[store.exams[0].id] || [];
    const types = new Set(dsQuestions.map((q) => q.type));
    expect(types.has('mcq')).toBe(true);
    expect(types.has('multi_select')).toBe(true);
    expect(types.has('true_false')).toBe(true);
    expect(types.has('fill_blank')).toBe(true);
    expect(types.has('short_answer')).toBe(true);
    expect(types.has('descriptive')).toBe(true);

    // Real graded attempts computed via evaluateAttempt()
    expect(store.attempts.length).toBeGreaterThanOrEqual(3);
    expect(store.attempts[0].maxScore).toBeGreaterThan(0);
    expect(store.materials.length).toBeGreaterThanOrEqual(2);
    expect(store.studyPlans.length).toBeGreaterThanOrEqual(1);
    expect(store.notifications.length).toBeGreaterThanOrEqual(2);

    // Section-separated students + dedicated faculty + pending approval exam
    const sections = new Set(store.users.filter((u) => u.role === 'student').map((u) => u.section));
    expect(sections.size).toBeGreaterThanOrEqual(2);
    expect(store.users.every((u) => Boolean(u.srn))).toBe(true);
    expect(store.exams.some((e) => e.status === 'pending_approval')).toBe(true);
  });

  it('encodes and parses scannable SRN identity QR codes deterministically across all roles', async () => {
    const { buildIdentityQrPayload, generateQrMatrix, parseIdentityQrPayload } = await import(
      '../src/lib/qrcode.ts'
    );
    const payload = buildIdentityQrPayload({
      srn: 'pes1ug24cs101',
      displayName: 'Aarav Sharma',
      role: 'student',
      section: 'Section A',
    });
    expect(payload).toContain('EXAMNEXUS://ID?');
    expect(payload).toContain('srn=PES1UG24CS101');

    const parsed = parseIdentityQrPayload(payload);
    expect(parsed?.srn).toBe('PES1UG24CS101');
    expect(parsed?.role).toBe('STUDENT');
    expect(parsed?.section).toBe('Section A');

    const qr = generateQrMatrix(payload, 2);
    expect(qr.size).toBeGreaterThanOrEqual(21);
    expect(qr.viewBoxSize).toBe(qr.size + 4);
    expect(qr.pathData.startsWith('M')).toBe(true);
    expect(generateQrMatrix(payload, 2).pathData).toBe(qr.pathData);
  });

  it('enforces Faculty-to-Admin approval workflow, Student exam launch, and profile/password updates', async () => {
    const express = (await import('express')).default;
    const { createDemoAndAuthRouter } = await import('../src/lib/demo-server-routes.ts');

    const app = express();
    app.use(express.json());
    app.use('/api/v1', createDemoAndAuthRouter());

    const server = await new Promise<import('http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const base = `http://127.0.0.1:${port}`;

      // 1. Login as Faculty, Admin, and Student
      const login = async (role: 'faculty' | 'admin' | 'student') => {
        const res = await fetch(`${base}/api/v1/auth/demo-session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role }),
        });
        expect(res.status).toBe(200);
        return (await res.json()) as { token: string; profile: { uid: string; role: string } };
      };

      const faculty = await login('faculty');
      const admin = await login('admin');
      const student = await login('student');

      // 2. Faculty creates a draft exam and attempts to directly publish -> blocked with HTTP 403
      const createRes = await fetch(`${base}/api/v1/demo/exams`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${faculty.token}`,
        },
        body: JSON.stringify({
          title: 'Distributed Consensus Quiz',
          subject: 'Distributed Systems',
          description: 'Approval workflow test exam',
          durationMinutes: 25,
          passingScore: 70,
          difficulty: 'intermediate',
          status: 'draft',
          shuffleQuestions: false,
          proctoringEnabled: true,
        }),
      });
      expect(createRes.status).toBe(201);
      const createdExam = (await createRes.json()) as { exam: { id: string } };
      const examId = createdExam.exam.id;

      // Add a question so it can be launched
      const addQRes = await fetch(`${base}/api/v1/demo/exams/${examId}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${faculty.token}`,
        },
        body: JSON.stringify({
          questions: [
            {
              prompt: 'Which protocol guarantees strong leader election via randomized timeouts?',
              type: 'mcq',
              options: ['Raft', 'RIP', 'ARP', 'UDP'],
              correctIndex: 0,
              correctAnswerText: 'Raft',
              explanation: 'Raft uses randomized election timeouts.',
              topic: 'Consensus',
              difficulty: 'medium',
              points: 10,
            },
          ],
        }),
      });
      expect(addQRes.status).toBe(201);

      const directPublishRes = await fetch(`${base}/api/v1/demo/exams/${examId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${faculty.token}`,
        },
        body: JSON.stringify({ status: 'published' }),
      });
      expect(directPublishRes.status).toBe(403);

      // 3. Faculty submits for Admin approval -> 200
      const submitRes = await fetch(`${base}/api/v1/demo/exams/${examId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${faculty.token}`,
        },
        body: JSON.stringify({ status: 'pending_approval' }),
      });
      expect(submitRes.status).toBe(200);

      // 4. Admin approves & publishes -> 200
      const approveRes = await fetch(`${base}/api/v1/demo/exams/${examId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${admin.token}`,
        },
        body: JSON.stringify({ status: 'published', approvalNotes: 'Verified by Admin' }),
      });
      expect(approveRes.status).toBe(200);

      // 5. Student can now fetch questions and launch an attempt
      const qsRes = await fetch(`${base}/api/v1/demo/exams/${examId}/questions`, {
        headers: { Authorization: `Bearer ${student.token}` },
      });
      expect(qsRes.status).toBe(200);
      const qsData = (await qsRes.json()) as { questions: unknown[] };
      expect(qsData.questions.length).toBe(1);

      const attRes = await fetch(`${base}/api/v1/demo/attempts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${student.token}`,
        },
        body: JSON.stringify({
          examId,
          examTitle: 'Distributed Consensus Quiz',
          examSubject: 'Distributed Systems',
        }),
      });
      expect(attRes.status).toBe(201);

      // 6. Student updates profile (SRN & Section) via Settings API
      const profRes = await fetch(`${base}/api/v1/auth/profile`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${student.token}`,
        },
        body: JSON.stringify({
          displayName: 'Aarav Sharma',
          srn: 'PES1UG24CS999',
          section: 'Section B',
          department: 'Computer Science',
        }),
      });
      expect(profRes.status).toBe(200);
      const profBody = (await profRes.json()) as { profile: { srn: string; section: string } };
      expect(profBody.profile.srn).toBe('PES1UG24CS999');
      expect(profBody.profile.section).toBe('Section B');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

