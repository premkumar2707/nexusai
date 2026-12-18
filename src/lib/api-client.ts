import { io, type Socket } from 'socket.io-client';
import { auth } from './firebase.ts';
import { getInMemorySessionToken } from './session-token.ts';
import type {
  AnalyticsSummary,
  AnswerRecord,
  ExamAttempt,
  GeneratedQuestionDraft,
  LiveExamSession,
  Question,
  TopicScoreEntry,
  UserProfile,
  UserRole,
} from '../types/examnexus.ts';
import type { ScoringResult } from './analytics.ts';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const sessionToken = getInMemorySessionToken();
  if (sessionToken) {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    };
  }
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Please sign in to access ExamNexus AI services.');
  }
  const token = await currentUser.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = await getAuthHeaders();
  const response = await fetch(path, {
    ...options,
    headers: {
      ...headers,
      ...(options.headers || {}),
    },
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(payload.error || `Request failed with status ${response.status}`);
  }
  return payload;
}

export async function fetchServerHealth(): Promise<{
  status: string;
  version?: string;
  aiConfigured: boolean;
  aiProvider?: 'gemini' | 'local-deterministic';
  supabaseConfigured?: boolean;
  activeExamSessions: number;
  serverTimeIso?: string;
  timestamp: string;
}> {
  const res = await fetch('/api/v1/health');
  if (!res.ok) throw new Error('Backend server unreachable.');
  return (await res.json()) as {
    status: string;
    version?: string;
    aiConfigured: boolean;
    aiProvider?: 'gemini' | 'local-deterministic';
    supabaseConfigured?: boolean;
    activeExamSessions: number;
    serverTimeIso?: string;
    timestamp: string;
  };
}

export async function evaluateAttemptOnServer(params: {
  questions: Question[];
  answers: Record<string, AnswerRecord>;
  passingScore: number;
  negativeMarking?: number;
  shortAnswerGrades?: Record<string, { earnedPoints: number; feedback: string }>;
}): Promise<ScoringResult & { evaluatedAt: string; evaluatedByServer: boolean }> {
  return apiRequest<ScoringResult & { evaluatedAt: string; evaluatedByServer: boolean }>(
    '/api/v1/attempts/evaluate',
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
}

export async function extractMaterialTextOnServer(params: {
  fileName: string;
  mimeType: string;
  base64Content: string;
}): Promise<{
  extractedText: string;
  pageCount: number;
  sizeBytes: number;
  chunks: Array<{ page: string; excerpt: string }>;
}> {
  return apiRequest<{
    extractedText: string;
    pageCount: number;
    sizeBytes: number;
    chunks: Array<{ page: string; excerpt: string }>;
  }>('/api/v1/materials/extract', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function generateQuestionsWithAI(params: {
  subject: string;
  topic: string;
  difficulty: 'easy' | 'medium' | 'hard';
  count: number;
  questionType:
    | 'mcq'
    | 'multi_select'
    | 'true_false'
    | 'fill_blank'
    | 'short_answer'
    | 'descriptive'
    | 'mixed';
  bloomFocus: 'remember' | 'understand' | 'apply' | 'analyze' | 'evaluate' | 'create';
  syllabusContext?: string;
  sourceDocument?: string;
  sectionCounts?: Partial<
    Record<'mcq' | 'multi_select' | 'true_false' | 'fill_blank' | 'short_answer' | 'descriptive', number>
  >;
}): Promise<GeneratedQuestionDraft[]> {
  const data = await apiRequest<{ questions: GeneratedQuestionDraft[] }>(
    '/api/v1/ai/generate-questions',
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
  return data.questions;
}

export async function gradeShortAnswerWithAI(params: {
  questionPrompt: string;
  referenceAnswer: string;
  studentAnswer: string;
  maxPoints: number;
}): Promise<{ earnedPoints: number; feedback: string }> {
  return apiRequest<{ earnedPoints: number; feedback: string }>('/api/v1/ai/grade-short-answer', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function generateAdaptivePlanWithAI(params: {
  studentName: string;
  examTitle: string;
  percentage: number;
  weakTopics: string[];
  strongTopics: string[];
  topicScores: Record<string, TopicScoreEntry>;
  goalNotes?: string;
}): Promise<{ summary: string; recommendations: string[]; targetScore: number }> {
  return apiRequest<{ summary: string; recommendations: string[]; targetScore: number }>(
    '/api/v1/ai/adaptive-plan',
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
}

export async function explainQuestionWithAI(params: {
  prompt: string;
  options: string[];
  correctAnswer: string;
  studentAnswer: string;
  topic: string;
}): Promise<{ explanation: string }> {
  return apiRequest<{ explanation: string }>('/api/v1/ai/explain-question', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function askLearningAssistant(params: {
  question: string;
  subject?: string;
  weakTopics?: string[];
  materialExcerpt?: string;
  materialTitle?: string;
  history?: Array<{ role: 'student' | 'assistant'; text: string }>;
}): Promise<{ answer: string; groundedInMaterial: boolean }> {
  return apiRequest<{ answer: string; groundedInMaterial: boolean }>('/api/v1/ai/assistant', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function computeServerAnalytics(attempts: ExamAttempt[]): Promise<AnalyticsSummary> {
  return apiRequest<AnalyticsSummary>('/api/v1/analytics/compute', {
    method: 'POST',
    body: JSON.stringify({ attempts }),
  });
}

export async function fetchActiveProctorSessions(): Promise<LiveExamSession[]> {
  const data = await apiRequest<{ sessions: LiveExamSession[] }>('/api/v1/proctor/active-sessions');
  return data.sessions;
}

export interface SupabaseStatusReport {
  configured: boolean;
  reachable: boolean;
  keyMode: 'secret' | 'publishable' | 'none';
  projectHost: string;
  tablesReady: string[];
  missingTables: string[];
  message: string;
}

export async function fetchSupabaseStatus(): Promise<SupabaseStatusReport> {
  return apiRequest<SupabaseStatusReport>('/api/v1/supabase/status');
}

export async function syncSnapshotToSupabase(payload: {
  users: Array<{
    uid: string;
    email: string;
    displayName: string;
    role: 'student' | 'faculty' | 'admin';
    department?: string;
  }>;
  exams: Array<{
    id: string;
    title: string;
    subject: string;
    description?: string;
    durationMinutes: number;
    passingScore: number;
    difficulty: 'foundational' | 'intermediate' | 'advanced';
    status: 'draft' | 'pending_approval' | 'published' | 'archived';
    shuffleQuestions?: boolean;
    shuffleOptions?: boolean;
    proctoringEnabled?: boolean;
    negativeMarking?: number;
    resultsPublished?: boolean;
    isDemo?: boolean;
    createdBy: string;
    creatorName: string;
    questionCount?: number;
    totalPoints?: number;
  }>;
  attempts: Array<{
    id: string;
    examId: string;
    examTitle: string;
    examSubject: string;
    studentId: string;
    studentName: string;
    status: 'in_progress' | 'submitted' | 'graded';
    timeSpentSeconds?: number;
    answers?: Record<string, unknown>;
    score?: number;
    maxScore?: number;
    percentage?: number;
    passed?: boolean;
    topicScores?: Record<string, unknown>;
    integrityEventsCount?: number;
    tabSwitches?: number;
    adaptiveSummary?: string;
    manualReviewPending?: boolean;
    overrideReason?: string;
  }>;
}): Promise<{
  syncedUsers: number;
  syncedExams: number;
  syncedAttempts: number;
  syncedAt: string;
}> {
  return apiRequest('/api/v1/supabase/sync-snapshot', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function demoApiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  return apiRequest<T>(path, options);
}

export interface DemoAuthStatus {
  demoEnabled: boolean;
  passwordsConfigured: boolean;
  envOverrideActive: boolean;
  claimAvailable: boolean;
  accounts: Array<{
    role: UserRole;
    email: string;
    displayName: string;
  }>;
}

export async function fetchDemoAuthStatus(): Promise<DemoAuthStatus> {
  const res = await fetch('/api/v1/auth/demo-status');
  if (!res.ok) throw new Error('Unable to load demo authentication status.');
  return (await res.json()) as DemoAuthStatus;
}

export async function claimDemoPasswords(params: {
  adminPassword: string;
  facultyPassword: string;
  studentPassword: string;
}): Promise<{ claimed: boolean; message: string }> {
  const res = await fetch('/api/v1/auth/claim-demo-passwords', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    claimed?: boolean;
    message?: string;
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Failed to save demo passwords.');
  return { claimed: Boolean(data.claimed), message: data.message || 'Passwords saved.' };
}

export async function loginWithEmailPassword(params: {
  email: string;
  password: string;
}): Promise<{ token: string; profile: UserProfile }> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    profile?: UserProfile;
    error?: string;
  };
  if (!res.ok || !data.token || !data.profile) {
    throw new Error(data.error || 'Invalid email or password.');
  }
  return { token: data.token, profile: data.profile };
}

export async function launchDemoRoleSession(
  role: UserRole
): Promise<{ token: string; profile: UserProfile }> {
  const res = await fetch('/api/v1/auth/demo-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    token?: string;
    profile?: UserProfile;
    error?: string;
  };
  if (!res.ok || !data.token || !data.profile) {
    throw new Error(data.error || 'Unable to launch demo session.');
  }
  return { token: data.token, profile: data.profile };
}

export async function fetchCurrentServerProfile(): Promise<UserProfile> {
  const data = await apiRequest<{ profile: UserProfile }>('/api/v1/auth/me');
  return data.profile;
}

export async function updateAccountProfileOnServer(updates: {
  displayName?: string;
  department?: string;
  srn?: string;
  section?: string;
  photoUrl?: string;
}): Promise<UserProfile> {
  const data = await apiRequest<{ profile: UserProfile }>('/api/v1/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
  return data.profile;
}

export async function changeAccountPasswordOnServer(params: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ updated: boolean; message: string }> {
  return apiRequest<{ updated: boolean; message: string }>('/api/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function createAuthenticatedSocket(): Promise<Socket> {
  const sessionToken = getInMemorySessionToken();
  const token = sessionToken || (await auth.currentUser?.getIdToken());
  if (!token) {
    throw new Error('Authentication required for real-time connection.');
  }
  return io({
    path: '/socket.io',
    auth: { token },
    reconnectionAttempts: 8,
    reconnectionDelay: 1200,
    transports: ['websocket', 'polling'],
  });
}
