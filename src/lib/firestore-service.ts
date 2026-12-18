import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase.ts';
import { demoApiRequest } from './api-client.ts';
import { isServerSessionActive } from './session-token.ts';
import type {
  AnswerRecord,
  AuditLog,
  Exam,
  ExamAttempt,
  ExamDifficulty,
  ExamStatus,
  GeneratedQuestionDraft,
  NotificationCategory,
  NotificationItem,
  ProctorEventType,
  ProctorLog,
  ProctorSeverity,
  Question,
  StudyMaterial,
  StudyPlan,
  StudyPlanTask,
  TopicScoreEntry,
  UserDirectoryEntry,
  UserProfile,
  UserRole,
} from '../types/examnexus.ts';

function generateSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function clampString(val: string, max: number, fallback = ''): string {
  const clean = (val || fallback).trim();
  return clean.slice(0, max);
}

// ============================================================================
// User Profile & RBAC Management
// ============================================================================
export async function syncUserProfile(params: {
  uid: string;
  email: string;
  displayName: string;
}): Promise<UserProfile> {
  const userRef = doc(db, 'users', params.uid);
  const dirRef = doc(db, 'userDirectory', params.uid);
  const safeName = clampString(params.displayName || params.email.split('@')[0], 120, 'User');
  const safeEmail = clampString(params.email, 254, 'user@example.com');

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }

    const defaultRole: UserRole =
      safeEmail.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() ? 'admin' : 'student';
    const defaultDept = defaultRole === 'admin' ? 'Academic Affairs' : 'Computer Science';
    const defaultSection = defaultRole === 'admin' ? 'Administration' : 'Section A';
    const defaultSrn = `EXN-2026-${defaultRole === 'admin' ? 'ADM' : 'CS'}-${params.uid.slice(0, 4).toUpperCase()}`;

    const profilePayload = {
      uid: params.uid,
      email: safeEmail,
      displayName: safeName,
      role: defaultRole,
      department: defaultDept,
      srn: defaultSrn,
      section: defaultSection,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const dirPayload = {
      uid: params.uid,
      displayName: safeName,
      role: defaultRole,
      department: defaultDept,
      srn: defaultSrn,
      section: defaultSection,
      updatedAt: serverTimestamp(),
    };

    await setDoc(userRef, profilePayload);
    await setDoc(dirRef, dirPayload);

    return {
      uid: params.uid,
      email: safeEmail,
      displayName: safeName,
      role: defaultRole,
      department: defaultDept,
      srn: defaultSrn,
      section: defaultSection,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }
}

export async function updateOwnProfile(
  uid: string,
  updates: {
    displayName: string;
    department: string;
    srn?: string;
    section?: string;
    photoUrl?: string;
  }
): Promise<void> {
  const safeName = clampString(updates.displayName, 120, 'User');
  const safeDept = clampString(updates.department, 100, 'General');
  const safeSrn = updates.srn !== undefined ? clampString(updates.srn, 40, '').toUpperCase() : undefined;
  const safeSection = updates.section !== undefined ? clampString(updates.section, 40, '') : undefined;
  const safePhoto =
    updates.photoUrl !== undefined ? updates.photoUrl.slice(0, 65000) : undefined;

  if (isServerSessionActive()) {
    await demoApiRequest('/api/v1/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        displayName: safeName,
        department: safeDept,
        ...(safeSrn !== undefined ? { srn: safeSrn } : {}),
        ...(safeSection !== undefined ? { section: safeSection } : {}),
        ...(safePhoto !== undefined ? { photoUrl: safePhoto } : {}),
      }),
    });
    return;
  }

  try {
    const patch: Record<string, unknown> = {
      displayName: safeName,
      department: safeDept,
      updatedAt: serverTimestamp(),
    };
    if (safeSrn !== undefined) patch.srn = safeSrn;
    if (safeSection !== undefined) patch.section = safeSection;
    if (safePhoto !== undefined) patch.photoUrl = safePhoto;

    await updateDoc(doc(db, 'users', uid), patch);
    await updateDoc(doc(db, 'userDirectory', uid), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function listAllUsersAdmin(): Promise<UserProfile[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ users: UserProfile[] }>('/api/v1/demo/users');
    return res.users;
  }
  try {
    const q = query(collection(db, 'users'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function listDirectoryUsers(): Promise<UserDirectoryEntry[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ users: UserProfile[] }>('/api/v1/demo/users').catch(() => ({
      users: [],
    }));
    return res.users.map((u) => ({
      uid: u.uid,
      displayName: u.displayName,
      role: u.role,
      department: u.department,
      srn: u.srn,
      section: u.section,
      photoUrl: u.photoUrl,
    }));
  }
  try {
    const q = query(collection(db, 'userDirectory'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserDirectoryEntry);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'userDirectory');
  }
}

export async function adminUpdateUserRole(
  targetUid: string,
  newRole: UserRole,
  department: string,
  actor: UserProfile,
  extra?: { section?: string; srn?: string }
): Promise<void> {
  const safeDept = clampString(department, 100, 'General');
  const safeSection = extra?.section !== undefined ? clampString(extra.section, 40, '') : undefined;
  const safeSrn = extra?.srn !== undefined ? clampString(extra.srn, 40, '').toUpperCase() : undefined;

  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/users/${encodeURIComponent(targetUid)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        role: newRole,
        department: safeDept,
        ...(safeSection !== undefined ? { section: safeSection } : {}),
        ...(safeSrn !== undefined ? { srn: safeSrn } : {}),
      }),
    });
    return;
  }
  try {
    const patch: Record<string, unknown> = {
      role: newRole,
      department: safeDept,
      updatedAt: serverTimestamp(),
    };
    if (safeSection !== undefined) patch.section = safeSection;
    if (safeSrn !== undefined) patch.srn = safeSrn;

    await updateDoc(doc(db, 'users', targetUid), patch);
    await updateDoc(doc(db, 'userDirectory', targetUid), patch);
    await recordAuditLog({
      actor,
      action: 'USER_ROLE_UPDATED',
      targetType: 'user',
      targetId: targetUid,
      summary: `Assigned role "${newRole}", section "${safeSection || 'unchanged'}", and department "${safeDept}" to user ${targetUid}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUid}`);
  }
}

// ============================================================================
// Exams & Questions
// ============================================================================
export async function listExams(role: UserRole): Promise<Exam[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ exams: Exam[] }>('/api/v1/demo/exams');
    return role === 'student' ? res.exams.filter((e) => e.status === 'published') : res.exams;
  }
  try {
    const q =
      role === 'student'
        ? query(collection(db, 'exams'), where('status', '==', 'published'), limit(60))
        : query(collection(db, 'exams'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Exam, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'exams');
  }
}

export async function createExam(
  input: {
    title: string;
    subject: string;
    description: string;
    durationMinutes: number;
    passingScore: number;
    difficulty: ExamDifficulty;
    status: ExamStatus;
    shuffleQuestions: boolean;
    shuffleOptions?: boolean;
    proctoringEnabled: boolean;
    negativeMarking?: number;
    resultsPublished?: boolean;
    isDemo?: boolean;
  },
  actor: UserProfile
): Promise<Exam> {
  const safeStatus: ExamStatus =
    actor.role !== 'admin' && input.status === 'published' ? 'pending_approval' : input.status;

  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ exam: Exam }>('/api/v1/demo/exams', {
      method: 'POST',
      body: JSON.stringify({ ...input, status: safeStatus }),
    });
    if (safeStatus === 'published' || safeStatus === 'pending_approval') {
      await demoApiRequest(`/api/v1/demo/exams/${encodeURIComponent(res.exam.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: safeStatus }),
      });
      res.exam.status = safeStatus;
    }
    return res.exam;
  }
  const id = generateSafeId('exam');
  const payload = {
    title: clampString(input.title, 160, 'Untitled Examination'),
    subject: clampString(input.subject, 80, 'General'),
    description: clampString(input.description, 1000, ''),
    durationMinutes: Math.min(240, Math.max(5, Number(input.durationMinutes) || 30)),
    passingScore: Math.min(100, Math.max(1, Number(input.passingScore) || 70)),
    difficulty: input.difficulty,
    status: safeStatus,
    shuffleQuestions: Boolean(input.shuffleQuestions),
    shuffleOptions: Boolean(input.shuffleOptions),
    proctoringEnabled: Boolean(input.proctoringEnabled),
    negativeMarking: Math.min(2, Math.max(0, Number(input.negativeMarking) || 0)),
    resultsPublished: input.resultsPublished ?? true,
    isDemo: Boolean(input.isDemo),
    createdBy: actor.uid,
    creatorName: clampString(actor.displayName, 120, 'Faculty'),
    questionCount: 0,
    totalPoints: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'exams', id), payload);
    await recordAuditLog({
      actor,
      action: 'EXAM_CREATED',
      targetType: 'exam',
      targetId: id,
      summary: `Created exam "${payload.title}" (${payload.subject}) with status ${payload.status}.`,
    });
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `exams/${id}`);
  }
}

export async function updateExamStatus(
  examId: string,
  status: ExamStatus,
  actor: UserProfile,
  examTitle?: string,
  approvalNotes?: string
): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/exams/${encodeURIComponent(examId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status,
        ...(approvalNotes !== undefined ? { approvalNotes } : {}),
      }),
    });
    return;
  }
  try {
    const patch: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (actor.role === 'admin' && status === 'published') {
      patch.approvedBy = clampString(actor.displayName, 120, 'Admin');
      patch.approvalNotes = clampString(approvalNotes || '', 500, '');
    } else if (actor.role === 'admin' && approvalNotes !== undefined) {
      patch.approvalNotes = clampString(approvalNotes, 500, '');
    }

    await updateDoc(doc(db, 'exams', examId), patch);
    await recordAuditLog({
      actor,
      action:
        status === 'published'
          ? 'EXAM_APPROVED_PUBLISHED'
          : status === 'pending_approval'
            ? 'EXAM_SUBMITTED_FOR_APPROVAL'
            : 'EXAM_STATUS_CHANGED',
      targetType: 'exam',
      targetId: examId,
      summary: `Updated exam ${examId} status to ${status}${approvalNotes ? ` (${approvalNotes})` : ''}.`,
    });
    if (status === 'pending_approval' && examTitle) {
      await createNotification({
        recipientId: 'all',
        recipientRole: 'admin',
        title: `Approval Required: ${examTitle}`,
        message: `${actor.displayName} submitted "${examTitle}" for Administrator review and publication.`,
        category: 'exam',
        actor,
      });
    }
    if (status === 'published' && examTitle) {
      await createNotification({
        recipientId: 'all',
        recipientRole: 'student',
        title: `Exam Approved & Published: ${examTitle}`,
        message: `${actor.displayName} approved and published "${examTitle}". It is now open in your Student Portal.`,
        category: 'exam',
        actor,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `exams/${examId}`);
  }
}

export async function toggleExamResultsPublished(
  examId: string,
  resultsPublished: boolean,
  actor: UserProfile,
  examTitle?: string
): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/exams/${encodeURIComponent(examId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ resultsPublished }),
    });
    return;
  }
  try {
    await updateDoc(doc(db, 'exams', examId), {
      resultsPublished,
      updatedAt: serverTimestamp(),
    });
    await recordAuditLog({
      actor,
      action: resultsPublished ? 'RESULTS_PUBLISHED' : 'RESULTS_WITHHELD',
      targetType: 'exam',
      targetId: examId,
      summary: `${resultsPublished ? 'Published' : 'Withheld'} detailed results and answer keys for exam ${examId}.`,
    });
    if (resultsPublished && examTitle) {
      await createNotification({
        recipientId: 'all',
        recipientRole: 'student',
        title: `Results Published: ${examTitle}`,
        message: `Detailed scorecards and conceptual explanations are now available for "${examTitle}".`,
        category: 'result',
        actor,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `exams/${examId}`);
  }
}

export async function deleteExam(examId: string, actor: UserProfile): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/exams/${encodeURIComponent(examId)}`, {
      method: 'DELETE',
    });
    return;
  }
  try {
    const questions = await listExamQuestions(examId);
    const batch = writeBatch(db);
    for (const q of questions) {
      batch.delete(doc(db, 'exams', examId, 'questions', q.id));
    }
    batch.delete(doc(db, 'exams', examId));
    await batch.commit();
    await recordAuditLog({
      actor,
      action: 'EXAM_DELETED',
      targetType: 'exam',
      targetId: examId,
      summary: `Deleted exam ${examId} and ${questions.length} associated questions.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `exams/${examId}`);
  }
}

export async function listExamQuestions(examId: string): Promise<Question[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ questions: Question[] }>(
      `/api/v1/demo/exams/${encodeURIComponent(examId)}/questions`
    );
    return res.questions;
  }
  try {
    const q = query(
      collection(db, 'exams', examId, 'questions'),
      orderBy('orderIndex', 'asc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Question, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `exams/${examId}/questions`);
  }
}

export async function addQuestionsToExam(
  examId: string,
  drafts: GeneratedQuestionDraft[],
  actor: UserProfile,
  aiGenerated: boolean
): Promise<Question[]> {
  if (drafts.length === 0) return [];
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ questions: Question[] }>(
      `/api/v1/demo/exams/${encodeURIComponent(examId)}/questions`,
      {
        method: 'POST',
        body: JSON.stringify({
          questions: drafts.map((d) => ({ ...d, aiGenerated })),
        }),
      }
    );
    return res.questions;
  }
  try {
    const existingQuestions = await listExamQuestions(examId);
    let nextOrder = existingQuestions.length;
    let addedPoints = 0;
    const created: Question[] = [];

    for (const draft of drafts) {
      const qId = generateSafeId('q');
      const textOnly =
        draft.type === 'short_answer' ||
        draft.type === 'fill_blank' ||
        draft.type === 'descriptive';
      const options =
        draft.type === 'true_false'
          ? ['True', 'False']
          : textOnly
            ? []
            : (draft.options || []).slice(0, 6).map((opt) => clampString(opt, 400, 'Option'));
      const pts = Math.min(100, Math.max(1, Number(draft.points) || 10));
      addedPoints += pts;

      const payload: Record<string, unknown> = {
        examId,
        prompt: clampString(draft.prompt, 2000, 'Question prompt'),
        type: draft.type,
        options,
        correctIndex: textOnly
          ? -1
          : Math.min(Math.max(0, Number(draft.correctIndex) || 0), Math.max(0, options.length - 1)),
        correctAnswerText: clampString(draft.correctAnswerText, 1000, ''),
        explanation: clampString(draft.explanation, 1500, ''),
        topic: clampString(draft.topic, 100, 'Core Concepts'),
        section: clampString(draft.section || 'Core Assessment', 80, 'Core Assessment'),
        difficulty: draft.difficulty,
        bloomLevel: draft.bloomLevel,
        points: pts,
        orderIndex: nextOrder++,
        aiGenerated,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      };

      if (draft.type === 'multi_select' && Array.isArray(draft.correctIndices)) {
        payload.correctIndices = draft.correctIndices.slice(0, 6);
      }
      if (draft.sourceDocument) {
        payload.sourceDocument = clampString(draft.sourceDocument, 160);
      }
      if (draft.sourcePage) {
        payload.sourcePage = clampString(draft.sourcePage, 40);
      }

      await setDoc(doc(db, 'exams', examId, 'questions', qId), payload);
      created.push({ id: qId, ...(payload as Omit<Question, 'id'>) });
    }

    const totalQuestions = existingQuestions.length + created.length;
    const currentPoints = existingQuestions.reduce((acc, q) => acc + (Number(q.points) || 0), 0);
    await updateDoc(doc(db, 'exams', examId), {
      questionCount: totalQuestions,
      totalPoints: currentPoints + addedPoints,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actor,
      action: aiGenerated ? 'AI_QUESTIONS_ADDED' : 'QUESTIONS_ADDED',
      targetType: 'exam',
      targetId: examId,
      summary: `Added ${created.length} ${aiGenerated ? 'AI-generated ' : ''}question(s) to exam ${examId}.`,
    });

    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `exams/${examId}/questions`);
  }
}

export async function deleteExamQuestion(examId: string, questionId: string): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(
      `/api/v1/demo/exams/${encodeURIComponent(examId)}/questions/${encodeURIComponent(questionId)}`,
      { method: 'DELETE' }
    );
    return;
  }
  try {
    await deleteDoc(doc(db, 'exams', examId, 'questions', questionId));
    const remaining = await listExamQuestions(examId);
    const totalPoints = remaining.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
    await updateDoc(doc(db, 'exams', examId), {
      questionCount: remaining.length,
      totalPoints,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `exams/${examId}/questions/${questionId}`);
  }
}

// ============================================================================
// Attempts, Manual Faculty Evaluation & Proctoring
// ============================================================================
export async function startExamAttempt(exam: Exam, student: UserProfile): Promise<ExamAttempt> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ attempt: ExamAttempt }>('/api/v1/demo/attempts', {
      method: 'POST',
      body: JSON.stringify({ examId: exam.id }),
    });
    return res.attempt;
  }
  const id = generateSafeId('att');
  const payload = {
    examId: exam.id,
    examTitle: clampString(exam.title, 160, 'Examination'),
    examSubject: clampString(exam.subject, 80, 'General'),
    studentId: student.uid,
    studentName: clampString(student.displayName, 120, 'Student'),
    status: 'in_progress' as const,
    timeSpentSeconds: 0,
    answers: {},
    score: 0,
    maxScore: Math.max(0, Number(exam.totalPoints) || 0),
    percentage: 0,
    passed: false,
    topicScores: {},
    integrityEventsCount: 0,
    tabSwitches: 0,
    adaptiveSummary: '',
    manualReviewPending: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'attempts', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `attempts/${id}`);
  }
}

export async function autosaveExamAttempt(
  attemptId: string,
  data: {
    answers: Record<string, AnswerRecord>;
    timeSpentSeconds: number;
    integrityEventsCount: number;
    tabSwitches: number;
  }
): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/attempts/${encodeURIComponent(attemptId)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    return;
  }
  try {
    await updateDoc(doc(db, 'attempts', attemptId), {
      answers: data.answers,
      timeSpentSeconds: Math.min(28800, Math.max(0, Math.round(data.timeSpentSeconds))),
      integrityEventsCount: Math.min(500, Math.max(0, data.integrityEventsCount)),
      tabSwitches: Math.min(500, Math.max(0, data.tabSwitches)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `attempts/${attemptId}`);
  }
}

export async function submitExamAttempt(
  attemptId: string,
  data: {
    answers: Record<string, AnswerRecord>;
    timeSpentSeconds: number;
    score: number;
    maxScore: number;
    percentage: number;
    passed: boolean;
    topicScores: Record<string, TopicScoreEntry>;
    integrityEventsCount: number;
    tabSwitches: number;
    adaptiveSummary: string;
    manualReviewPending?: boolean;
  }
): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/attempts/${encodeURIComponent(attemptId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...data,
        status: data.manualReviewPending ? 'submitted' : 'graded',
      }),
    });
    return;
  }
  try {
    await updateDoc(doc(db, 'attempts', attemptId), {
      answers: data.answers,
      timeSpentSeconds: Math.min(28800, Math.max(0, Math.round(data.timeSpentSeconds))),
      status: data.manualReviewPending ? 'submitted' : 'graded',
      score: Math.min(2000, Math.max(0, data.score)),
      maxScore: Math.min(2000, Math.max(0, data.maxScore)),
      percentage: Math.min(100, Math.max(0, data.percentage)),
      passed: Boolean(data.passed),
      topicScores: data.topicScores,
      integrityEventsCount: Math.min(500, Math.max(0, data.integrityEventsCount)),
      tabSwitches: Math.min(500, Math.max(0, data.tabSwitches)),
      adaptiveSummary: clampString(data.adaptiveSummary, 2000, ''),
      manualReviewPending: Boolean(data.manualReviewPending),
      submittedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `attempts/${attemptId}`);
  }
}

export async function facultyReviewAttempt(params: {
  attempt: ExamAttempt;
  updatedAnswers: Record<string, AnswerRecord>;
  score: number;
  maxScore: number;
  percentage: number;
  passed: boolean;
  topicScores: Record<string, TopicScoreEntry>;
  overrideReason: string;
  actor: UserProfile;
}): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/attempts/${encodeURIComponent(params.attempt.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        answers: params.updatedAnswers,
        status: 'graded',
        score: params.score,
        maxScore: params.maxScore,
        percentage: params.percentage,
        passed: params.passed,
        topicScores: params.topicScores,
        manualReviewPending: false,
        overrideReason: params.overrideReason,
      }),
    });
    return;
  }
  try {
    const safeReason = clampString(params.overrideReason, 300, 'Faculty rubric evaluation finalized');
    await updateDoc(doc(db, 'attempts', params.attempt.id), {
      answers: params.updatedAnswers,
      status: 'graded',
      score: Math.min(2000, Math.max(0, params.score)),
      maxScore: Math.min(2000, Math.max(0, params.maxScore)),
      percentage: Math.min(100, Math.max(0, params.percentage)),
      passed: Boolean(params.passed),
      topicScores: params.topicScores,
      manualReviewPending: false,
      overrideReason: safeReason,
      updatedAt: serverTimestamp(),
    });

    await recordAuditLog({
      actor: params.actor,
      action: 'FACULTY_GRADE_OVERRIDE',
      targetType: 'attempt',
      targetId: params.attempt.id,
      summary: `Graded attempt for ${params.attempt.studentName} on "${params.attempt.examTitle}": ${params.score}/${params.maxScore} (${params.percentage}%). Reason: ${safeReason}`,
    });

    await createNotification({
      recipientId: params.attempt.studentId,
      recipientRole: 'student',
      title: `Evaluation Finalized: ${params.attempt.examTitle}`,
      message: `${params.actor.displayName} finalized your score (${params.percentage}%). ${safeReason}`,
      category: 'result',
      actor: params.actor,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `attempts/${params.attempt.id}`);
  }
}

export async function listStudentAttempts(studentId: string): Promise<ExamAttempt[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ attempts: ExamAttempt[] }>('/api/v1/demo/attempts');
    return res.attempts;
  }
  try {
    const q = query(collection(db, 'attempts'), where('studentId', '==', studentId), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExamAttempt, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attempts');
  }
}

export async function listAllAttempts(): Promise<ExamAttempt[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ attempts: ExamAttempt[] }>('/api/v1/demo/attempts?scope=all');
    return res.attempts;
  }
  try {
    const q = query(collection(db, 'attempts'), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExamAttempt, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attempts');
  }
}

export async function logProctorEvent(params: {
  attemptId: string;
  examId: string;
  studentId: string;
  studentName: string;
  eventType: ProctorEventType;
  severity: ProctorSeverity;
  details: string;
}): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest('/api/v1/demo/proctor-logs', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    return;
  }
  const id = generateSafeId('plog');
  try {
    await setDoc(doc(db, 'proctorLogs', id), {
      attemptId: params.attemptId,
      examId: params.examId,
      studentId: params.studentId,
      studentName: clampString(params.studentName, 120, 'Student'),
      eventType: params.eventType,
      severity: params.severity,
      details: clampString(params.details, 500, ''),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `proctorLogs/${id}`);
  }
}

export async function listProctorLogs(role: UserRole, uid: string): Promise<ProctorLog[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ logs: ProctorLog[] }>('/api/v1/demo/proctor-logs');
    return res.logs;
  }
  try {
    const q =
      role === 'student'
        ? query(collection(db, 'proctorLogs'), where('studentId', '==', uid), limit(80))
        : query(collection(db, 'proctorLogs'), limit(120));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProctorLog, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'proctorLogs');
  }
}

// ============================================================================
// Adaptive Study Plans (Editable Checklist Tasks)
// ============================================================================
export async function saveStudyPlan(params: {
  studentId: string;
  examId: string;
  examTitle: string;
  summary: string;
  weakTopics: string[];
  strongTopics: string[];
  recommendations: string[];
  targetScore: number;
}): Promise<StudyPlan> {
  const id = generateSafeId('plan');
  const today = new Date();
  const tasks: StudyPlanTask[] = params.recommendations.slice(0, 8).map((rec, idx) => {
    const due = new Date(today.getTime() + (idx + 1) * 2 * 24 * 60 * 60 * 1000);
    return {
      id: `task_${idx + 1}`,
      title: clampString(rec, 200),
      topic: params.weakTopics[idx % Math.max(1, params.weakTopics.length)] || 'General Revision',
      dueDate: due.toISOString().slice(0, 10),
      completed: false,
    };
  });

  const payload = {
    studentId: params.studentId,
    examId: params.examId,
    examTitle: clampString(params.examTitle, 160, 'Examination'),
    summary: clampString(params.summary, 2000, 'Personalized study recommendations generated.'),
    weakTopics: params.weakTopics.slice(0, 15).map((t) => clampString(t, 120)),
    strongTopics: params.strongTopics.slice(0, 15).map((t) => clampString(t, 120)),
    recommendations: params.recommendations.slice(0, 15).map((r) => clampString(r, 300)),
    tasks,
    targetScore: Math.min(100, Math.max(1, Math.round(params.targetScore))),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    if (isServerSessionActive()) {
      const res = await demoApiRequest<{ plan: StudyPlan }>('/api/v1/demo/study-plans', {
        method: 'POST',
        body: JSON.stringify({ ...params, tasks }),
      });
      return res.plan;
    }
    await setDoc(doc(db, 'studyPlans', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `studyPlans/${id}`);
  }
}

export async function updateStudyPlanTasks(
  planId: string,
  tasks: StudyPlanTask[],
  targetScore?: number
): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/study-plans/${encodeURIComponent(planId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ tasks, targetScore }),
    });
    return;
  }
  try {
    const updatePayload: Record<string, unknown> = {
      tasks: tasks.slice(0, 30),
      updatedAt: serverTimestamp(),
    };
    if (typeof targetScore === 'number') {
      updatePayload.targetScore = Math.min(100, Math.max(1, Math.round(targetScore)));
    }
    await updateDoc(doc(db, 'studyPlans', planId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `studyPlans/${planId}`);
  }
}

export async function listStudyPlans(studentId: string): Promise<StudyPlan[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ plans: StudyPlan[] }>('/api/v1/demo/study-plans');
    return res.plans;
  }
  try {
    const q = query(collection(db, 'studyPlans'), where('studentId', '==', studentId), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyPlan, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'studyPlans');
  }
}

// ============================================================================
// Study Materials (PDF/Document Extracts for Grounded AI Generation)
// ============================================================================
export async function saveStudyMaterial(
  input: {
    title: string;
    subject: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    pageCount: number;
    extractedText: string;
    chunks: Array<{ page: string; excerpt: string }>;
    isDemo?: boolean;
  },
  actor: UserProfile
): Promise<StudyMaterial> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ material: StudyMaterial }>('/api/v1/demo/materials', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.material;
  }
  const id = generateSafeId('mat');
  const payload = {
    title: clampString(input.title, 160, 'Course Material'),
    subject: clampString(input.subject, 80, 'General'),
    fileName: clampString(input.fileName, 180, 'material.txt'),
    mimeType: clampString(input.mimeType, 100, 'text/plain'),
    sizeBytes: Math.min(10_485_760, Math.max(0, Number(input.sizeBytes) || 0)),
    pageCount: Math.min(500, Math.max(1, Number(input.pageCount) || 1)),
    extractedText: clampString(input.extractedText, 14900, 'Uploaded study notes.'),
    chunks: input.chunks.slice(0, 25),
    uploadedBy: actor.uid,
    uploaderName: clampString(actor.displayName, 120, 'Faculty'),
    isDemo: Boolean(input.isDemo),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'materials', id), payload);
    await recordAuditLog({
      actor,
      action: 'MATERIAL_UPLOADED',
      targetType: 'material',
      targetId: id,
      summary: `Uploaded study material "${payload.title}" (${payload.fileName}, ${payload.pageCount} pages).`,
    });
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `materials/${id}`);
  }
}

export async function listStudyMaterials(): Promise<StudyMaterial[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ materials: StudyMaterial[] }>('/api/v1/demo/materials');
    return res.materials;
  }
  try {
    const q = query(collection(db, 'materials'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyMaterial, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'materials');
  }
}

export async function deleteStudyMaterial(materialId: string, actor: UserProfile): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/materials/${encodeURIComponent(materialId)}`, {
      method: 'DELETE',
    });
    return;
  }
  try {
    await deleteDoc(doc(db, 'materials', materialId));
    await recordAuditLog({
      actor,
      action: 'MATERIAL_DELETED',
      targetType: 'material',
      targetId: materialId,
      summary: `Deleted study material ${materialId}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `materials/${materialId}`);
  }
}

// ============================================================================
// Persistent Notifications
// ============================================================================
export async function createNotification(params: {
  recipientId: string;
  recipientRole: 'all' | UserRole;
  title: string;
  message: string;
  category: NotificationCategory;
  actor: UserProfile;
}): Promise<NotificationItem> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ notification: NotificationItem }>('/api/v1/demo/notifications', {
      method: 'POST',
      body: JSON.stringify(params),
    });
    return res.notification;
  }
  const id = generateSafeId('notif');
  const payload = {
    recipientId: clampString(params.recipientId, 128, 'all'),
    recipientRole: params.recipientRole,
    title: clampString(params.title, 140, 'ExamNexus Alert'),
    message: clampString(params.message, 600, ''),
    category: params.category,
    readBy: [],
    createdBy: params.actor.uid,
    creatorName: clampString(params.actor.displayName, 120, 'System'),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'notifications', id), payload);
    return { id, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${id}`);
  }
}

export async function listNotificationsForUser(uid: string, role: UserRole): Promise<NotificationItem[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ notifications: NotificationItem[] }>('/api/v1/demo/notifications');
    return res.notifications;
  }
  try {
    const broadcastQ = query(
      collection(db, 'notifications'),
      where('recipientId', '==', 'all'),
      limit(30)
    );
    const directQ = query(
      collection(db, 'notifications'),
      where('recipientId', '==', uid),
      limit(30)
    );
    const [bSnap, dSnap] = await Promise.all([getDocs(broadcastQ), getDocs(directQ)]);
    const merged = new Map<string, NotificationItem>();
    for (const d of [...bSnap.docs, ...dSnap.docs]) {
      const item = { id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) };
      if (item.recipientId === uid || item.recipientRole === 'all' || item.recipientRole === role) {
        merged.set(item.id, item);
      }
    }
    return Array.from(merged.values()).reverse();
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'notifications');
  }
}

export async function markNotificationRead(notificationId: string, uid: string): Promise<void> {
  if (isServerSessionActive()) {
    await demoApiRequest(`/api/v1/demo/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: 'PATCH',
    });
    return;
  }
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      readBy: arrayUnion(uid),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

// ============================================================================
// Audit Logs
// ============================================================================
export async function recordAuditLog(params: {
  actor: UserProfile;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  if (isServerSessionActive()) {
    return;
  }
  const id = generateSafeId('aud');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      actorId: params.actor.uid,
      actorName: clampString(params.actor.displayName, 120, 'User'),
      actorRole: params.actor.role,
      action: clampString(params.action, 80, 'ACTION'),
      targetType: clampString(params.targetType, 60, 'resource'),
      targetId: clampString(params.targetId, 128, 'unknown'),
      summary: clampString(params.summary, 500, ''),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.error('Audit log write skipped:', error);
  }
}

export async function listAuditLogs(): Promise<AuditLog[]> {
  if (isServerSessionActive()) {
    const res = await demoApiRequest<{ logs: AuditLog[] }>('/api/v1/demo/audit-logs');
    return res.logs;
  }
  try {
    const q = query(collection(db, 'auditLogs'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'auditLogs');
  }
}

// ============================================================================
// Explicit Demo Curriculum Seeding & Authorized Demo Reset (Real Firestore Writes)
// ============================================================================
export async function seedStarterCurriculum(actor: UserProfile): Promise<number> {
  const starterSpecs: Array<{
    exam: Parameters<typeof createExam>[0];
    questions: GeneratedQuestionDraft[];
  }> = [
    {
      exam: {
        title: 'Distributed Systems & Consensus Protocols',
        subject: 'Computer Science',
        description:
          'Evaluates mastery of Raft consensus, CAP trade-offs, vector clocks, replication models, and fault-tolerant service design. [Seeded Demo Exam]',
        durationMinutes: 25,
        passingScore: 70,
        difficulty: 'advanced',
        status: 'published',
        shuffleQuestions: false,
        shuffleOptions: false,
        proctoringEnabled: true,
        negativeMarking: 0.25,
        resultsPublished: true,
        isDemo: true,
      },
      questions: [
        {
          prompt:
            'In the Raft consensus algorithm, what guarantees that an elected leader holds all committed log entries from previous terms?',
          type: 'mcq',
          options: [
            'The Election Restriction requiring candidates to have logs at least as up-to-date as a majority quorum',
            'Periodic global clock synchronization across all follower nodes',
            'Broadcast heartbeats carrying full state-machine snapshots on every term change',
            'Two-phase commit locks held on client proxy gateways',
          ],
          correctIndex: 0,
          correctAnswerText:
            'The Election Restriction requiring candidates to have logs at least as up-to-date as a majority quorum',
          explanation:
            'Raft enforces the Election Restriction: voters reject RequestVote RPCs if the candidate log is less up-to-date, guaranteeing quorum intersection with any previously committed entry.',
          topic: 'Consensus Algorithms',
          section: 'Section A · Consensus & Replication',
          difficulty: 'hard',
          bloomLevel: 'analyze',
          points: 15,
          sourceDocument: 'Distributed_Systems_Raft_Notes.txt',
          sourcePage: 'Section / Page 1',
        },
        {
          prompt:
            'Select ALL properties that are guaranteed by a strongly linearizable Raft cluster when a majority quorum of nodes is reachable:',
          type: 'multi_select',
          options: [
            'Log Matching Property (identical index and term imply identical prefix)',
            'State Machine Safety (no two nodes apply different commands at the same log index)',
            'Uninterrupted write availability during a minority network partition',
            'Leader Completeness across subsequent terms',
          ],
          correctIndex: 0,
          correctIndices: [0, 1, 3],
          correctAnswerText:
            'Log Matching Property; State Machine Safety; Leader Completeness across subsequent terms',
          explanation:
            'Raft guarantees Log Matching, State Machine Safety, and Leader Completeness, but stalls writes on minority partitions to preserve consistency.',
          topic: 'Consensus Algorithms',
          section: 'Section A · Consensus & Replication',
          difficulty: 'hard',
          bloomLevel: 'evaluate',
          points: 15,
          sourceDocument: 'Distributed_Systems_Raft_Notes.txt',
          sourcePage: 'Section / Page 2',
        },
        {
          prompt:
            'True or False: Vector clocks can definitively detect whether two events in an asynchronous distributed system are causally concurrent without synchronized physical clocks.',
          type: 'true_false',
          options: ['True', 'False'],
          correctIndex: 0,
          correctAnswerText: 'True',
          explanation:
            'Two vector timestamps V(a) and V(b) are incomparable if and only if events a and b are causally concurrent.',
          topic: 'Logical Time & Ordering',
          section: 'Section B · Ordering & Fault Tolerance',
          difficulty: 'easy',
          bloomLevel: 'understand',
          points: 10,
        },
        {
          prompt:
            'In the CAP theorem, when a network partition occurs, preserving linearizable consistency requires sacrificing ________ on partitioned minority nodes.',
          type: 'fill_blank',
          options: [],
          correctIndex: -1,
          correctAnswerText: 'availability',
          explanation:
            'Under a partition (P), a distributed system must trade off between Consistency (C) and Availability (A).',
          topic: 'CAP & Consistency Models',
          section: 'Section B · Ordering & Fault Tolerance',
          difficulty: 'medium',
          bloomLevel: 'remember',
          points: 10,
        },
        {
          prompt:
            'Explain why idempotency keys are essential when clients retry timed-out mutating RPCs in distributed payment or exam submission APIs.',
          type: 'descriptive',
          options: [],
          correctIndex: -1,
          correctAnswerText:
            'Network timeouts leave clients uncertain whether the server executed the mutation; idempotency keys allow servers to deduplicate retries and return the original result without applying duplicate state changes.',
          explanation:
            'At-least-once delivery over unreliable networks can cause duplicate execution unless servers deduplicate operations via client-generated idempotency keys.',
          topic: 'Fault Tolerance & RPC Design',
          section: 'Section C · Systems Architecture',
          difficulty: 'hard',
          bloomLevel: 'evaluate',
          points: 15,
        },
      ],
    },
    {
      exam: {
        title: 'Applied Machine Learning & Neural Architectures',
        subject: 'Artificial Intelligence',
        description:
          'Covers transformer self-attention, regularization, bias-variance decomposition, optimization stability, and evaluation metrics. [Seeded Demo Exam]',
        durationMinutes: 20,
        passingScore: 70,
        difficulty: 'intermediate',
        status: 'published',
        shuffleQuestions: false,
        shuffleOptions: false,
        proctoringEnabled: true,
        negativeMarking: 0,
        resultsPublished: true,
        isDemo: true,
      },
      questions: [
        {
          prompt:
            'Why does Scaled Dot-Product Attention divide the query-key dot product by sqrt(d_k) prior to applying softmax?',
          type: 'mcq',
          options: [
            'To prevent large dot-product magnitudes from pushing softmax into regions with vanishingly small gradients',
            'To reduce the asymptotic sequence-length complexity from O(n^2) to O(n log n)',
            'To enforce L1 sparsity across attention heads during inference',
            'To replace positional encodings in decoder-only transformers',
          ],
          correctIndex: 0,
          correctAnswerText:
            'To prevent large dot-product magnitudes from pushing softmax into regions with vanishingly small gradients',
          explanation:
            'When d_k is large, dot products grow in variance proportional to d_k, saturating softmax and starving backpropagation gradients.',
          topic: 'Transformer Architectures',
          section: 'Section A · Attention & Generalization',
          difficulty: 'medium',
          bloomLevel: 'understand',
          points: 10,
        },
        {
          prompt:
            'On a highly imbalanced binary medical screening dataset (1% positive class), which metric pair provides the most informative assessment of classifier performance?',
          type: 'mcq',
          options: [
            'Precision-Recall curve (PR-AUC) and F1 / Recall at clinical threshold',
            'Raw classification accuracy and R-squared',
            'Mean Absolute Error and perplexity',
            'Training cross-entropy loss alone',
          ],
          correctIndex: 0,
          correctAnswerText: 'Precision-Recall curve (PR-AUC) and F1 / Recall at clinical threshold',
          explanation:
            'Accuracy can be 99% by predicting only the negative class; Precision-Recall metrics directly reflect minority-class detection fidelity.',
          topic: 'Model Evaluation',
          section: 'Section A · Attention & Generalization',
          difficulty: 'easy',
          bloomLevel: 'apply',
          points: 10,
        },
        {
          prompt:
            'A deep network achieves 99.4% training accuracy but only 71.2% validation accuracy. Which combination of interventions directly targets this issue?',
          type: 'mcq',
          options: [
            'Increase weight decay, apply dropout/data augmentation, or gather more diverse training samples',
            'Increase model depth and remove early stopping',
            'Switch from mini-batch SGD to zero regularization',
            'Reduce validation set size to match training loss',
          ],
          correctIndex: 0,
          correctAnswerText:
            'Increase weight decay, apply dropout/data augmentation, or gather more diverse training samples',
          explanation:
            'A wide generalization gap indicates high variance (overfitting), mitigated by regularization, augmentation, and additional training data.',
          topic: 'Regularization & Generalization',
          section: 'Section B · Optimization',
          difficulty: 'medium',
          bloomLevel: 'analyze',
          points: 10,
        },
        {
          prompt:
            'Briefly describe how residual skip connections mitigate degradation in very deep neural networks.',
          type: 'short_answer',
          options: [],
          correctIndex: -1,
          correctAnswerText:
            'Residual skip connections provide an unimpeded identity gradient highway during backpropagation, mitigating vanishing gradients and allowing layers to learn incremental residual refinements rather than full identity mappings.',
          explanation:
            'Skip connections improve gradient flow and make identity mapping trivial to optimize.',
          topic: 'Deep Optimization',
          section: 'Section B · Optimization',
          difficulty: 'medium',
          bloomLevel: 'understand',
          points: 15,
        },
      ],
    },
    {
      exam: {
        title: 'Algorithms, Complexity & Graph Theory',
        subject: 'Algorithms',
        description:
          'Foundational assessment on asymptotic complexity, shortest-path algorithms, dynamic programming, and balanced search trees. [Seeded Demo Exam]',
        durationMinutes: 20,
        passingScore: 65,
        difficulty: 'foundational',
        status: 'published',
        shuffleQuestions: false,
        shuffleOptions: false,
        proctoringEnabled: false,
        negativeMarking: 0,
        resultsPublished: true,
        isDemo: true,
      },
      questions: [
        {
          prompt:
            'What is the worst-case time complexity of Dijkstra shortest-path algorithm using a binary min-heap on a graph with V vertices and E edges?',
          type: 'mcq',
          options: ['O((V + E) log V)', 'O(V^3)', 'O(V + E)', 'O(E log log V)'],
          correctIndex: 0,
          correctAnswerText: 'O((V + E) log V)',
          explanation:
            'Each vertex extraction and edge relaxation takes O(log V) in a binary heap, yielding O((V + E) log V).',
          topic: 'Graph Algorithms',
          section: 'Core Algorithms',
          difficulty: 'easy',
          bloomLevel: 'remember',
          points: 10,
        },
        {
          prompt:
            'Why does standard Dijkstra fail to guarantee shortest paths when a directed graph contains negative edge weights?',
          type: 'mcq',
          options: [
            'Once a vertex is finalized, Dijkstra assumes no future path through unvisited vertices can yield a shorter total distance',
            'Binary heaps cannot store negative floating-point keys',
            'Adjacency lists cannot represent negative edge costs',
            'Bellman-Ford requires acyclic graphs while Dijkstra requires cycles',
          ],
          correctIndex: 0,
          correctAnswerText:
            'Once a vertex is finalized, Dijkstra assumes no future path through unvisited vertices can yield a shorter total distance',
          explanation:
            'Negative edges violate the greedy monotonic distance invariant relied upon when settling the minimum-distance vertex.',
          topic: 'Graph Algorithms',
          section: 'Core Algorithms',
          difficulty: 'medium',
          bloomLevel: 'understand',
          points: 10,
        },
        {
          prompt:
            'Which two properties must an optimization problem exhibit to be solved effectively via dynamic programming?',
          type: 'mcq',
          options: [
            'Optimal substructure and overlapping subproblems',
            'Strict convexity and constant branching factor',
            'Bipartite graph representation and greedy exchangeability',
            'Zero hash collisions and linear recursion depth',
          ],
          correctIndex: 0,
          correctAnswerText: 'Optimal substructure and overlapping subproblems',
          explanation:
            'Dynamic programming avoids redundant computation by memoizing/tabulating overlapping subproblems built from optimal substructure.',
          topic: 'Dynamic Programming',
          section: 'Core Algorithms',
          difficulty: 'easy',
          bloomLevel: 'remember',
          points: 10,
        },
      ],
    },
  ];

  let createdCount = 0;
  for (const spec of starterSpecs) {
    const exam = await createExam(spec.exam, actor);
    await addQuestionsToExam(exam.id, spec.questions, actor, false);
    createdCount += 1;
  }

  // Seed one real reference study material document so Faculty AI Studio and Student Assistant can use it immediately
  await saveStudyMaterial(
    {
      title: 'Distributed Systems Lecture Notes: Raft Consensus & CAP [Demo Material]',
      subject: 'Computer Science',
      fileName: 'Distributed_Systems_Raft_Notes.txt',
      mimeType: 'text/plain',
      sizeBytes: 1850,
      pageCount: 2,
      extractedText:
        'Section 1 - Raft Consensus Protocol: Raft decomposes consensus into leader election, log replication, and safety. Time is divided into arbitrary-length terms numbered with consecutive integers. Each server is in one of three states: leader, follower, or candidate. The Election Restriction ensures that voters deny RequestVote RPCs if the candidate log is less up-to-date than the voter log, guaranteeing Leader Completeness across terms.\n\nSection 2 - Safety & CAP Trade-offs: Raft guarantees the Log Matching Property (if two logs contain an entry with the same index and term, then the logs are identical in all entries up through that index) and State Machine Safety. Under network partitions (CAP theorem), Raft chooses linearizable consistency (CP) over minority-partition availability. Clients retrying timed-out mutating RPCs must attach unique idempotency keys so servers can deduplicate retries safely.',
      chunks: [
        {
          page: 'Section / Page 1',
          excerpt:
            'Raft decomposes consensus into leader election, log replication, and safety. The Election Restriction ensures voters reject outdated candidates, guaranteeing Leader Completeness.',
        },
        {
          page: 'Section / Page 2',
          excerpt:
            'Raft guarantees Log Matching and State Machine Safety. Under network partitions, Raft prioritizes Consistency over Availability (CP) and relies on idempotency keys for safe client retries.',
        },
      ],
      isDemo: true,
    },
    actor
  );

  await createNotification({
    recipientId: 'all',
    recipientRole: 'all',
    title: 'Demo Curriculum Ready',
    message:
      '3 seeded university exams (including multi-select, true/false, fill-in-the-blank, and descriptive items) plus a sample study document have been loaded into Firestore.',
    category: 'announcement',
    actor,
  });

  return createdCount;
}

/**
 * Authorized Demo Reset: removes only records tagged with isDemo === true
 * so real user-authored exams and materials are preserved safely.
 */
export async function resetDemoEnvironment(actor: UserProfile): Promise<{
  deletedExams: number;
  deletedMaterials: number;
}> {
  if (isServerSessionActive()) {
    return demoApiRequest<{ deletedExams: number; deletedMaterials: number }>('/api/v1/demo/reset', {
      method: 'POST',
    });
  }
  try {
    const exams = await listExams(actor.role);
    const demoExams = exams.filter((e) => e.isDemo);
    for (const ex of demoExams) {
      await deleteExam(ex.id, actor);
    }

    const materials = await listStudyMaterials();
    const demoMaterials = materials.filter((m) => m.isDemo);
    for (const mat of demoMaterials) {
      await deleteStudyMaterial(mat.id, actor);
    }

    await recordAuditLog({
      actor,
      action: 'DEMO_RESET',
      targetType: 'system',
      targetId: 'demo_environment',
      summary: `Reset seeded demo environment: removed ${demoExams.length} demo exams and ${demoMaterials.length} demo materials.`,
    });

    return {
      deletedExams: demoExams.length,
      deletedMaterials: demoMaterials.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'demo_environment');
  }
}
