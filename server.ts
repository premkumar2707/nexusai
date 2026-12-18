import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { GoogleGenAI, type GoogleGenAIInteraction } from '@google/genai';
import { z } from 'zod';
import { computeAnalyticsSummary, evaluateAttempt } from './src/lib/analytics.ts';
import { getCanonicalSectionTitle, groupQuestionsBySection } from './src/lib/question-sections.ts';
import {
  answerStudentQueryLocally,
  buildAdaptivePlanLocally,
  explainQuestionLocally,
  generateQuestionsLocally,
  gradeShortAnswerLocally,
} from './src/lib/local-ai-fallback.ts';
import {
  inspectSupabaseStatus,
  isSupabaseConfigured,
  supabaseUpsert,
} from './src/lib/supabase.ts';
import {
  requireAdminAuth,
  requireFirebaseAuth,
  verifyFirebaseIdToken,
  type AuthenticatedRequest,
} from './src/lib/auth-verify.ts';
import { createDemoAndAuthRouter } from './src/lib/demo-server-routes.ts';
import type { AnswerRecord, ExamAttempt, LiveExamSession, Question } from './src/types/examnexus.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolvePort(): number {
  if (process.env.PORT && !Number.isNaN(Number(process.env.PORT))) {
    return Number(process.env.PORT);
  }
  const portFlagIdx = process.argv.indexOf('--port');
  if (portFlagIdx !== -1 && process.argv[portFlagIdx + 1]) {
    const parsed = Number(process.argv[portFlagIdx + 1]);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return 3000;
}

const PORT = resolvePort();
const AI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-4-helium';
const AI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY;
  return Boolean(apiKey && apiKey.trim() && apiKey !== 'MY_GEMINI_API_KEY');
}

let geminiRateLimitedUntil = 0;

function getAiClient(): GoogleGenAI | null {
  if (!isGeminiConfigured() || Date.now() < geminiRateLimitedUntil) {
    return null;
  }
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY as string,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
      timeout: 15000,
      retryOptions: {
        attempts: 1,
      },
    },
  });
}

function handleGeminiFallback(label: string, error: unknown): void {
  const msg = error instanceof Error ? error.message : String(error || '');
  if (/429|rate limit|quota|resource_exhausted/i.test(msg)) {
    geminiRateLimitedUntil = Date.now() + 30 * 1000;
    console.warn(`[AI] ${label} rate-limited (${msg.slice(0, 80)}); using fast deterministic engine for 30s.`);
    return;
  }
  console.warn(`[AI] ${label} fallback triggered:`, msg.slice(0, 220));
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function extractInteractionText(interaction: GoogleGenAIInteraction): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const outputs =
    (interaction as unknown as { outputs?: Array<{ type?: string; text?: string }> }).outputs || [];
  const textPart = outputs.find((o) => o.type === 'text' && typeof o.text === 'string');
  if (textPart?.text) return textPart.text.trim();
  return outputs
    .map((o) => (typeof o.text === 'string' ? o.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
}

const QUESTION_ARRAY_JSON_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      prompt: { type: 'string' },
      type: { type: 'string' },
      options: { type: 'array', items: { type: 'string' } },
      correctIndex: { type: 'integer' },
      correctIndices: { type: 'array', items: { type: 'integer' } },
      correctAnswerText: { type: 'string' },
      explanation: { type: 'string' },
      topic: { type: 'string' },
      section: { type: 'string' },
      difficulty: { type: 'string' },
      bloomLevel: { type: 'string' },
      points: { type: 'integer' },
      sourcePage: { type: 'string' },
    },
    required: [
      'prompt',
      'type',
      'options',
      'correctIndex',
      'correctAnswerText',
      'explanation',
      'topic',
      'difficulty',
      'bloomLevel',
      'points',
    ],
  },
};

// ============================================================================
// Pure-Node PDF & Text Extraction Utility (per-page citations & chunking)
// ============================================================================
function decodePdfLiteralString(rawLiteral: string): string {
  // Handle UTF-16BE BOM (\xFE\xFF) if present
  if (rawLiteral.startsWith('\xFE\xFF') || rawLiteral.startsWith('\u00fe\u00ff')) {
    const body = rawLiteral.slice(2);
    let utf16 = '';
    for (let i = 0; i + 1 < body.length; i += 2) {
      const code = (body.charCodeAt(i) << 8) | body.charCodeAt(i + 1);
      if (code >= 32 && code <= 126) utf16 += String.fromCharCode(code);
      else if (code === 10 || code === 13 || code === 9) utf16 += ' ';
    }
    return utf16;
  }

  return rawLiteral
    .replace(/\\n/g, ' ')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\([()\\])/g, '$1')
    .replace(/\\([0-7]{1,3})/g, (_m, oct) => {
      const code = parseInt(oct, 8);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/[^\x20-\x7E]/g, ' ');
}

function extractReadableTextFromPdfBuffer(buffer: Buffer): {
  text: string;
  pageCount: number;
  chunks: Array<{ page: string; excerpt: string }>;
} {
  const latin = buffer.toString('latin1');
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g);
  const pageCount = Math.max(1, Math.min(500, pageMatches ? pageMatches.length : 1));
  const streamTexts: string[] = [];

  // 1. Decompress FlateDecode content streams and pull PDF text operators per stream
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latin)) !== null) {
    const rawStream = Buffer.from(match[1], 'latin1');
    let decoded = match[1];
    try {
      decoded = zlib.inflateSync(rawStream).toString('latin1');
    } catch {
      // Not zlib-compressed; inspect raw stream directly
    }
    const streamCollected: string[] = [];
    const literalRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
    let litMatch: RegExpExecArray | null;
    while ((litMatch = literalRegex.exec(decoded)) !== null) {
      const cleaned = decodePdfLiteralString(litMatch[1]).trim();
      if (cleaned.length >= 1) streamCollected.push(cleaned);
    }
    const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g;
    let arrMatch: RegExpExecArray | null;
    while ((arrMatch = tjArrayRegex.exec(decoded)) !== null) {
      const inner = arrMatch[1];
      const tokenRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|(-?\d+(?:\.\d+)?)/g;
      let tok: RegExpExecArray | null;
      let joined = '';
      while ((tok = tokenRegex.exec(inner)) !== null) {
        if (tok[1] !== undefined) {
          joined += decodePdfLiteralString(tok[1]);
        } else if (tok[2] !== undefined && Number(tok[2]) < -120) {
          if (joined && !joined.endsWith(' ')) joined += ' ';
        }
      }
      const trimmed = joined.replace(/\s+/g, ' ').trim();
      if (trimmed.length >= 2) streamCollected.push(trimmed);
    }
    const streamStr = streamCollected.join(' ').replace(/\s+/g, ' ').trim();
    if (streamStr.length >= 8) {
      streamTexts.push(streamStr);
    }
  }

  let pageTexts: string[] = [];
  if (streamTexts.length >= 2) {
    const bucketCount = Math.min(pageCount, streamTexts.length, 40);
    if (streamTexts.length === bucketCount) {
      pageTexts = streamTexts;
    } else {
      pageTexts = Array.from({ length: bucketCount }, () => '');
      streamTexts.forEach((txt, idx) => {
        const b = Math.min(bucketCount - 1, Math.floor((idx * bucketCount) / streamTexts.length));
        pageTexts[b] = `${pageTexts[b]} ${txt}`.trim();
      });
    }
  } else {
    let fullText = streamTexts.join(' ').trim();
    if (fullText.length < 40) {
      const asciiRuns = latin.match(/[A-Za-z0-9,.;:()\-'"/ ]{25,}/g) || [];
      const filtered = asciiRuns
        .filter((r) => !/obj|endobj|stream|xref|trailer|FontDescriptor|FlateDecode/i.test(r))
        .slice(0, 140);
      fullText = filtered.join(' ').replace(/\s+/g, ' ').trim();
    }
    return buildPagedDocument(fullText, pageCount);
  }

  const nonEmpty = pageTexts.filter(Boolean);
  if (nonEmpty.length === 0) {
    return { text: '', pageCount, chunks: [] };
  }

  const maxCharsPerPage = Math.max(450, Math.floor(14400 / nonEmpty.length));
  const taggedParts = nonEmpty.map(
    (txt, idx) => `[Page ${idx + 1}]\n${txt.slice(0, maxCharsPerPage).trim()}`
  );
  const boundedText = taggedParts.join('\n\n').slice(0, 14800);
  const chunks = nonEmpty.slice(0, 24).map((txt, idx) => ({
    page: `Page ${idx + 1}`,
    excerpt: txt.slice(0, 500),
  }));

  return { text: boundedText, pageCount: Math.max(pageCount, nonEmpty.length), chunks };
}

function buildPagedDocument(
  text: string,
  estimatedPages: number
): {
  text: string;
  pageCount: number;
  chunks: Array<{ page: string; excerpt: string }>;
} {
  const clean = text.trim();
  if (!clean) return { text: '', pageCount: 1, chunks: [] };

  // Respect explicit [Page X] or --- Page X --- markers if the notes author added them
  const explicitRegex = /(?:^|\n)\s*(?:\[Page\s+(\d+)\]|---\s*Page\s+(\d+)\s*---|Page\s+(\d+)\s*:)/gi;
  const markers = Array.from(clean.matchAll(explicitRegex));
  if (markers.length >= 2) {
    const parts: Array<{ page: string; excerpt: string }> = [];
    for (let i = 0; i < markers.length && parts.length < 24; i += 1) {
      const m = markers[i];
      const pageNum = m[1] || m[2] || m[3] || String(i + 1);
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < markers.length ? (markers[i + 1].index ?? clean.length) : clean.length;
      const body = clean.slice(start, end).replace(/\s+/g, ' ').trim();
      if (body) parts.push({ page: `Page ${pageNum}`, excerpt: body });
    }
    if (parts.length > 0) {
      const tagged = parts
        .map((p) => `[${p.page}]\n${p.excerpt}`)
        .join('\n\n')
        .slice(0, 14800);
      return {
        text: tagged,
        pageCount: parts.length,
        chunks: parts.map((p) => ({ page: p.page, excerpt: p.excerpt.slice(0, 500) })),
      };
    }
  }

  const normalized = clean.replace(/\s+/g, ' ').trim();
  const pageCount = Math.min(24, Math.max(1, estimatedPages));
  const targetChunkSize = Math.max(450, Math.ceil(normalized.length / pageCount));
  const chunks: Array<{ page: string; excerpt: string }> = [];
  const taggedParts: string[] = [];

  let cursor = 0;
  let pageIdx = 1;
  while (cursor < normalized.length && chunks.length < 24) {
    let end = Math.min(normalized.length, cursor + targetChunkSize);
    if (end < normalized.length) {
      const period = normalized.lastIndexOf('. ', end);
      if (period > cursor + 200) end = period + 1;
    }
    const slice = normalized.slice(cursor, end).trim();
    if (slice) {
      chunks.push({
        page: `Page ${pageIdx}`,
        excerpt: slice.slice(0, 500),
      });
      taggedParts.push(`[Page ${pageIdx}]\n${slice}`);
    }
    cursor = end;
    pageIdx += 1;
  }

  return {
    text: taggedParts.join('\n\n').slice(0, 14800),
    pageCount: Math.max(estimatedPages, chunks.length),
    chunks,
  };
}

// ============================================================================
// Sliding-Window API Rate Limiter Middleware
// ============================================================================
function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = hits.get(ip);

    if (!record || record.resetAt <= now) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(maxRequests - 1));
      return next();
    }

    if (record.count >= maxRequests) {
      const retrySeconds = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySeconds));
      res.status(429).json({
        error: `Rate limit exceeded. Please retry in ${retrySeconds} seconds.`,
      });
      return;
    }

    record.count += 1;
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - record.count)));
    return next();
  };
}

// ============================================================================
// Zod Request Schemas
// ============================================================================
const generateQuestionsSchema = z.object({
  subject: z
    .string()
    .trim()
    .max(100)
    .optional()
    .default('General')
    .transform((v) => (v.length >= 1 ? v : 'General')),
  topic: z
    .string()
    .trim()
    .max(220)
    .optional()
    .default('Core Concepts')
    .transform((v) => (v.length >= 2 ? v : 'Core Concepts')),
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  count: z.coerce.number().int().min(1).max(50),
  questionType: z
    .enum(['mcq', 'multi_select', 'true_false', 'fill_blank', 'short_answer', 'descriptive', 'mixed'])
    .default('mixed'),
  bloomFocus: z
    .enum(['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'])
    .default('apply'),
  syllabusContext: z.string().max(28000).optional().default(''),
  sourceDocument: z.string().max(220).optional().default(''),
  sectionCounts: z
    .object({
      mcq: z.coerce.number().int().min(0).max(50).optional(),
      multi_select: z.coerce.number().int().min(0).max(50).optional(),
      true_false: z.coerce.number().int().min(0).max(50).optional(),
      fill_blank: z.coerce.number().int().min(0).max(50).optional(),
      short_answer: z.coerce.number().int().min(0).max(50).optional(),
      descriptive: z.coerce.number().int().min(0).max(50).optional(),
    })
    .optional(),
});

const gradeShortAnswerSchema = z.object({
  questionPrompt: z.string().min(3).max(2000),
  referenceAnswer: z.string().min(1).max(1000),
  studentAnswer: z.string().max(3000),
  maxPoints: z.coerce.number().min(1).max(100),
});

const adaptivePlanSchema = z.object({
  studentName: z.string().trim().min(1).max(120),
  examTitle: z.string().trim().min(1).max(160),
  percentage: z.coerce.number().min(0).max(100).default(0),
  weakTopics: z.array(z.string().max(120)).max(15).default([]),
  strongTopics: z.array(z.string().max(120)).max(15).default([]),
  topicScores: z
    .record(
      z.string(),
      z.object({
        earned: z.number(),
        possible: z.number(),
        accuracy: z.number(),
        questionCount: z.number(),
      })
    )
    .default({}),
  goalNotes: z.string().max(400).optional().default(''),
});

const explainQuestionSchema = z.object({
  prompt: z.string().min(3).max(2000),
  options: z.array(z.string().max(400)).max(6).default([]),
  correctAnswer: z.string().max(1000),
  studentAnswer: z.string().max(1000),
  topic: z.string().max(120),
});

const assistantSchema = z.object({
  question: z.string().trim().min(1).max(1600),
  subject: z.string().max(80).optional().default('General'),
  weakTopics: z.array(z.string().max(120)).max(10).optional().default([]),
  materialExcerpt: z.string().max(10000).optional().default(''),
  materialTitle: z.string().max(180).optional().default(''),
  history: z
    .array(
      z.object({
        role: z.enum(['student', 'assistant']),
        text: z.string().max(1500),
      })
    )
    .max(8)
    .optional()
    .default([]),
});

const extractMaterialSchema = z.object({
  fileName: z.string().min(1).max(180),
  mimeType: z.string().min(1).max(100),
  base64Content: z.string().min(4).max(7_000_000),
});

const evaluateAttemptSchema = z.object({
  questions: z.array(z.record(z.string(), z.unknown())).min(1).max(200),
  answers: z.record(z.string(), z.record(z.string(), z.unknown())),
  passingScore: z.number().min(1).max(100),
  negativeMarking: z.number().min(0).max(2).optional().default(0),
  shortAnswerGrades: z
    .record(
      z.string(),
      z.object({
        earnedPoints: z.number(),
        feedback: z.string(),
      })
    )
    .optional(),
});

const supabaseSyncSchema = z.object({
  users: z
    .array(
      z.object({
        uid: z.string().min(1).max(128),
        email: z.string().email().max(160),
        displayName: z.string().min(1).max(120),
        role: z.enum(['student', 'faculty', 'admin']),
        department: z.string().max(120).optional().default('Computer Science'),
      })
    )
    .max(200)
    .optional()
    .default([]),
  exams: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        title: z.string().min(3).max(160),
        subject: z.string().min(2).max(80),
        description: z.string().max(2000).optional().default(''),
        durationMinutes: z.number().int().min(5).max(240),
        passingScore: z.number().int().min(1).max(100),
        difficulty: z.enum(['foundational', 'intermediate', 'advanced']),
        status: z.enum(['draft', 'published', 'archived']),
        shuffleQuestions: z.boolean().optional().default(true),
        shuffleOptions: z.boolean().optional().default(false),
        proctoringEnabled: z.boolean().optional().default(true),
        negativeMarking: z.number().min(0).max(2).optional().default(0),
        resultsPublished: z.boolean().optional().default(true),
        isDemo: z.boolean().optional().default(false),
        createdBy: z.string().min(1).max(128),
        creatorName: z.string().min(1).max(120),
        questionCount: z.number().int().min(0).optional().default(0),
        totalPoints: z.number().int().min(0).optional().default(0),
      })
    )
    .max(200)
    .optional()
    .default([]),
  attempts: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        examId: z.string().min(1).max(128),
        examTitle: z.string().min(1).max(160),
        examSubject: z.string().min(1).max(80),
        studentId: z.string().min(1).max(128),
        studentName: z.string().min(1).max(120),
        status: z.enum(['in_progress', 'submitted', 'graded']),
        timeSpentSeconds: z.number().min(0).optional().default(0),
        answers: z.record(z.string(), z.unknown()).optional().default({}),
        score: z.number().optional().default(0),
        maxScore: z.number().optional().default(0),
        percentage: z.number().optional().default(0),
        passed: z.boolean().optional().default(false),
        topicScores: z.record(z.string(), z.unknown()).optional().default({}),
        integrityEventsCount: z.number().int().min(0).optional().default(0),
        tabSwitches: z.number().int().min(0).optional().default(0),
        adaptiveSummary: z.string().max(2000).optional().default(''),
        manualReviewPending: z.boolean().optional().default(false),
        overrideReason: z.string().max(400).optional().default(''),
      })
    )
    .max(300)
    .optional()
    .default([]),
});

// ============================================================================
// Express + Socket.IO Server Setup
// ============================================================================
export async function createServerApp(options?: { serverless?: boolean }) {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: {
      origin: false,
    },
  });

  app.set('trust proxy', 1);

  // Security headers (iframe-compatible for AI Studio preview)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-XSS-Protection', '0');
    next();
  });

  app.use(express.json({ limit: '8mb' }));

  const generalApiLimiter = createRateLimiter(150, 60_000);
  const aiApiLimiter = createRateLimiter(35, 60_000);

  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path === '/v1/health') return next();
    return generalApiLimiter(req, res, next);
  });

  // Server-authoritative registry of active real-time exam sessions
  const activeSessions = new Map<string, LiveExamSession>();

  const broadcastSessionsSnapshot = () => {
    io.to('proctor-monitors').emit('proctor:sessions_sync', Array.from(activeSessions.values()));
  };

  // Authenticate Socket.IO connections with Firebase ID Token
  io.use(async (socket, next) => {
    try {
      const token =
        typeof socket.handshake.auth?.token === 'string'
          ? socket.handshake.auth.token
          : '';
      if (!token) {
        return next(new Error('Unauthorized socket connection'));
      }
      const verified = await verifyFirebaseIdToken(token);
      socket.data.user = verified;
      return next();
    } catch {
      return next(new Error('Invalid authentication token'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user as { uid: string; name?: string; email?: string };
    void socket.join(`user:${user.uid}`);
    void socket.join('notifications:all');

    socket.on('monitor:join', () => {
      void socket.join('proctor-monitors');
      socket.emit('proctor:sessions_sync', Array.from(activeSessions.values()));
    });

    socket.on('monitor:leave', () => {
      void socket.leave('proctor-monitors');
    });

    socket.on('exam:request_time_sync', () => {
      socket.emit('exam:time_sync', { serverTimeIso: new Date().toISOString() });
    });

    socket.on(
      'exam:session_start',
      (payload: {
        attemptId: string;
        examId: string;
        examTitle: string;
        studentName: string;
        totalQuestions: number;
        remainingSeconds: number;
      }) => {
        if (!payload?.attemptId || !payload?.examId) return;
        const now = new Date().toISOString();
        const session: LiveExamSession = {
          socketId: socket.id,
          attemptId: String(payload.attemptId).slice(0, 128),
          examId: String(payload.examId).slice(0, 128),
          examTitle: String(payload.examTitle || 'Examination').slice(0, 160),
          studentId: user.uid,
          studentName: String(payload.studentName || user.name || 'Student').slice(0, 120),
          answeredCount: 0,
          totalQuestions: Math.max(0, Number(payload.totalQuestions) || 0),
          remainingSeconds: Math.max(0, Number(payload.remainingSeconds) || 0),
          tabSwitches: 0,
          integrityAlerts: 0,
          lastEvent: 'Session started',
          connectedAt: now,
          lastHeartbeatAt: now,
        };
        activeSessions.set(socket.id, session);
        void socket.join(`attempt:${session.attemptId}`);
        socket.emit('exam:time_sync', { serverTimeIso: now });
        broadcastSessionsSnapshot();
      }
    );

    socket.on(
      'exam:heartbeat',
      (payload: { answeredCount: number; remainingSeconds: number }) => {
        const existing = activeSessions.get(socket.id);
        if (!existing) return;
        existing.answeredCount = Math.max(0, Number(payload?.answeredCount) || 0);
        existing.remainingSeconds = Math.max(0, Number(payload?.remainingSeconds) || 0);
        existing.lastHeartbeatAt = new Date().toISOString();
        activeSessions.set(socket.id, existing);
        broadcastSessionsSnapshot();
      }
    );

    socket.on(
      'exam:integrity_event',
      (payload: {
        eventType: string;
        severity: 'info' | 'warning' | 'critical';
        details: string;
      }) => {
        const existing = activeSessions.get(socket.id);
        if (!existing) return;
        if (payload.eventType === 'tab_switch') {
          existing.tabSwitches += 1;
        }
        if (payload.severity === 'warning' || payload.severity === 'critical') {
          existing.integrityAlerts += 1;
        }
        existing.lastEvent = String(payload.details || payload.eventType).slice(0, 200);
        existing.lastHeartbeatAt = new Date().toISOString();
        activeSessions.set(socket.id, existing);

        io.to('proctor-monitors').emit('proctor:alert', {
          attemptId: existing.attemptId,
          examTitle: existing.examTitle,
          studentName: existing.studentName,
          eventType: payload.eventType,
          severity: payload.severity,
          details: existing.lastEvent,
          timestamp: existing.lastHeartbeatAt,
        });
        broadcastSessionsSnapshot();
      }
    );

    socket.on('exam:session_end', () => {
      if (activeSessions.delete(socket.id)) {
        broadcastSessionsSnapshot();
      }
    });

    socket.on(
      'proctor:send_notice',
      (payload: { attemptId: string; message: string }) => {
        if (!payload?.attemptId || !payload?.message) return;
        io.to(`attempt:${payload.attemptId}`).emit('exam:proctor_notice', {
          message: String(payload.message).slice(0, 300),
          from: user.name || 'Exam Proctor',
          timestamp: new Date().toISOString(),
        });
      }
    );

    socket.on(
      'notification:broadcast',
      (payload: { title: string; message: string; category: string }) => {
        if (!payload?.title || !payload?.message) return;
        io.to('notifications:all').emit('notification:received', {
          title: String(payload.title).slice(0, 140),
          message: String(payload.message).slice(0, 600),
          category: String(payload.category || 'announcement').slice(0, 40),
          from: user.name || 'ExamNexus System',
          timestamp: new Date().toISOString(),
        });
      }
    );

    socket.on('disconnect', () => {
      if (activeSessions.delete(socket.id)) {
        broadcastSessionsSnapshot();
      }
    });
  });

  // ==========================================================================
  // REST API Endpoints (/api/* and /api/v1/*)
  // ==========================================================================
  const healthHandler = (_req: Request, res: Response) => {
    const geminiReady = isGeminiConfigured();
    res.json({
      status: 'ok',
      version: '2.0.0',
      aiConfigured: geminiReady,
      aiProvider: geminiReady ? 'gemini' : 'local-deterministic',
      supabaseConfigured: isSupabaseConfigured(),
      activeExamSessions: activeSessions.size,
      serverTimeIso: new Date().toISOString(),
      timestamp: new Date().toISOString(),
    });
  };
  app.get('/api/health', healthHandler);
  app.get('/api/v1/health', healthHandler);

  // Mount Server-Side Email/Password Auth, Demo Portal Sessions & Demo Sandbox CRUD
  const demoAuthRouter = createDemoAndAuthRouter();
  app.use('/api/v1', demoAuthRouter);
  app.use('/api', demoAuthRouter);

  const activeSessionsHandler = (_req: Request, res: Response) => {
    res.json({ sessions: Array.from(activeSessions.values()) });
  };
  app.get('/api/proctor/active-sessions', requireFirebaseAuth, activeSessionsHandler);
  app.get('/api/v1/proctor/active-sessions', requireFirebaseAuth, activeSessionsHandler);

  // Supabase Live Connection & Schema Status Route
  const supabaseStatusHandler = async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const status = await inspectSupabaseStatus();
      res.json(status);
    } catch (error) {
      console.error('Supabase status check error:', error);
      res.status(500).json({ error: 'Unable to check Supabase status.' });
    }
  };
  app.get('/api/supabase/status', requireAdminAuth, supabaseStatusHandler);
  app.get('/api/v1/supabase/status', requireAdminAuth, supabaseStatusHandler);

  // Supabase Snapshot Sync Route (Upserts allowlisted records via PostgREST)
  const supabaseSyncHandler = async (req: AuthenticatedRequest, res: Response) => {
    const parsed = supabaseSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Supabase sync payload.' });
      return;
    }

    const { users, exams, attempts } = parsed.data;
    try {
      if (users.length > 0) {
        await supabaseUpsert(
          'users',
          users.map((u) => ({
            uid: u.uid,
            email: u.email,
            display_name: u.displayName,
            role: u.role,
            department: u.department,
          })),
          'uid'
        );
      }

      if (exams.length > 0) {
        await supabaseUpsert(
          'exams',
          exams.map((ex) => ({
            id: ex.id,
            title: ex.title,
            subject: ex.subject,
            description: ex.description,
            duration_minutes: ex.durationMinutes,
            passing_score: ex.passingScore,
            difficulty: ex.difficulty,
            status: ex.status,
            shuffle_questions: ex.shuffleQuestions,
            shuffle_options: ex.shuffleOptions,
            proctoring_enabled: ex.proctoringEnabled,
            negative_marking: ex.negativeMarking,
            results_published: ex.resultsPublished,
            is_demo: ex.isDemo,
            created_by: ex.createdBy,
            creator_name: ex.creatorName,
            question_count: ex.questionCount,
            total_points: ex.totalPoints,
          })),
          'id'
        );
      }

      if (attempts.length > 0) {
        await supabaseUpsert(
          'attempts',
          attempts.map((a) => ({
            id: a.id,
            exam_id: a.examId,
            exam_title: a.examTitle,
            exam_subject: a.examSubject,
            student_id: a.studentId,
            student_name: a.studentName,
            status: a.status,
            time_spent_seconds: Math.round(a.timeSpentSeconds),
            answers: a.answers,
            score: a.score,
            max_score: a.maxScore,
            percentage: a.percentage,
            passed: a.passed,
            topic_scores: a.topicScores,
            integrity_events_count: a.integrityEventsCount,
            tab_switches: a.tabSwitches,
            adaptive_summary: a.adaptiveSummary,
            manual_review_pending: a.manualReviewPending,
            override_reason: a.overrideReason,
          })),
          'id'
        );
      }

      res.json({
        syncedUsers: users.length,
        syncedExams: exams.length,
        syncedAttempts: attempts.length,
        syncedAt: new Date().toISOString(),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to sync records to Supabase.';
      console.error('Supabase sync error:', message);
      res.status(502).json({ error: message });
    }
  };
  app.post('/api/supabase/sync-snapshot', requireAdminAuth, supabaseSyncHandler);
  app.post('/api/v1/supabase/sync-snapshot', requireAdminAuth, supabaseSyncHandler);

  const analyticsHandler = (req: AuthenticatedRequest, res: Response) => {
    try {
      const attempts = Array.isArray(req.body?.attempts) ? (req.body.attempts as ExamAttempt[]) : [];
      const summary = computeAnalyticsSummary(attempts);
      res.json(summary);
    } catch (error) {
      console.error('Analytics compute error:', error);
      res.status(500).json({ error: 'Unable to compute analytics summary.' });
    }
  };
  app.post('/api/analytics/compute', requireFirebaseAuth, analyticsHandler);
  app.post('/api/v1/analytics/compute', requireFirebaseAuth, analyticsHandler);

  // Server-Authoritative Exam Evaluation Route
  const evaluateHandler = (req: AuthenticatedRequest, res: Response) => {
    const parsed = evaluateAttemptSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid exam evaluation payload.' });
      return;
    }
    try {
      const { questions, answers, passingScore, negativeMarking, shortAnswerGrades } = parsed.data;
      const result = evaluateAttempt(
        questions as unknown as Question[],
        answers as unknown as Record<string, AnswerRecord>,
        passingScore,
        shortAnswerGrades,
        negativeMarking
      );
      res.json({
        ...result,
        evaluatedAt: new Date().toISOString(),
        evaluatedByServer: true,
      });
    } catch (error) {
      console.error('Server attempt evaluation failed:', error);
      res.status(500).json({ error: 'Failed to evaluate attempt on server.' });
    }
  };
  app.post('/api/attempts/evaluate', requireFirebaseAuth, evaluateHandler);
  app.post('/api/v1/attempts/evaluate', requireFirebaseAuth, evaluateHandler);

  // File Upload & Text Extraction Route (.pdf, .txt, .md up to 5MB)
  const extractMaterialHandler = (req: AuthenticatedRequest, res: Response) => {
    const parsed = extractMaterialSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid file upload payload. Maximum file size is 5 MB.' });
      return;
    }

    const { fileName, mimeType, base64Content } = parsed.data;
    const ext = path.extname(fileName).toLowerCase();
    const allowedExt = ['.pdf', '.txt', '.md'];
    const allowedMime = [
      'application/pdf',
      'text/plain',
      'text/markdown',
      'application/octet-stream',
    ];

    if (!allowedExt.includes(ext) || !allowedMime.some((m) => mimeType.toLowerCase().includes(m.split('/')[1]))) {
      res.status(400).json({ error: 'Unsupported file format. Upload .pdf, .txt, or .md files only.' });
      return;
    }

    try {
      const buffer = Buffer.from(base64Content, 'base64');
      if (buffer.byteLength === 0 || buffer.byteLength > 5 * 1024 * 1024) {
        res.status(400).json({ error: 'File must be between 1 byte and 5 MB.' });
        return;
      }

      if (ext === '.pdf' || mimeType.toLowerCase().includes('pdf')) {
        const header = buffer.subarray(0, 5).toString('latin1');
        if (header !== '%PDF-') {
          res.status(400).json({ error: 'Uploaded file does not have a valid PDF signature.' });
          return;
        }
        const extracted = extractReadableTextFromPdfBuffer(buffer);
        if (extracted.text.length < 25) {
          res.status(422).json({
            error:
              'This PDF appears to be scanned or image-only. Upload a text-selectable PDF, paste key notes directly, or route scanned OCR through the optional FastAPI OCR worker.',
          });
          return;
        }
        res.json({
          extractedText: extracted.text,
          pageCount: extracted.pageCount,
          sizeBytes: buffer.byteLength,
          chunks: extracted.chunks,
        });
        return;
      }

      const plain = buffer.toString('utf8').replace(/\0/g, '').trim();
      if (plain.length < 15) {
        res.status(422).json({ error: 'Uploaded document contains too little readable text.' });
        return;
      }
      const bounded = plain.slice(0, 14800);
      const estimatedPages = Math.max(1, Math.ceil(bounded.length / 1600));
      const paged = buildPagedDocument(bounded, estimatedPages);
      res.json({
        extractedText: paged.text,
        pageCount: paged.pageCount,
        sizeBytes: buffer.byteLength,
        chunks: paged.chunks,
      });
    } catch (error) {
      console.error('Material extraction error:', error);
      res.status(500).json({ error: 'Failed to parse uploaded study material.' });
    }
  };
  app.post('/api/materials/extract', requireFirebaseAuth, extractMaterialHandler);
  app.post('/api/v1/materials/extract', requireFirebaseAuth, extractMaterialHandler);

  // AI Question Generation (supports all 6 types + 1..50 items via parallel low-latency chunks)
  const generateQuestionsHandler = async (req: Request, res: Response) => {
    const parsed = generateQuestionsSchema.safeParse(req.body);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'input'} (${issue.message})`)
        .join(', ');
      res.status(400).json({ error: `Invalid question generation parameters: ${detail}` });
      return;
    }

    const {
      subject,
      topic,
      difficulty,
      count,
      questionType,
      bloomFocus,
      syllabusContext,
      sourceDocument,
      sectionCounts,
    } = parsed.data;

    const hasCustomSectionCounts =
      sectionCounts && Object.values(sectionCounts).some((n) => (Number(n) || 0) > 0);

    const ai = getAiClient();
    if (!ai) {
      const localQuestions = generateQuestionsLocally({
        subject,
        topic,
        difficulty,
        count,
        questionType,
        bloomFocus,
        syllabusContext,
        sourceDocument,
        sectionCounts,
      });
      res.json({ questions: localQuestions, provider: 'local-deterministic' });
      return;
    }

    try {
      const customBreakdown = hasCustomSectionCounts
        ? Object.entries(sectionCounts || {})
            .filter(([, v]) => (v || 0) > 0)
            .map(([k, v]) => `${v} x ${k}`)
            .join(', ')
        : '';

      const typeDirectiveMap: Record<string, string> = {
        mixed:
          'Generate questions organized strictly in SEPARATE sections (never interleave formats): first mcq (4 options), then multi_select & true_false, then short_answer & fill_blank, then descriptive brief/long essay.',
        mcq: 'All questions must be type "mcq" with 4 plausible options and correctIndex 0..3.',
        multi_select:
          'All questions must be type "multi_select" with 4 options and correctIndices containing 2 or 3 valid 0-based indices.',
        true_false:
          'All questions must be type "true_false" with options ["True", "False"] and correctIndex 0 or 1.',
        fill_blank:
          'All questions must be type "fill_blank" with options [], correctIndex -1, and a concise 1-3 word exact answer in correctAnswerText.',
        short_answer:
          'All questions must be type "short_answer" with options [], correctIndex -1, and a concise rubric in correctAnswerText.',
        descriptive:
          'All questions must be type "descriptive" with options [], correctIndex -1, and a multi-point brief/long evaluation rubric in correctAnswerText.',
      };

      const groundingDirective = syllabusContext
        ? `SOURCE MATERIAL (STRICT: prepare every question, correctAnswerText, and explanation strictly from these uploaded notes; set sourcePage to the exact "[Page X]" where the answer is found and explicitly mention that page number inside explanation e.g. "(Page 2)"):\nDocument: ${sourceDocument || 'Uploaded Study Material'}\n${syllabusContext.slice(0, 11000)}`
        : 'Generate university-grade questions aligned with standard academic curriculum for this subject and topic.';

      const pageBlocks: Array<{ page: string; body: string }> = [];
      if (syllabusContext) {
        const markers = Array.from(syllabusContext.matchAll(/\[Page\s+(\d+)\]/gi));
        for (let idx = 0; idx < markers.length; idx += 1) {
          const m = markers[idx];
          const start = (m.index ?? 0) + m[0].length;
          const end = idx + 1 < markers.length ? (markers[idx + 1].index ?? syllabusContext.length) : syllabusContext.length;
          pageBlocks.push({ page: `Page ${m[1]}`, body: syllabusContext.slice(start, end).toLowerCase() });
        }
      }

      const inferSourcePage = (promptText: string, answerText: string, rawPage: unknown): string | undefined => {
        const explicit = String(rawPage || '').trim();
        if (explicit) return explicit.slice(0, 38);
        if (pageBlocks.length === 0) return sourceDocument ? 'Page 1' : undefined;
        const keywords = `${promptText} ${answerText}`
          .toLowerCase()
          .match(/\b[a-z][a-z0-9]{4,}\b/g) || [];
        let bestPage = pageBlocks[0].page;
        let bestScore = -1;
        for (const blk of pageBlocks) {
          const score = keywords.reduce((acc, kw) => acc + (blk.body.includes(kw) ? 1 : 0), 0);
          if (score > bestScore) {
            bestScore = score;
            bestPage = blk.page;
          }
        }
        return bestPage;
      };

      const targetTotal = hasCustomSectionCounts
        ? Math.min(
            50,
            Object.values(sectionCounts || {}).reduce((acc, n) => acc + (Number(n) || 0), 0)
          ) || count
        : count;

      // Partition counts > 25 into 2 parallel fast low-thinking batches to preserve speed & quota
      const maxPerBatch = 25;
      const chunkCount = Math.max(1, Math.ceil(targetTotal / maxPerBatch));
      const baseChunk = Math.floor(targetTotal / chunkCount);
      const remainder = targetTotal % chunkCount;
      const batchSizes = Array.from({ length: chunkCount }, (_, idx) =>
        baseChunk + (idx < remainder ? 1 : 0)
      );
      const batchAngles = [
        'core definitions, invariants, and foundational theory',
        'applied problem solving, code/design scenarios, and edge cases',
        'architectural trade-offs, comparisons, and debugging diagnostics',
        'advanced synthesis, fault scenarios, and formal evaluation',
      ];

      const batchResults = await Promise.all(
        batchSizes.map(async (batchSize, batchIdx) => {
          const angleNote =
            chunkCount > 1
              ? `\nBatch ${batchIdx + 1}/${chunkCount} focus angle: emphasize ${batchAngles[batchIdx % batchAngles.length]} so every question is distinct.`
              : '';
          const typeLine = customBreakdown
            ? `Generate EXACTLY this section breakdown: ${customBreakdown}.`
            : typeDirectiveMap[questionType] || typeDirectiveMap.mixed;
          const interaction = await withTimeout(
            ai.interactions.create({
              model: AI_MODEL,
              store: false,
              system_instruction:
                'You are a fast university assessment author. Ground questions and answers strictly in provided notes and cite exact Page numbers. Keep formats grouped into separate sections. Output strictly valid JSON matching the schema.',
              generation_config: {
                thinking_level: 'low',
              },
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: QUESTION_ARRAY_JSON_SCHEMA,
              },
              input: `Generate exactly ${batchSize} rigorous examination questions for subject "${subject}", focusing on topic "${topic}".
Difficulty target: ${difficulty}. Primary Bloom's taxonomy level: ${bloomFocus}.
${typeLine}${angleNote}
${groundingDirective}
Return exactly ${batchSize} unique questions with concise explanations citing the page number when notes are provided.`,
            }),
            4500,
            'Gemini question generation'
          );

          const rawText = extractInteractionText(interaction) || '[]';
          const parsedChunk = JSON.parse(rawText) as Array<Record<string, unknown>>;
          return Array.isArray(parsedChunk) ? parsedChunk : [];
        })
      );

      const combinedRaw = batchResults.flat();
      const allowedTypes = [
        'mcq',
        'multi_select',
        'true_false',
        'fill_blank',
        'short_answer',
        'descriptive',
      ];

      const seenPrompts = new Set<string>();
      const normalized = combinedRaw
        .filter((item) => {
          const p = String(item.prompt || '').trim().toLowerCase();
          if (!p || seenPrompts.has(p)) return false;
          seenPrompts.add(p);
          return true;
        })
        .slice(0, targetTotal)
        .map((item) => {
          const qType = allowedTypes.includes(String(item.type))
            ? (String(item.type) as Question['type'])
            : questionType === 'mixed'
              ? 'mcq'
              : (questionType as Question['type']);
          const textOnly =
            qType === 'short_answer' || qType === 'fill_blank' || qType === 'descriptive';
          const options =
            qType === 'true_false'
              ? ['True', 'False']
              : textOnly
                ? []
                : Array.isArray(item.options) && item.options.length >= 2
                  ? item.options.slice(0, 5).map((o) => String(o).slice(0, 380))
                  : ['Option A', 'Option B', 'Option C', 'Option D'];

          const correctIdx = textOnly
            ? -1
            : Math.min(Math.max(0, Number(item.correctIndex) || 0), Math.max(0, options.length - 1));

          const rawMulti = Array.isArray(item.correctIndices)
            ? item.correctIndices
                .map((n) => Number(n))
                .filter((n) => Number.isInteger(n) && n >= 0 && n < options.length)
            : [];
          const correctIndices =
            qType === 'multi_select'
              ? rawMulti.length > 0
                ? Array.from(new Set(rawMulti))
                : [0, Math.min(1, options.length - 1)]
              : undefined;

          const validDiff = ['easy', 'medium', 'hard'].includes(String(item.difficulty))
            ? String(item.difficulty)
            : difficulty;
          const validBloom = [
            'remember',
            'understand',
            'apply',
            'analyze',
            'evaluate',
            'create',
          ].includes(String(item.bloomLevel))
            ? String(item.bloomLevel)
            : bloomFocus;

          const resolvedPrompt = String(item.prompt || '').slice(0, 1950);
          const resolvedAnswerText = String(
            item.correctAnswerText ||
              (qType === 'multi_select' && correctIndices
                ? correctIndices.map((idx) => options[idx]).join('; ')
                : textOnly
                  ? ''
                  : options[correctIdx] || '')
          ).slice(0, 950);
          const resolvedPage = inferSourcePage(resolvedPrompt, resolvedAnswerText, item.sourcePage);
          const rawExplanation = String(item.explanation || '').trim();
          const explanationWithPage =
            resolvedPage && !rawExplanation.toLowerCase().includes(resolvedPage.toLowerCase())
              ? `${rawExplanation ? `${rawExplanation} ` : ''}(Source: ${sourceDocument ? `${sourceDocument} — ` : ''}${resolvedPage})`
              : rawExplanation;

          return {
            prompt: resolvedPrompt,
            type: qType,
            options,
            correctIndex: correctIdx,
            ...(correctIndices ? { correctIndices } : {}),
            correctAnswerText: resolvedAnswerText,
            explanation: explanationWithPage.slice(0, 1450),
            topic: String(item.topic || topic).slice(0, 95),
            section: getCanonicalSectionTitle(qType),
            difficulty: validDiff,
            bloomLevel: validBloom,
            points: Math.min(
              100,
              Math.max(
                1,
                Number(item.points) || (validDiff === 'hard' ? 15 : validDiff === 'medium' ? 10 : 5)
              )
            ),
            ...(sourceDocument ? { sourceDocument: sourceDocument.slice(0, 155) } : {}),
            ...(resolvedPage ? { sourcePage: resolvedPage } : {}),
          };
        });

      // Ensure exact count is delivered if any model batch came up short
      if (normalized.length < targetTotal) {
        const deficit = targetTotal - normalized.length;
        const supplemental = generateQuestionsLocally({
          subject,
          topic,
          difficulty,
          count: deficit,
          questionType,
          bloomFocus,
          syllabusContext,
          sourceDocument,
        });
        normalized.push(...supplemental);
      }

      const sectioned = groupQuestionsBySection(normalized).ordered;
      res.json({ questions: sectioned, provider: 'gemini' });
    } catch (error) {
      handleGeminiFallback('question generation', error);
      const localQuestions = generateQuestionsLocally({
        subject,
        topic,
        difficulty,
        count,
        questionType,
        bloomFocus,
        syllabusContext,
        sourceDocument,
        sectionCounts,
      });
      res.json({ questions: localQuestions, provider: 'local-deterministic' });
    }
  };
  app.post('/api/ai/generate-questions', requireFirebaseAuth, aiApiLimiter, generateQuestionsHandler);
  app.post('/api/v1/ai/generate-questions', requireFirebaseAuth, aiApiLimiter, generateQuestionsHandler);

  const gradeShortAnswerHandler = async (req: Request, res: Response) => {
    const parsed = gradeShortAnswerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid short-answer grading request.' });
      return;
    }

    const { questionPrompt, referenceAnswer, studentAnswer, maxPoints } = parsed.data;
    if (!studentAnswer.trim()) {
      res.json({ earnedPoints: 0, feedback: 'No answer provided.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      const fallback = gradeShortAnswerLocally({ referenceAnswer, studentAnswer, maxPoints });
      res.json({ ...fallback, provider: 'local-deterministic' });
      return;
    }

    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model: AI_MODEL,
          store: false,
          system_instruction:
            'You are a fair, precise university grader. Evaluate conceptual accuracy and award partial credit proportionally.',
          generation_config: {
            thinking_level: 'low',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                earnedPoints: { type: 'number' },
                feedback: { type: 'string' },
              },
              required: ['earnedPoints', 'feedback'],
            },
          },
          input: `Grade this student's written examination response strictly against the reference rubric.
Question: ${questionPrompt}
Reference Answer / Rubric: ${referenceAnswer}
Student Response: ${studentAnswer}
Maximum Points: ${maxPoints}
Return a fair earnedPoints number between 0 and ${maxPoints}, plus concise constructive feedback (max 2 sentences).`,
        }),
        10000,
        'Gemini short-answer grading'
      );

      const parsedGrade = JSON.parse(extractInteractionText(interaction) || '{}') as {
        earnedPoints?: number;
        feedback?: string;
      };
      const earnedPoints = Math.min(
        maxPoints,
        Math.max(0, Math.round((Number(parsedGrade.earnedPoints) || 0) * 10) / 10)
      );
      res.json({
        earnedPoints,
        feedback: String(parsedGrade.feedback || 'Evaluated against rubric.').slice(0, 400),
        provider: 'gemini',
      });
    } catch (error) {
      handleGeminiFallback('short-answer grading', error);
      const fallback = gradeShortAnswerLocally({ referenceAnswer, studentAnswer, maxPoints });
      res.json({ ...fallback, provider: 'local-deterministic' });
    }
  };
  app.post('/api/ai/grade-short-answer', requireFirebaseAuth, aiApiLimiter, gradeShortAnswerHandler);
  app.post('/api/v1/ai/grade-short-answer', requireFirebaseAuth, aiApiLimiter, gradeShortAnswerHandler);

  const adaptivePlanHandler = async (req: Request, res: Response) => {
    const parsed = adaptivePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid adaptive learning plan request.' });
      return;
    }

    const { studentName, examTitle, percentage, weakTopics, strongTopics, topicScores, goalNotes } =
      parsed.data;

    const ai = getAiClient();
    if (!ai) {
      const fallback = buildAdaptivePlanLocally({
        studentName,
        examTitle,
        percentage,
        weakTopics,
        strongTopics,
        topicScores,
        goalNotes,
      });
      res.json({ ...fallback, provider: 'local-deterministic' });
      return;
    }

    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model: AI_MODEL,
          store: false,
          system_instruction:
            'You are a fast, practical adaptive learning architect. Ground recommendations in the supplied topics and performance metrics.',
          generation_config: {
            thinking_level: 'low',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                recommendations: {
                  type: 'array',
                  items: { type: 'string' },
                },
                targetScore: { type: 'integer' },
              },
              required: ['summary', 'recommendations', 'targetScore'],
            },
          },
          input: `Create a personalized adaptive study plan for ${studentName} for "${examTitle}".
Current / Baseline Score: ${percentage}%
Priority / Weak Topics: ${weakTopics.join(', ') || 'General Mastery'}
Strong Topics: ${strongTopics.join(', ') || 'None specified'}
Topic Performance Breakdown: ${JSON.stringify(topicScores)}
${goalNotes ? `Student Goals / Constraints: ${goalNotes}` : ''}
Provide a crisp diagnostic summary (2-4 sentences), 4-6 actionable study checklist steps ordered by priority, and a realistic targetScore (50-100).`,
        }),
        11000,
        'Gemini adaptive plan'
      );

      const result = JSON.parse(extractInteractionText(interaction) || '{}') as {
        summary?: string;
        recommendations?: string[];
        targetScore?: number;
      };

      res.json({
        summary: String(result.summary || 'Focus on the priority topics first.').slice(0, 1900),
        recommendations: Array.isArray(result.recommendations)
          ? result.recommendations.slice(0, 10).map((r) => String(r).slice(0, 290))
          : [],
        targetScore: Math.min(
          100,
          Math.max(50, Number(result.targetScore) || Math.min(100, Math.round(percentage + 15)))
        ),
        provider: 'gemini',
      });
    } catch (error) {
      handleGeminiFallback('adaptive plan', error);
      const fallback = buildAdaptivePlanLocally({
        studentName,
        examTitle,
        percentage,
        weakTopics,
        strongTopics,
        topicScores,
        goalNotes,
      });
      res.json({ ...fallback, provider: 'local-deterministic' });
    }
  };
  app.post('/api/ai/adaptive-plan', requireFirebaseAuth, aiApiLimiter, adaptivePlanHandler);
  app.post('/api/v1/ai/adaptive-plan', requireFirebaseAuth, aiApiLimiter, adaptivePlanHandler);

  const explainQuestionHandler = async (req: Request, res: Response) => {
    const parsed = explainQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid explanation request.' });
      return;
    }

    const { prompt, options, correctAnswer, studentAnswer, topic } = parsed.data;
    const ai = getAiClient();
    if (!ai) {
      res.json({
        explanation: explainQuestionLocally({ prompt, correctAnswer, studentAnswer, topic }),
        provider: 'local-deterministic',
      });
      return;
    }

    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model: AI_MODEL,
          store: false,
          system_instruction:
            'You are a clear, supportive university professor providing post-exam conceptual feedback.',
          generation_config: {
            thinking_level: 'low',
          },
          input: `Explain this exam question clearly to help the student master "${topic}".
Question: ${prompt}
${options.length > 0 ? `Options: ${options.join(' | ')}` : ''}
Correct Answer: ${correctAnswer}
Student Answer: ${studentAnswer || 'Unanswered'}
Explain why the correct answer holds, address the misconception behind the student's answer if incorrect, and provide one memorable mental model in under 140 words.`,
        }),
        10000,
        'Gemini explanation'
      );

      res.json({ explanation: extractInteractionText(interaction), provider: 'gemini' });
    } catch (error) {
      handleGeminiFallback('question explanation', error);
      res.json({
        explanation: explainQuestionLocally({ prompt, correctAnswer, studentAnswer, topic }),
        provider: 'local-deterministic',
      });
    }
  };
  app.post('/api/ai/explain-question', requireFirebaseAuth, aiApiLimiter, explainQuestionHandler);
  app.post('/api/v1/ai/explain-question', requireFirebaseAuth, aiApiLimiter, explainQuestionHandler);

  // Student Grounded AI Learning Assistant (Strictly study-mode conceptual guidance + history)
  const assistantHandler = async (req: Request, res: Response) => {
    const parsed = assistantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid study assistant query.' });
      return;
    }

    const { question, subject, weakTopics, materialExcerpt, materialTitle, history } = parsed.data;
    const ai = getAiClient();
    if (!ai) {
      const local = answerStudentQueryLocally({
        question,
        subject,
        weakTopics,
        materialExcerpt,
        materialTitle,
      });
      res.json({ ...local, provider: 'local-deterministic' });
      return;
    }

    try {
      const contextBlock = materialExcerpt
        ? `Course Material ("${materialTitle || subject}"):\n${materialExcerpt.slice(0, 6500)}`
        : `Subject Area: ${subject}`;
      const historyBlock =
        history.length > 0
          ? `\nRecent Study Conversation:\n${history
              .slice(-6)
              .map((h) => `${h.role === 'student' ? 'Student' : 'Tutor'}: ${h.text.slice(0, 400)}`)
              .join('\n')}`
          : '';
      const interaction = await withTimeout(
        ai.interactions
          .create({
            model: AI_MODEL,
            store: false,
            system_instruction:
              'You are a fast, helpful university tutor inside ExamNexus AI. Help students deeply understand concepts clearly and concisely using course materials.',
            generation_config: {
              thinking_level: 'low',
            },
            input: `${contextBlock}${historyBlock}
Student's priority topics: ${weakTopics.join(', ') || 'General revision'}
Current student question: "${question}"
Provide a clear, structured conceptual explanation with one concrete example and 2 self-check prompts. Stay concise (under 220 words).`,
          })
          .catch(() =>
            ai.interactions.create({
              model: AI_FALLBACK_MODEL,
              store: false,
              system_instruction:
                'You are a fast, helpful university tutor inside ExamNexus AI. Help students deeply understand concepts clearly and concisely using course materials.',
              input: `${contextBlock}${historyBlock}
Student's priority topics: ${weakTopics.join(', ') || 'General revision'}
Current student question: "${question}"
Provide a clear, structured conceptual explanation with one concrete example and 2 self-check prompts. Stay concise (under 220 words).`,
            })
          ),
        15000,
        'Gemini assistant'
      );

      res.json({
        answer: extractInteractionText(interaction),
        groundedInMaterial: Boolean(materialExcerpt),
        provider: 'gemini',
      });
    } catch (error) {
      handleGeminiFallback('learning assistant', error);
      const local = answerStudentQueryLocally({
        question,
        subject,
        weakTopics,
        materialExcerpt,
        materialTitle,
      });
      res.json({ ...local, provider: 'local-deterministic' });
    }
  };
  app.post('/api/ai/assistant', requireFirebaseAuth, aiApiLimiter, assistantHandler);
  app.post('/api/v1/ai/assistant', requireFirebaseAuth, aiApiLimiter, assistantHandler);

  // ==========================================================================
  // Frontend Serving (Vite Dev Middleware or Static Production Build)
  // ==========================================================================
  if (!options?.serverless) {
    if (process.env.NODE_ENV !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(__dirname, 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  return { app, httpServer };
}

async function startServer() {
  const { httpServer } = await createServerApp({ serverless: false });

  httpServer.on('error', (err) => {
    console.error('ExamNexus AI HTTP server error:', err);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ExamNexus AI server running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start ExamNexus AI server:', err);
    process.exit(1);
  });
}
