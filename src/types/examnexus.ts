export type UserRole = 'student' | 'faculty' | 'admin';

export type ExamDifficulty = 'foundational' | 'intermediate' | 'advanced';
export type ExamStatus = 'draft' | 'pending_approval' | 'published' | 'archived';
export type QuestionType =
  | 'mcq'
  | 'multi_select'
  | 'true_false'
  | 'fill_blank'
  | 'short_answer'
  | 'descriptive';
export type QuestionDifficulty = 'easy' | 'medium' | 'hard';
export type BloomLevel =
  | 'remember'
  | 'understand'
  | 'apply'
  | 'analyze'
  | 'evaluate'
  | 'create';
export type AttemptStatus = 'in_progress' | 'submitted' | 'graded';
export type ProctorEventType =
  | 'session_started'
  | 'tab_switch'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'copy_attempt'
  | 'session_submitted';
export type ProctorSeverity = 'info' | 'warning' | 'critical';
export type KnowledgeGapLevel =
  | 'Strong'
  | 'Developing'
  | 'Needs Revision'
  | 'Critical Gap'
  | 'Insufficient Evidence';
export type NotificationCategory =
  | 'exam'
  | 'result'
  | 'proctor'
  | 'announcement'
  | 'adaptive';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  department: string;
  srn?: string;
  section?: string;
  photoUrl?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserDirectoryEntry {
  uid: string;
  displayName: string;
  role: UserRole;
  department: string;
  srn?: string;
  section?: string;
  photoUrl?: string;
  updatedAt?: unknown;
}

export interface Exam {
  id: string;
  title: string;
  subject: string;
  description: string;
  durationMinutes: number;
  passingScore: number;
  difficulty: ExamDifficulty;
  status: ExamStatus;
  approvalNotes?: string;
  approvedBy?: string;
  shuffleQuestions: boolean;
  shuffleOptions?: boolean;
  proctoringEnabled: boolean;
  negativeMarking?: number;
  resultsPublished?: boolean;
  isDemo?: boolean;
  createdBy: string;
  creatorName: string;
  questionCount: number;
  totalPoints: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Question {
  id: string;
  examId: string;
  prompt: string;
  type: QuestionType;
  options: string[];
  correctIndex: number;
  correctIndices?: number[];
  correctAnswerText: string;
  explanation: string;
  topic: string;
  section?: string;
  difficulty: QuestionDifficulty;
  bloomLevel: BloomLevel;
  points: number;
  orderIndex: number;
  aiGenerated: boolean;
  sourceDocument?: string;
  sourcePage?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface TopicScoreEntry {
  earned: number;
  possible: number;
  accuracy: number;
  questionCount: number;
}

export interface AnswerRecord {
  selectedIndex?: number;
  selectedIndices?: number[];
  textAnswer?: string;
  flagged?: boolean;
  earnedPoints?: number;
  feedback?: string;
  manuallyGraded?: boolean;
  gradedBy?: string;
}

export interface ExamAttempt {
  id: string;
  examId: string;
  examTitle: string;
  examSubject: string;
  studentId: string;
  studentName: string;
  status: AttemptStatus;
  timeSpentSeconds: number;
  answers: Record<string, AnswerRecord>;
  score: number;
  maxScore: number;
  percentage: number;
  passed: boolean;
  topicScores: Record<string, TopicScoreEntry>;
  integrityEventsCount: number;
  tabSwitches: number;
  adaptiveSummary: string;
  manualReviewPending?: boolean;
  overrideReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  submittedAt?: unknown;
}

export interface ProctorLog {
  id: string;
  attemptId: string;
  examId: string;
  studentId: string;
  studentName: string;
  eventType: ProctorEventType;
  severity: ProctorSeverity;
  details: string;
  createdAt?: unknown;
}

export interface StudyPlanTask {
  id: string;
  title: string;
  topic: string;
  dueDate: string;
  completed: boolean;
}

export interface StudyPlan {
  id: string;
  studentId: string;
  examId: string;
  examTitle: string;
  summary: string;
  weakTopics: string[];
  strongTopics: string[];
  recommendations: string[];
  tasks?: StudyPlanTask[];
  targetScore: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudyMaterial {
  id: string;
  title: string;
  subject: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number;
  extractedText: string;
  chunks: Array<{ page: string; excerpt: string }>;
  uploadedBy: string;
  uploaderName: string;
  isDemo?: boolean;
  createdAt?: unknown;
}

export interface NotificationItem {
  id: string;
  recipientId: string;
  recipientRole: 'all' | UserRole;
  title: string;
  message: string;
  category: NotificationCategory;
  readBy: string[];
  createdBy: string;
  creatorName: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt?: unknown;
}

export interface LiveExamSession {
  socketId: string;
  attemptId: string;
  examId: string;
  examTitle: string;
  studentId: string;
  studentName: string;
  answeredCount: number;
  totalQuestions: number;
  remainingSeconds: number;
  tabSwitches: number;
  integrityAlerts: number;
  lastEvent: string;
  connectedAt: string;
  lastHeartbeatAt: string;
}

export interface GeneratedQuestionDraft {
  prompt: string;
  type: QuestionType;
  options: string[];
  correctIndex: number;
  correctIndices?: number[];
  correctAnswerText: string;
  explanation: string;
  topic: string;
  section?: string;
  difficulty: QuestionDifficulty;
  bloomLevel: BloomLevel;
  points: number;
  sourceDocument?: string;
  sourcePage?: string;
}

export interface KnowledgeGapDiagnostic {
  topic: string;
  accuracy: number;
  earned: number;
  possible: number;
  questionExposure: number;
  attemptCount: number;
  level: KnowledgeGapLevel;
  reasoning: string;
  recommendedAction: string;
}

export interface LearningRecoveryComparison {
  examId: string;
  examTitle: string;
  firstScore: number;
  latestScore: number;
  delta: number;
  attemptCount: number;
}

export interface BlueprintValidationReport {
  readyToPublish: boolean;
  totalQuestions: number;
  totalPoints: number;
  topicDistribution: Array<{ topic: string; count: number; share: number }>;
  difficultyDistribution: Record<QuestionDifficulty, number>;
  typeDistribution: Record<string, number>;
  duplicateWarnings: Array<{ indexA: number; indexB: number; similarity: number; promptPreview: string }>;
  warnings: string[];
}

export interface QuestionQualityMetric {
  questionId: string;
  prompt: string;
  topic: string;
  difficulty: QuestionDifficulty;
  type: QuestionType;
  responsesCount: number;
  successRate: number;
  discriminationIndex: number;
  qualityFlag: 'Calibrated' | 'Too Easy' | 'Too Hard' | 'Review Distractors' | 'Insufficient Data';
}

export interface AnalyticsSummary {
  totalAttempts: number;
  completedAttempts: number;
  averageScore: number;
  passRate: number;
  averageTimeSeconds: number;
  integrityAlertRate: number;
  scoreDistribution: Array<{ range: string; count: number }>;
  topicMastery: Array<{
    topic: string;
    accuracy: number;
    earned: number;
    possible: number;
    attempts: number;
    questionExposure: number;
  }>;
  knowledgeGaps: KnowledgeGapDiagnostic[];
  learningRecovery: LearningRecoveryComparison[];
  recentTrend: Array<{
    label: string;
    score: number;
    examTitle: string;
  }>;
  recommendedDifficulty: ExamDifficulty;
}
