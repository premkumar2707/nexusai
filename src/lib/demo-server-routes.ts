/**
 * ExamNexus AI — Express Router for Server-Side Auth & Seeded Demo Sandbox CRUD
 *
 * Security controls:
 * - Zero hardcoded passwords: reads DEMO_ADMIN_PASSWORD / DEMO_FACULTY_PASSWORD /
 *   DEMO_STUDENT_PASSWORD from `process.env` or supports a one-time atomic first-run
 *   password claim hashed via `crypto.scrypt` with random per-user salt.
 * - Issues HMAC-SHA256 signed Bearer tokens (intended for JS memory, never localStorage).
 * - Enforces role-based access control and resource ownership on every protected endpoint.
 */

import crypto from 'crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  createServerSessionToken,
  hashPasswordScrypt,
  requireAdminAuth,
  requireFirebaseAuth,
  verifyPasswordScrypt,
  type AuthenticatedRequest,
} from './auth-verify.ts';
import {
  createInitialDemoStore,
  DEMO_ACCOUNTS,
  type DemoDataSnapshot,
} from './demo-seed-store.ts';
import type {
  AnswerRecord,
  Exam,
  ExamAttempt,
  NotificationItem,
  ProctorEventType,
  ProctorLog,
  Question,
  StudyMaterial,
  StudyPlan,
  UserRole,
} from '../types/examnexus.ts';

function genId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function isStaff(role?: UserRole): boolean {
  return role === 'faculty' || role === 'admin';
}

function getEnvPasswordForRole(role: UserRole): string {
  const map: Record<UserRole, string | undefined> = {
    admin: process.env.DEMO_ADMIN_PASSWORD,
    faculty: process.env.DEMO_FACULTY_PASSWORD,
    student: process.env.DEMO_STUDENT_PASSWORD,
  };
  return (map[role] || '').trim();
}

const claimPasswordsSchema = z.object({
  adminPassword: z.string().min(8).max(128),
  facultyPassword: z.string().min(8).max(128),
  studentPassword: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(128),
});

const demoSessionSchema = z.object({
  role: z.enum(['admin', 'faculty', 'student']),
});

export function createDemoAndAuthRouter(): Router {
  const router = Router();
  let store: DemoDataSnapshot = createInitialDemoStore();

  // Server-side scrypt password hashes claimed once by the workspace owner if env passwords are unset
  const claimedPasswordHashes = new Map<string, string>();
  let passwordsClaimed = false;

  const isDemoEnabled = () => process.env.DISABLE_DEMO_MODE !== 'true';
  const hasAnyEnvPassword = () =>
    Boolean(
      getEnvPasswordForRole('admin') ||
        getEnvPasswordForRole('faculty') ||
        getEnvPasswordForRole('student')
    );

  const appendAudit = (params: {
    actorId: string;
    actorName: string;
    actorRole: UserRole;
    action: string;
    targetType: string;
    targetId: string;
    summary: string;
  }) => {
    store.auditLogs.unshift({
      id: genId('audit'),
      ...params,
      createdAt: new Date().toISOString(),
    });
    if (store.auditLogs.length > 200) {
      store.auditLogs = store.auditLogs.slice(0, 200);
    }
  };

  // ==========================================================================
  // Authentication Endpoints
  // ==========================================================================
  router.get('/auth/demo-status', (_req, res: Response) => {
    const envActive = hasAnyEnvPassword();
    res.json({
      demoEnabled: isDemoEnabled(),
      passwordsConfigured: envActive || passwordsClaimed,
      envOverrideActive: envActive,
      claimAvailable: !envActive && !passwordsClaimed,
      accounts: [
        {
          role: 'admin',
          email: DEMO_ACCOUNTS.admin.email,
          displayName: DEMO_ACCOUNTS.admin.displayName,
        },
        {
          role: 'faculty',
          email: DEMO_ACCOUNTS.faculty.email,
          displayName: DEMO_ACCOUNTS.faculty.displayName,
        },
        {
          role: 'student',
          email: DEMO_ACCOUNTS.student.email,
          displayName: DEMO_ACCOUNTS.student.displayName,
        },
      ],
    });
  });

  // One-time atomic first-run password setup when env passcodes aren't set
  router.post('/auth/claim-demo-passwords', (req, res: Response) => {
    if (hasAnyEnvPassword()) {
      res.status(409).json({
        error: 'Demo passwords are already managed by server environment variables.',
      });
      return;
    }
    if (passwordsClaimed) {
      res.status(409).json({
        error:
          'Demo credentials have already been claimed. Use Sign In or configure DEMO_*_PASSWORD in Settings > Secrets.',
      });
      return;
    }

    const parsed = claimPasswordsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'All three passwords (Admin, Faculty, Student) must be at least 8 characters.',
      });
      return;
    }

    claimedPasswordHashes.set(
      DEMO_ACCOUNTS.admin.email.toLowerCase(),
      hashPasswordScrypt(parsed.data.adminPassword)
    );
    claimedPasswordHashes.set(
      DEMO_ACCOUNTS.faculty.email.toLowerCase(),
      hashPasswordScrypt(parsed.data.facultyPassword)
    );
    claimedPasswordHashes.set(
      DEMO_ACCOUNTS.student.email.toLowerCase(),
      hashPasswordScrypt(parsed.data.studentPassword)
    );
    passwordsClaimed = true;

    res.json({
      claimed: true,
      message: 'Admin, Faculty, and Student credentials secured with scrypt hashing. You can now sign in with Email & Password.',
    });
  });

  router.post('/auth/login', (req, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid email and password.' });
      return;
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const account = store.users.find((u) => u.email.toLowerCase() === normalizedEmail);
    if (!account) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const envPass = getEnvPasswordForRole(account.role);
    let verified = false;

    if (envPass) {
      const a = Buffer.from(parsed.data.password, 'utf8');
      const b = Buffer.from(envPass, 'utf8');
      verified = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else {
      const storedHash = claimedPasswordHashes.get(normalizedEmail);
      if (!storedHash) {
        res.status(409).json({
          error:
            'Passwords have not been set yet. Use "Set Demo Passwords" below or click one of the instant Demo Portal launchers.',
        });
        return;
      }
      verified = verifyPasswordScrypt(parsed.data.password, storedHash);
    }

    if (!verified) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = createServerSessionToken({
      uid: account.uid,
      email: account.email,
      name: account.displayName,
      role: account.role,
    });

    res.json({ token, profile: account });
  });

  router.post('/auth/demo-session', (req, res: Response) => {
    if (!isDemoEnabled()) {
      res.status(403).json({ error: 'Interactive demo mode is disabled in this environment.' });
      return;
    }
    const parsed = demoSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select a valid demo role: student, faculty, or admin.' });
      return;
    }

    const account = DEMO_ACCOUNTS[parsed.data.role];
    const current = store.users.find((u) => u.uid === account.uid) || account;
    const token = createServerSessionToken({
      uid: current.uid,
      email: current.email,
      name: current.displayName,
      role: current.role,
    });

    res.json({ token, profile: current });
  });

  router.get('/auth/me', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.user?.uid;
    const found = store.users.find((u) => u.uid === uid);
    if (!found) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    res.json({ profile: found });
  });

  router.patch('/auth/profile', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const profileUpdateSchema = z.object({
      displayName: z.string().min(1).max(120).optional(),
      department: z.string().min(1).max(100).optional(),
      srn: z.string().max(40).optional(),
      section: z.string().max(40).optional(),
      photoUrl: z
        .string()
        .max(65000)
        .refine(
          (val) => val === '' || val.startsWith('data:image/') || val.startsWith('https://'),
          'Profile photo must be an uploaded image or HTTPS URL.'
        )
        .optional(),
    });
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile settings payload.' });
      return;
    }

    const found = store.users.find((u) => u.uid === req.user?.uid);
    if (!found) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    if (parsed.data.displayName !== undefined) found.displayName = parsed.data.displayName.trim();
    if (parsed.data.department !== undefined) found.department = parsed.data.department.trim();
    if (parsed.data.srn !== undefined) found.srn = parsed.data.srn.trim().toUpperCase();
    if (parsed.data.section !== undefined) found.section = parsed.data.section.trim();
    if (parsed.data.photoUrl !== undefined) found.photoUrl = parsed.data.photoUrl;
    found.updatedAt = new Date().toISOString();

    res.json({ profile: found });
  });

  router.post(
    '/auth/change-password',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const changePwdSchema = z.object({
        currentPassword: z.string().max(128).optional().default(''),
        newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
      });
      const parsed = changePwdSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'New password must be at least 8 characters.',
        });
        return;
      }

      const found = store.users.find((u) => u.uid === req.user?.uid);
      if (!found) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const normalizedEmail = found.email.toLowerCase();
      const envPass = getEnvPasswordForRole(found.role);
      if (envPass) {
        res.status(409).json({
          error:
            'This account password is locked by server Secrets (DEMO_*_PASSWORD). Update it in Settings > Secrets.',
        });
        return;
      }

      const existingHash = claimedPasswordHashes.get(normalizedEmail);
      if (existingHash) {
        if (!parsed.data.currentPassword) {
          res.status(400).json({ error: 'Enter your current password to confirm the change.' });
          return;
        }
        if (!verifyPasswordScrypt(parsed.data.currentPassword, existingHash)) {
          res.status(401).json({ error: 'Current password is incorrect.' });
          return;
        }
      }

      claimedPasswordHashes.set(normalizedEmail, hashPasswordScrypt(parsed.data.newPassword));
      passwordsClaimed = true;

      appendAudit({
        actorId: found.uid,
        actorName: found.displayName,
        actorRole: found.role,
        action: 'PASSWORD_CHANGED',
        targetType: 'user',
        targetId: found.uid,
        summary: `${found.displayName} updated their account password (scrypt salted hash).`,
      });

      res.json({
        updated: true,
        message: 'Password updated securely with salted scrypt hashing.',
      });
    }
  );

  // ==========================================================================
  // Demo Sandbox Data CRUD Routes (Protected by Server Auth & RBAC)
  // ==========================================================================
  router.get('/demo/users', requireAdminAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ users: store.users });
  });

  router.patch('/demo/users/:uid', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
    const roleSchema = z.object({
      role: z.enum(['student', 'faculty', 'admin']),
      department: z.string().min(1).max(120).optional(),
      section: z.string().max(40).optional(),
      srn: z.string().max(40).optional(),
    });
    const parsed = roleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role assignment payload.' });
      return;
    }
    const target = store.users.find((u) => u.uid === req.params.uid);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    target.role = parsed.data.role;
    if (parsed.data.department) target.department = parsed.data.department;
    if (parsed.data.section !== undefined) target.section = parsed.data.section.trim();
    if (parsed.data.srn !== undefined) target.srn = parsed.data.srn.trim().toUpperCase();
    appendAudit({
      actorId: req.user!.uid,
      actorName: req.user!.name || 'Admin',
      actorRole: 'admin',
      action: 'USER_ROLE_UPDATED',
      targetType: 'user',
      targetId: target.uid,
      summary: `Updated ${target.displayName} (${target.section || 'Unassigned'}) role to ${target.role}.`,
    });
    res.json({ user: target });
  });

  router.get('/demo/exams', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const exams = isStaff(req.user?.role)
      ? store.exams
      : store.exams.filter((e) => e.status === 'published');
    res.json({ exams });
  });

  router.post('/demo/exams', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!isStaff(req.user?.role)) {
      res.status(403).json({ error: 'Faculty or Admin privileges required.' });
      return;
    }
    const now = new Date().toISOString();
    const b = req.body as Partial<Exam>;
    const exam: Exam = {
      id: genId('exam'),
      title: String(b.title || 'Untitled Examination').slice(0, 160),
      subject: String(b.subject || 'General').slice(0, 80),
      description: String(b.description || '').slice(0, 1950),
      durationMinutes: Math.min(240, Math.max(5, Number(b.durationMinutes) || 30)),
      passingScore: Math.min(100, Math.max(1, Number(b.passingScore) || 60)),
      difficulty:
        b.difficulty === 'foundational' || b.difficulty === 'advanced'
          ? b.difficulty
          : 'intermediate',
      status: 'draft',
      shuffleQuestions: Boolean(b.shuffleQuestions ?? true),
      shuffleOptions: Boolean(b.shuffleOptions ?? false),
      proctoringEnabled: Boolean(b.proctoringEnabled ?? true),
      negativeMarking: Math.min(2, Math.max(0, Number(b.negativeMarking) || 0)),
      resultsPublished: Boolean(b.resultsPublished ?? true),
      isDemo: Boolean(b.isDemo ?? false),
      createdBy: req.user!.uid,
      creatorName: req.user!.name || 'Faculty',
      questionCount: 0,
      totalPoints: 0,
      createdAt: now,
      updatedAt: now,
    };
    store.exams.unshift(exam);
    store.questionsByExam[exam.id] = [];
    appendAudit({
      actorId: req.user!.uid,
      actorName: req.user!.name || 'Faculty',
      actorRole: req.user!.role || 'faculty',
      action: 'EXAM_CREATED',
      targetType: 'exam',
      targetId: exam.id,
      summary: `Created exam "${exam.title}".`,
    });
    res.status(201).json({ exam });
  });

  router.patch('/demo/exams/:examId', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!isStaff(req.user?.role)) {
      res.status(403).json({ error: 'Faculty or Admin privileges required.' });
      return;
    }
    const exam = store.exams.find((e) => e.id === req.params.examId);
    if (!exam) {
      res.status(404).json({ error: 'Exam not found.' });
      return;
    }
    const b = req.body as Partial<Exam>;
    const actorIsAdmin = req.user?.role === 'admin';

    if (b.status && ['draft', 'pending_approval', 'published', 'archived'].includes(b.status)) {
      // Mandatory Admin Approval Gate: Faculty cannot directly publish exams to students
      if (!actorIsAdmin && b.status === 'published') {
        res.status(403).json({
          error:
            'Faculty examinations require Administrator approval before publishing to students. Submit for Admin Approval instead.',
        });
        return;
      }
      const prevStatus = exam.status;
      exam.status = b.status;

      if (b.status === 'pending_approval' && prevStatus !== 'pending_approval') {
        store.notifications.unshift({
          id: genId('notif'),
          recipientId: 'all',
          recipientRole: 'admin',
          title: `Approval Required: ${exam.title}`,
          message: `${req.user?.name || 'Faculty'} submitted "${exam.title}" (${exam.questionCount} questions) for Administrator review and release.`,
          category: 'exam',
          readBy: [],
          createdBy: req.user!.uid,
          creatorName: req.user!.name || 'Faculty',
          createdAt: new Date().toISOString(),
        });
      } else if (b.status === 'published' && actorIsAdmin) {
        exam.approvedBy = req.user!.name || 'Admin';
        exam.approvalNotes = typeof b.approvalNotes === 'string' ? b.approvalNotes.slice(0, 500) : '';
        store.notifications.unshift({
          id: genId('notif'),
          recipientId: 'all',
          recipientRole: 'student',
          title: `Exam Approved & Open: ${exam.title}`,
          message: `${exam.approvedBy} approved and published "${exam.title}". You can now launch this examination.`,
          category: 'exam',
          readBy: [],
          createdBy: req.user!.uid,
          creatorName: exam.approvedBy,
          createdAt: new Date().toISOString(),
        });
        if (exam.createdBy !== req.user!.uid) {
          store.notifications.unshift({
            id: genId('notif'),
            recipientId: exam.createdBy,
            recipientRole: 'faculty',
            title: `Exam Approved: ${exam.title}`,
            message: `${exam.approvedBy} approved "${exam.title}" and released it to students.`,
            category: 'exam',
            readBy: [],
            createdBy: req.user!.uid,
            creatorName: exam.approvedBy,
            createdAt: new Date().toISOString(),
          });
        }
      } else if (b.status === 'draft' && prevStatus === 'pending_approval' && actorIsAdmin) {
        exam.approvalNotes =
          typeof b.approvalNotes === 'string' && b.approvalNotes.trim()
            ? b.approvalNotes.trim().slice(0, 500)
            : 'Returned by Administrator for revisions prior to student release.';
        store.notifications.unshift({
          id: genId('notif'),
          recipientId: exam.createdBy,
          recipientRole: 'faculty',
          title: `Revision Requested: ${exam.title}`,
          message: `${req.user!.name || 'Admin'} returned "${exam.title}" to Draft: ${exam.approvalNotes}`,
          category: 'exam',
          readBy: [],
          createdBy: req.user!.uid,
          creatorName: req.user!.name || 'Admin',
          createdAt: new Date().toISOString(),
        });
      }
    }

    if (typeof b.approvalNotes === 'string' && actorIsAdmin) {
      exam.approvalNotes = b.approvalNotes.slice(0, 500);
    }
    if (typeof b.resultsPublished === 'boolean') {
      exam.resultsPublished = b.resultsPublished;
    }
    if (typeof b.negativeMarking === 'number') {
      exam.negativeMarking = Math.min(2, Math.max(0, b.negativeMarking));
    }
    exam.updatedAt = new Date().toISOString();
    appendAudit({
      actorId: req.user!.uid,
      actorName: req.user!.name || 'Faculty',
      actorRole: req.user!.role || 'faculty',
      action:
        b.status === 'published'
          ? 'EXAM_APPROVED_PUBLISHED'
          : b.status === 'pending_approval'
            ? 'EXAM_SUBMITTED_FOR_APPROVAL'
            : 'EXAM_UPDATED',
      targetType: 'exam',
      targetId: exam.id,
      summary: `Updated exam "${exam.title}" (status: ${exam.status}, resultsPublished: ${exam.resultsPublished}).`,
    });
    res.json({ exam });
  });

  router.delete('/demo/exams/:examId', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!isStaff(req.user?.role)) {
      res.status(403).json({ error: 'Faculty or Admin privileges required.' });
      return;
    }
    const idx = store.exams.findIndex((e) => e.id === req.params.examId);
    if (idx === -1) {
      res.status(404).json({ error: 'Exam not found.' });
      return;
    }
    const [removed] = store.exams.splice(idx, 1);
    delete store.questionsByExam[removed.id];
    appendAudit({
      actorId: req.user!.uid,
      actorName: req.user!.name || 'Admin',
      actorRole: req.user!.role || 'admin',
      action: 'EXAM_DELETED',
      targetType: 'exam',
      targetId: removed.id,
      summary: `Deleted exam "${removed.title}".`,
    });
    res.json({ deleted: true });
  });

  router.get(
    '/demo/exams/:examId/questions',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const exam = store.exams.find((e) => e.id === req.params.examId);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found.' });
        return;
      }
      if (!isStaff(req.user?.role) && exam.status !== 'published') {
        res.status(403).json({ error: 'Exam is not published.' });
        return;
      }
      res.json({ questions: store.questionsByExam[exam.id] || [] });
    }
  );

  router.post(
    '/demo/exams/:examId/questions',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      if (!isStaff(req.user?.role)) {
        res.status(403).json({ error: 'Faculty or Admin privileges required.' });
        return;
      }
      const exam = store.exams.find((e) => e.id === req.params.examId);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found.' });
        return;
      }
      const items = Array.isArray(req.body?.questions) ? req.body.questions : [req.body];
      const list = store.questionsByExam[exam.id] || [];
      const created: Question[] = [];
      for (const raw of items as Partial<Question>[]) {
        const q: Question = {
          id: genId('q'),
          examId: exam.id,
          prompt: String(raw.prompt || '').slice(0, 1950),
          type: raw.type || 'mcq',
          options: Array.isArray(raw.options) ? raw.options : [],
          correctIndex: typeof raw.correctIndex === 'number' ? raw.correctIndex : -1,
          ...(Array.isArray(raw.correctIndices) ? { correctIndices: raw.correctIndices } : {}),
          correctAnswerText: String(raw.correctAnswerText || '').slice(0, 950),
          explanation: String(raw.explanation || '').slice(0, 1450),
          topic: String(raw.topic || 'Core').slice(0, 95),
          section: String(raw.section || 'Core Assessment').slice(0, 75),
          difficulty: raw.difficulty || 'medium',
          bloomLevel: raw.bloomLevel || 'apply',
          points: Math.min(100, Math.max(1, Number(raw.points) || 10)),
          orderIndex: list.length,
          aiGenerated: Boolean(raw.aiGenerated),
          ...(raw.sourceDocument ? { sourceDocument: String(raw.sourceDocument).slice(0, 155) } : {}),
          ...(raw.sourcePage ? { sourcePage: String(raw.sourcePage).slice(0, 38) } : {}),
          createdBy: req.user!.uid,
          createdAt: new Date().toISOString(),
        };
        list.push(q);
        created.push(q);
      }
      store.questionsByExam[exam.id] = list;
      exam.questionCount = list.length;
      exam.totalPoints = list.reduce((s, q) => s + q.points, 0);
      exam.updatedAt = new Date().toISOString();
      res.status(201).json({ questions: created });
    }
  );

  router.delete(
    '/demo/exams/:examId/questions/:questionId',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      if (!isStaff(req.user?.role)) {
        res.status(403).json({ error: 'Faculty or Admin privileges required.' });
        return;
      }
      const exam = store.exams.find((e) => e.id === req.params.examId);
      if (!exam) {
        res.status(404).json({ error: 'Exam not found.' });
        return;
      }
      const list = store.questionsByExam[exam.id] || [];
      store.questionsByExam[exam.id] = list.filter((q) => q.id !== req.params.questionId);
      exam.questionCount = store.questionsByExam[exam.id].length;
      exam.totalPoints = store.questionsByExam[exam.id].reduce((s, q) => s + q.points, 0);
      exam.updatedAt = new Date().toISOString();
      res.json({ deleted: true });
    }
  );

  router.get('/demo/attempts', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const scope = String(req.query.scope || '');
    const list =
      scope === 'all' && isStaff(req.user?.role)
        ? store.attempts
        : store.attempts.filter((a) => a.studentId === req.user!.uid);
    res.json({ attempts: list });
  });

  router.post('/demo/attempts', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const exam = store.exams.find((e) => e.id === req.body?.examId);
    if (!exam) {
      res.status(404).json({ error: 'Exam not found.' });
      return;
    }
    const now = new Date().toISOString();
    const attempt: ExamAttempt = {
      id: genId('att'),
      examId: exam.id,
      examTitle: exam.title,
      examSubject: exam.subject,
      studentId: req.user!.uid,
      studentName: req.user!.name || 'Student',
      status: 'in_progress',
      timeSpentSeconds: 0,
      answers: {},
      score: 0,
      maxScore: exam.totalPoints,
      percentage: 0,
      passed: false,
      topicScores: {},
      integrityEventsCount: 0,
      tabSwitches: 0,
      adaptiveSummary: '',
      manualReviewPending: false,
      createdAt: now,
      updatedAt: now,
    };
    store.attempts.unshift(attempt);
    res.status(201).json({ attempt });
  });

  router.patch(
    '/demo/attempts/:attemptId',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const attempt = store.attempts.find((a) => a.id === req.params.attemptId);
      if (!attempt) {
        res.status(404).json({ error: 'Attempt not found.' });
        return;
      }
      const isOwner = attempt.studentId === req.user!.uid;
      const staff = isStaff(req.user?.role);

      if (!isOwner && !staff) {
        res.status(403).json({ error: 'Not authorized to modify this attempt.' });
        return;
      }

      if (isOwner && !staff && attempt.status !== 'in_progress') {
        res.status(403).json({ error: 'Submitted attempts are locked from student edits.' });
        return;
      }

      const b = req.body as Partial<ExamAttempt>;
      if (b.answers) attempt.answers = b.answers as Record<string, AnswerRecord>;
      if (typeof b.timeSpentSeconds === 'number') attempt.timeSpentSeconds = b.timeSpentSeconds;
      if (typeof b.integrityEventsCount === 'number')
        attempt.integrityEventsCount = b.integrityEventsCount;
      if (typeof b.tabSwitches === 'number') attempt.tabSwitches = b.tabSwitches;
      if (b.status && ['in_progress', 'submitted', 'graded'].includes(b.status)) {
        attempt.status = b.status;
        if (b.status !== 'in_progress' && !attempt.submittedAt) {
          attempt.submittedAt = new Date().toISOString();
        }
      }
      if (typeof b.score === 'number') attempt.score = b.score;
      if (typeof b.maxScore === 'number') attempt.maxScore = b.maxScore;
      if (typeof b.percentage === 'number') attempt.percentage = b.percentage;
      if (typeof b.passed === 'boolean') attempt.passed = b.passed;
      if (b.topicScores) attempt.topicScores = b.topicScores;
      if (typeof b.adaptiveSummary === 'string') attempt.adaptiveSummary = b.adaptiveSummary;
      if (typeof b.manualReviewPending === 'boolean')
        attempt.manualReviewPending = b.manualReviewPending;
      if (typeof b.overrideReason === 'string' && staff) {
        attempt.overrideReason = b.overrideReason;
        appendAudit({
          actorId: req.user!.uid,
          actorName: req.user!.name || 'Faculty',
          actorRole: req.user!.role || 'faculty',
          action: 'ATTEMPT_MANUAL_GRADE_OVERRIDE',
          targetType: 'attempt',
          targetId: attempt.id,
          summary: `Manual review on ${attempt.studentName}'s attempt (${attempt.percentage}%). Reason: ${b.overrideReason}`,
        });
      }
      attempt.updatedAt = new Date().toISOString();
      res.json({ attempt });
    }
  );

  router.get(
    '/demo/proctor-logs',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const list = isStaff(req.user?.role)
        ? store.proctorLogs
        : store.proctorLogs.filter((p) => p.studentId === req.user!.uid);
      res.json({ logs: list });
    }
  );

  router.post(
    '/demo/proctor-logs',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const b = req.body as Partial<ProctorLog>;
      const validEventTypes: ProctorEventType[] = [
        'session_started',
        'tab_switch',
        'window_blur',
        'fullscreen_exit',
        'copy_attempt',
        'session_submitted',
      ];
      const eventType: ProctorEventType =
        b.eventType && validEventTypes.includes(b.eventType) ? b.eventType : 'tab_switch';
      const log: ProctorLog = {
        id: genId('plog'),
        attemptId: String(b.attemptId || ''),
        examId: String(b.examId || ''),
        studentId: req.user!.uid,
        studentName: req.user!.name || 'Student',
        eventType,
        severity: b.severity === 'critical' || b.severity === 'warning' ? b.severity : 'info',
        details: String(b.details || '').slice(0, 400),
        createdAt: new Date().toISOString(),
      };
      store.proctorLogs.unshift(log);
      res.status(201).json({ log });
    }
  );

  router.get(
    '/demo/study-plans',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const plans = store.studyPlans.filter((p) => p.studentId === req.user!.uid);
      res.json({ plans });
    }
  );

  router.post(
    '/demo/study-plans',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const b = req.body as Partial<StudyPlan>;
      const now = new Date().toISOString();
      const plan: StudyPlan = {
        id: genId('plan'),
        studentId: req.user!.uid,
        examId: String(b.examId || ''),
        examTitle: String(b.examTitle || 'Exam'),
        summary: String(b.summary || ''),
        weakTopics: Array.isArray(b.weakTopics) ? b.weakTopics : [],
        strongTopics: Array.isArray(b.strongTopics) ? b.strongTopics : [],
        recommendations: Array.isArray(b.recommendations) ? b.recommendations : [],
        tasks: Array.isArray(b.tasks) ? b.tasks : [],
        targetScore: Math.min(100, Math.max(1, Number(b.targetScore) || 85)),
        createdAt: now,
        updatedAt: now,
      };
      store.studyPlans.unshift(plan);
      res.status(201).json({ plan });
    }
  );

  router.patch(
    '/demo/study-plans/:planId',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const plan = store.studyPlans.find((p) => p.id === req.params.planId);
      if (!plan) {
        res.status(404).json({ error: 'Study plan not found.' });
        return;
      }
      if (plan.studentId !== req.user!.uid) {
        res.status(403).json({ error: 'Only the plan owner can update study tasks.' });
        return;
      }
      if (Array.isArray(req.body?.tasks)) plan.tasks = req.body.tasks;
      if (typeof req.body?.targetScore === 'number') plan.targetScore = req.body.targetScore;
      plan.updatedAt = new Date().toISOString();
      res.json({ plan });
    }
  );

  router.get('/demo/materials', requireFirebaseAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ materials: store.materials });
  });

  router.post('/demo/materials', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    if (!isStaff(req.user?.role)) {
      res.status(403).json({ error: 'Faculty or Admin privileges required.' });
      return;
    }
    const b = req.body as Partial<StudyMaterial>;
    const material: StudyMaterial = {
      id: genId('mat'),
      title: String(b.title || 'Course Material').slice(0, 160),
      subject: String(b.subject || 'General').slice(0, 80),
      fileName: String(b.fileName || 'material.txt').slice(0, 180),
      mimeType: String(b.mimeType || 'text/plain').slice(0, 100),
      sizeBytes: Math.max(0, Number(b.sizeBytes) || 0),
      pageCount: Math.max(1, Number(b.pageCount) || 1),
      extractedText: String(b.extractedText || '').slice(0, 14900),
      chunks: Array.isArray(b.chunks) ? b.chunks.slice(0, 25) : [],
      uploadedBy: req.user!.uid,
      uploaderName: req.user!.name || 'Faculty',
      isDemo: Boolean(b.isDemo),
      createdAt: new Date().toISOString(),
    };
    store.materials.unshift(material);
    res.status(201).json({ material });
  });

  router.delete(
    '/demo/materials/:materialId',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      if (!isStaff(req.user?.role)) {
        res.status(403).json({ error: 'Faculty or Admin privileges required.' });
        return;
      }
      store.materials = store.materials.filter((m) => m.id !== req.params.materialId);
      res.json({ deleted: true });
    }
  );

  router.get(
    '/demo/notifications',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const uid = req.user!.uid;
      const role = req.user!.role || 'student';
      const list = store.notifications.filter(
        (n) => n.recipientId === uid || n.recipientRole === 'all' || n.recipientRole === role
      );
      res.json({ notifications: list });
    }
  );

  router.post(
    '/demo/notifications',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const b = req.body as Partial<NotificationItem>;
      const notif: NotificationItem = {
        id: genId('notif'),
        recipientId: String(b.recipientId || 'all'),
        recipientRole: b.recipientRole || 'all',
        title: String(b.title || 'ExamNexus Alert').slice(0, 140),
        message: String(b.message || '').slice(0, 600),
        category: b.category || 'announcement',
        readBy: [],
        createdBy: req.user!.uid,
        creatorName: req.user!.name || 'System',
        createdAt: new Date().toISOString(),
      };
      store.notifications.unshift(notif);
      res.status(201).json({ notification: notif });
    }
  );

  router.patch(
    '/demo/notifications/:notificationId/read',
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const notif = store.notifications.find((n) => n.id === req.params.notificationId);
      if (notif && !notif.readBy.includes(req.user!.uid)) {
        notif.readBy.push(req.user!.uid);
      }
      res.json({ ok: true });
    }
  );

  router.get('/demo/audit-logs', requireAdminAuth, (_req: AuthenticatedRequest, res: Response) => {
    res.json({ logs: store.auditLogs });
  });

  router.post('/demo/reset', requireAdminAuth, (req: AuthenticatedRequest, res: Response) => {
    const prevDemoExams = store.exams.filter((e) => e.isDemo).length;
    const prevDemoMaterials = store.materials.filter((m) => m.isDemo).length;
    store = createInitialDemoStore();
    appendAudit({
      actorId: req.user!.uid,
      actorName: req.user!.name || 'Admin',
      actorRole: 'admin',
      action: 'DEMO_ENVIRONMENT_RESET',
      targetType: 'system',
      targetId: 'demo_sandbox',
      summary: 'Reset demo sandbox back to clean initial seeded state.',
    });
    res.json({ deletedExams: prevDemoExams, deletedMaterials: prevDemoMaterials });
  });

  return router;
}
