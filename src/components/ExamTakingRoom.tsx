import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Brain,
  CheckCircle2,
  Clock,
  Eraser,
  Flag,
  Maximize2,
  Printer,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import { evaluateAttempt, formatDuration } from '../lib/analytics.ts';
import { groupQuestionsBySection } from '../lib/question-sections.ts';
import {
  createAuthenticatedSocket,
  evaluateAttemptOnServer,
  explainQuestionWithAI,
  generateAdaptivePlanWithAI,
  gradeShortAnswerWithAI,
} from '../lib/api-client.ts';
import { printReportAsPdf } from '../lib/export-reports.ts';
import {
  autosaveExamAttempt,
  listExamQuestions,
  logProctorEvent,
  saveStudyPlan,
  startExamAttempt,
  submitExamAttempt,
} from '../lib/firestore-service.ts';
import type {
  AnswerRecord,
  Exam,
  ExamAttempt,
  ProctorEventType,
  ProctorSeverity,
  Question,
  UserProfile,
} from '../types/examnexus.ts';

interface Props {
  exam: Exam;
  student: UserProfile;
  onExit: (completedAttempt?: ExamAttempt) => void;
}

function isQuestionAnswered(q: Question, a?: AnswerRecord): boolean {
  if (!a) return false;
  if (q.type === 'mcq' || q.type === 'true_false') {
    return typeof a.selectedIndex === 'number' && a.selectedIndex >= 0;
  }
  if (q.type === 'multi_select') {
    return Array.isArray(a.selectedIndices) && a.selectedIndices.length > 0;
  }
  return Boolean(a.textAnswer && a.textAnswer.trim().length > 0);
}

const QUESTION_TYPE_LABELS: Record<Question['type'], string> = {
  mcq: 'Multiple Choice',
  multi_select: 'Multiple Select',
  true_false: 'True / False',
  fill_blank: 'Fill in the Blank',
  short_answer: 'Short Answer',
  descriptive: 'Descriptive Essay',
};

export function ExamTakingRoom({ exam, student, onExit }: Props) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [attempt, setAttempt] = useState<ExamAttempt | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, AnswerRecord>>({});
  const [remainingSeconds, setRemainingSeconds] = useState(exam.durationMinutes * 60);
  const [tabSwitches, setTabSwitches] = useState(0);
  const [integrityEventsCount, setIntegrityEventsCount] = useState(0);
  const [proctorNotices, setProctorNotices] = useState<Array<{ message: string; from: string }>>(
    []
  );
  const [socketConnected, setSocketConnected] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [pendingOfflineSync, setPendingOfflineSync] = useState(false);

  const [saving, setSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [completedAttempt, setCompletedAttempt] = useState<ExamAttempt | null>(null);

  // Post-exam AI tutor & adaptive plan state
  const [aiExplanations, setAiExplanations] = useState<Record<string, string>>({});
  const [explainingId, setExplainingId] = useState<string | null>(null);
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [planStatus, setPlanStatus] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const startTimeRef = useRef<number>(Date.now());
  const submittedRef = useRef<boolean>(false);
  const attemptIdRef = useRef<string | null>(null);
  const answersRef = useRef(answers);
  const tabSwitchesRef = useRef(tabSwitches);
  const integrityRef = useRef(integrityEventsCount);
  const remainingRef = useRef(remainingSeconds);

  answersRef.current = answers;
  tabSwitchesRef.current = tabSwitches;
  integrityRef.current = integrityEventsCount;
  remainingRef.current = remainingSeconds;
  if (attempt?.id) {
    attemptIdRef.current = attempt.id;
  }

  const answeredCount = useMemo(() => {
    return questions.filter((q) => isQuestionAnswered(q, answers[q.id])).length;
  }, [questions, answers]);

  const sections = useMemo(() => {
    const grouped = groupQuestionsBySection(questions, false);
    return grouped.sections.map((s) => ({
      title: s.title,
      shortLabel: s.shortLabel,
      indices: s.indices,
    }));
  }, [questions]);

  const emitProctorEvent = useCallback(
    async (
      eventType: ProctorEventType,
      severity: ProctorSeverity,
      details: string,
      activeAttemptId?: string
    ) => {
      const attId = activeAttemptId || attemptIdRef.current;
      if (!attId || submittedRef.current) return;

      if (eventType === 'tab_switch') {
        setTabSwitches((prev) => prev + 1);
      }
      if (severity === 'warning' || severity === 'critical') {
        setIntegrityEventsCount((prev) => prev + 1);
      }

      socketRef.current?.emit('exam:integrity_event', { eventType, severity, details });

      try {
        await logProctorEvent({
          attemptId: attId,
          examId: exam.id,
          studentId: student.uid,
          studentName: student.displayName,
          eventType,
          severity,
          details,
        });
      } catch (err) {
        console.error('Failed to persist proctor event:', err);
      }
    },
    [exam.id, student.displayName, student.uid]
  );

  // Persist local backup of answers for offline resilience
  useEffect(() => {
    if (!attempt || completedAttempt) return;
    try {
      localStorage.setItem(`examnexus_draft_${attempt.id}`, JSON.stringify(answers));
    } catch {
      // Ignore quota issues
    }
  }, [attempt, answers, completedAttempt]);

  // Periodic Firestore Autosave with offline fallback
  const persistAutosave = useCallback(async () => {
    if (!attempt || submittedRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setPendingOfflineSync(true);
      return;
    }
    setSaving(true);
    try {
      const elapsed = Math.round((Date.now() - startTimeRef.current) / 1000);
      await autosaveExamAttempt(attempt.id, {
        answers: answersRef.current,
        timeSpentSeconds: elapsed,
        integrityEventsCount: integrityRef.current,
        tabSwitches: tabSwitchesRef.current,
      });
      setPendingOfflineSync(false);
      setLastSavedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    } catch (err) {
      setPendingOfflineSync(true);
      console.error('Autosave failed:', err);
    } finally {
      setSaving(false);
    }
  }, [attempt]);

  // Monitor browser online/offline reconnection
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void persistAutosave();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setPendingOfflineSync(true);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [persistAutosave]);

  // Boot exam questions, attempt record, and non-blocking Socket.IO proctor session (runs once per exam.id + student.uid)
  useEffect(() => {
    let active = true;

    async function initSession() {
      try {
        setLoading(true);
        setLoadError(null);
        const fetchedQuestions = await listExamQuestions(exam.id);
        if (!active) return;
        if (fetchedQuestions.length === 0) {
          setLoadError('This examination does not have any published questions yet.');
          setLoading(false);
          return;
        }

        const ordered = groupQuestionsBySection(
          fetchedQuestions,
          Boolean(exam.shuffleQuestions)
        ).ordered;

        const createdAttempt = await startExamAttempt(exam, student);
        if (!active) return;

        attemptIdRef.current = createdAttempt.id;
        setQuestions(ordered);
        setAttempt(createdAttempt);
        startTimeRef.current = Date.now();
        setLoading(false);

        // Connect Socket.IO proctoring in background without blocking the exam UI
        void (async () => {
          try {
            const sock = await createAuthenticatedSocket();
            if (!active) {
              sock.disconnect();
              return;
            }
            socketRef.current = sock;
            sock.on('connect', () => {
              setSocketConnected(true);
              sock.emit('exam:session_start', {
                attemptId: createdAttempt.id,
                examId: exam.id,
                examTitle: exam.title,
                studentName: student.displayName,
                totalQuestions: ordered.length,
                remainingSeconds: exam.durationMinutes * 60,
              });
            });
            sock.on('disconnect', () => setSocketConnected(false));
            sock.on('exam:proctor_notice', (notice: { message: string; from: string }) => {
              setProctorNotices((prev) => [notice, ...prev].slice(0, 5));
            });
          } catch (sockErr) {
            console.error('Socket.IO proctoring connection unavailable:', sockErr);
          }
        })();

        if (exam.proctoringEnabled) {
          void emitProctorEvent(
            'session_started',
            'info',
            `Started proctored examination "${exam.title}".`,
            createdAttempt.id
          );
        }
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to start examination session.');
        setLoading(false);
      }
    }

    void initSession();

    return () => {
      active = false;
      socketRef.current?.emit('exam:session_end');
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam.id, student.uid]);

  const handleFinalSubmit = useCallback(async () => {
    if (!attempt || submittedRef.current) return;
    submittedRef.current = true;
    setSubmitting(true);
    setConfirmSubmitOpen(false);
    setSubmitNotice(null);

    try {
      const elapsed = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000));
      const shortAnswerGrades: Record<string, { earnedPoints: number; feedback: string }> = {};

      let usedFallbackRubric = false;
      const writtenItems = questions.filter(
        (q) => q.type === 'short_answer' || q.type === 'descriptive'
      );
      for (const q of writtenItems) {
        const respText = answersRef.current[q.id]?.textAnswer || '';
        if (!respText.trim()) continue;
        try {
          const grade = await gradeShortAnswerWithAI({
            questionPrompt: q.prompt,
            referenceAnswer: q.correctAnswerText || q.explanation || q.prompt,
            studentAnswer: respText,
            maxPoints: q.points,
          });
          shortAnswerGrades[q.id] = grade;
        } catch {
          usedFallbackRubric = true;
        }
      }

      // Server-authoritative evaluation with resilient deterministic fallback
      let result;
      try {
        result = await evaluateAttemptOnServer({
          questions,
          answers: answersRef.current,
          passingScore: exam.passingScore,
          negativeMarking: exam.negativeMarking || 0,
          shortAnswerGrades:
            Object.keys(shortAnswerGrades).length > 0 ? shortAnswerGrades : undefined,
        });
      } catch {
        result = evaluateAttempt(
          questions,
          answersRef.current,
          exam.passingScore,
          Object.keys(shortAnswerGrades).length > 0 ? shortAnswerGrades : undefined,
          exam.negativeMarking || 0
        );
      }

      const adaptiveSummary =
        result.weakTopics.length > 0
          ? `Focus recommended on: ${result.weakTopics.join(', ')}. Strongest mastery in: ${result.strongTopics.join(', ') || 'developing across all topics'}.`
          : `Strong mastery demonstrated across evaluated topics (${result.percentage}%).`;

      await submitExamAttempt(attempt.id, {
        answers: result.gradedAnswers,
        timeSpentSeconds: elapsed,
        score: result.score,
        maxScore: result.maxScore,
        percentage: result.percentage,
        passed: result.passed,
        topicScores: result.topicScores,
        integrityEventsCount: integrityRef.current,
        tabSwitches: tabSwitchesRef.current,
        adaptiveSummary,
        manualReviewPending: result.manualReviewPending,
      });

      try {
        localStorage.removeItem(`examnexus_draft_${attempt.id}`);
      } catch {
        // Ignore
      }

      if (exam.proctoringEnabled) {
        await logProctorEvent({
          attemptId: attempt.id,
          examId: exam.id,
          studentId: student.uid,
          studentName: student.displayName,
          eventType: 'session_submitted',
          severity: 'info',
          details: `Submitted examination with score ${result.percentage}%.`,
        });
      }

      socketRef.current?.emit('exam:session_end');
      socketRef.current?.disconnect();
      socketRef.current = null;

      if (result.manualReviewPending) {
        setSubmitNotice(
          'Your descriptive responses have received a provisional score and are queued for final faculty evaluation.'
        );
      } else if (usedFallbackRubric) {
        setSubmitNotice(
          'Written responses were evaluated with deterministic keyword rubric scoring because GEMINI_API_KEY is not configured yet.'
        );
      }

      const finished: ExamAttempt = {
        ...attempt,
        status: result.manualReviewPending ? 'submitted' : 'graded',
        answers: result.gradedAnswers,
        timeSpentSeconds: elapsed,
        score: result.score,
        maxScore: result.maxScore,
        percentage: result.percentage,
        passed: result.passed,
        topicScores: result.topicScores,
        integrityEventsCount: integrityRef.current,
        tabSwitches: tabSwitchesRef.current,
        adaptiveSummary,
        manualReviewPending: result.manualReviewPending,
      };
      setCompletedAttempt(finished);
    } catch (err) {
      submittedRef.current = false;
      setSubmitNotice(
        err instanceof Error ? err.message : 'Failed to submit examination. Please retry.'
      );
    } finally {
      setSubmitting(false);
    }
  }, [attempt, exam, questions, student.displayName, student.uid]);

  // Countdown Timer & Socket.IO Heartbeat
  useEffect(() => {
    if (loading || !attempt || completedAttempt) return;

    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          void handleFinalSubmit();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    const heartbeat = window.setInterval(() => {
      socketRef.current?.emit('exam:heartbeat', {
        answeredCount,
        remainingSeconds: remainingRef.current,
      });
    }, 5000);

    return () => {
      window.clearInterval(timer);
      window.clearInterval(heartbeat);
    };
  }, [loading, attempt, completedAttempt, answeredCount, handleFinalSubmit]);

  useEffect(() => {
    if (loading || !attempt || completedAttempt) return;
    const interval = window.setInterval(() => {
      void persistAutosave();
    }, 15000);
    return () => window.clearInterval(interval);
  }, [loading, attempt, completedAttempt, persistAutosave]);

  // Proctoring Visibility / Blur / Copy Detection
  useEffect(() => {
    if (!exam.proctoringEnabled || loading || !attempt || completedAttempt) return;

    const onVisibilityChange = () => {
      if (document.hidden) {
        void emitProctorEvent(
          'tab_switch',
          'warning',
          'Student switched browser tab or minimized exam window.'
        );
      }
    };

    const onWindowBlur = () => {
      void emitProctorEvent('window_blur', 'warning', 'Exam window lost focus.');
    };

    const onCopy = (e: ClipboardEvent) => {
      e.preventDefault();
      void emitProctorEvent(
        'copy_attempt',
        'critical',
        'Blocked clipboard copy attempt during proctored session.'
      );
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('copy', onCopy);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('copy', onCopy);
    };
  }, [exam.proctoringEnabled, loading, attempt, completedAttempt, emitProctorEvent]);

  const requestFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen may be restricted in embedded preview
    }
  };

  const handleClearCurrentResponse = (questionId: string) => {
    setAnswers((prev) => {
      const existing = prev[questionId];
      if (!existing) return prev;
      return {
        ...prev,
        [questionId]: {
          flagged: existing.flagged,
        },
      };
    });
  };

  const handleExplainQuestion = async (q: Question) => {
    if (!completedAttempt) return;
    setExplainingId(q.id);
    setAiError(null);
    try {
      const ans = completedAttempt.answers[q.id];
      const studentAnsText =
        q.type === 'mcq' || q.type === 'true_false'
          ? typeof ans?.selectedIndex === 'number'
            ? q.options[ans.selectedIndex] || 'Unanswered'
            : 'Unanswered'
          : q.type === 'multi_select'
            ? (ans?.selectedIndices || []).map((i) => q.options[i]).join('; ') || 'Unanswered'
            : ans?.textAnswer || 'Unanswered';
      const correctAnsText =
        q.type === 'mcq' || q.type === 'true_false'
          ? q.options[q.correctIndex] || q.correctAnswerText
          : q.correctAnswerText;

      const res = await explainQuestionWithAI({
        prompt: q.prompt,
        options: q.options,
        correctAnswer: correctAnsText,
        studentAnswer: studentAnsText,
        topic: q.topic,
      });
      setAiExplanations((prev) => ({ ...prev, [q.id]: res.explanation }));
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to fetch AI explanation.');
    } finally {
      setExplainingId(null);
    }
  };

  const handleGenerateStudyPlan = async () => {
    if (!completedAttempt) return;
    setGeneratingPlan(true);
    setAiError(null);
    setPlanStatus(null);

    try {
      const weakTopics = Object.entries(completedAttempt.topicScores)
        .filter(([, s]) => s.accuracy < 70)
        .map(([t]) => t);
      const strongTopics = Object.entries(completedAttempt.topicScores)
        .filter(([, s]) => s.accuracy >= 80)
        .map(([t]) => t);

      const aiPlan = await generateAdaptivePlanWithAI({
        studentName: student.displayName,
        examTitle: exam.title,
        percentage: completedAttempt.percentage,
        weakTopics,
        strongTopics,
        topicScores: completedAttempt.topicScores,
      });

      await saveStudyPlan({
        studentId: student.uid,
        examId: exam.id,
        examTitle: exam.title,
        summary: aiPlan.summary,
        weakTopics,
        strongTopics,
        recommendations: aiPlan.recommendations,
        targetScore: aiPlan.targetScore,
      });

      setPlanStatus('Adaptive study plan and checklist saved to your Student Portal.');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate adaptive plan.');
    } finally {
      setGeneratingPlan(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen liquid-canvas flex items-center justify-center p-6">
        <div className="liquid-glass rounded-2xl p-8 max-w-md w-full text-center space-y-3">
          <div className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin mx-auto" />
          <h2 className="font-display text-lg font-semibold text-white">
            Initializing Examination Session
          </h2>
          <p className="text-sm text-slate-400">
            Loading question bank, synchronizing attempt state, and establishing live proctoring
            channel.
          </p>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen liquid-canvas flex items-center justify-center p-6">
        <div className="liquid-glass rounded-2xl p-8 max-w-md w-full space-y-5">
          <div className="flex items-center gap-3 text-amber-300">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h2 className="font-display text-lg font-semibold text-white">Cannot Launch Exam</h2>
          </div>
          <p className="text-sm text-slate-300">{loadError}</p>
          <button
            type="button"
            onClick={() => onExit()}
            className="liquid-btn-secondary px-4 py-2 rounded-xl text-sm font-medium text-white cursor-pointer"
          >
            Return to Portal
          </button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // Post-Exam Diagnostic Review View
  // =========================================================================
  if (completedAttempt) {
    const showKeyDetails = exam.resultsPublished !== false;

    return (
      <div className="min-h-screen liquid-canvas text-slate-100">
        <header className="sticky top-0 z-20 border-b border-white/[0.08] liquid-chrome">
          <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-slate-400 truncate">Examination Report</p>
              <h1 className="font-display text-base font-semibold text-white truncate">
                {exam.title}
              </h1>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  printReportAsPdf({
                    title: `${exam.title} — Student Scorecard`,
                    subtitle: `${student.displayName} · ${exam.subject}`,
                    kpis: [
                      { label: 'Score', value: `${completedAttempt.percentage}%` },
                      {
                        label: 'Points',
                        value: `${completedAttempt.score}/${completedAttempt.maxScore}`,
                      },
                      { label: 'Outcome', value: completedAttempt.passed ? 'Passed' : 'Below Target' },
                      { label: 'Duration', value: formatDuration(completedAttempt.timeSpentSeconds) },
                    ],
                    attempts: [completedAttempt],
                  })
                }
                className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-slate-200 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print PDF
              </button>
              <button
                type="button"
                onClick={() => onExit(completedAttempt)}
                className="liquid-btn-primary px-4 py-2 rounded-xl text-sm font-medium text-white whitespace-nowrap cursor-pointer"
              >
                Return to Portal
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-5xl mx-auto px-6 py-8 space-y-8">
          {submitNotice && (
            <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              {submitNotice}
            </div>
          )}

          {/* Result Summary Banner */}
          <section className="liquid-glass rounded-2xl p-7 grid grid-cols-1 md:grid-cols-4 gap-6 items-center">
            <div className="md:col-span-2 space-y-2">
              <p className="text-xs text-slate-400">
                {exam.subject} · Passing Threshold {exam.passingScore}%
                {exam.negativeMarking ? ` · Negative Marking -${exam.negativeMarking}x` : ''}
              </p>
              <div className="flex items-baseline gap-3">
                <span className="font-mono text-4xl font-bold text-white tabular-nums">
                  {completedAttempt.percentage}%
                </span>
                <span
                  className={`text-sm font-semibold ${
                    completedAttempt.passed ? 'text-emerald-300' : 'text-amber-300'
                  }`}
                >
                  {completedAttempt.passed ? 'Passed' : 'Below Threshold'}
                </span>
              </div>
              <p className="text-sm text-slate-300">{completedAttempt.adaptiveSummary}</p>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-slate-400">Points Earned</p>
              <p className="font-mono text-xl font-semibold text-white tabular-nums">
                {completedAttempt.score} / {completedAttempt.maxScore}
              </p>
              <p className="text-xs text-slate-400 tabular-nums">
                Duration {formatDuration(completedAttempt.timeSpentSeconds)}
              </p>
            </div>

            <div className="space-y-3">
              <button
                type="button"
                onClick={handleGenerateStudyPlan}
                disabled={generatingPlan}
                className="liquid-btn-primary w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-white whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <Brain className="w-4 h-4" />
                {generatingPlan ? 'Building Plan...' : 'Generate AI Study Plan'}
              </button>
              {planStatus && <p className="text-xs text-emerald-300">{planStatus}</p>}
            </div>
          </section>

          {aiError && (
            <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              {aiError}
            </div>
          )}

          {!showKeyDetails ? (
            <div className="liquid-glass rounded-2xl p-8 text-center space-y-2">
              <ShieldCheck className="w-7 h-7 text-cyan-300 mx-auto" />
              <h3 className="font-display text-base font-semibold text-white">
                Detailed Answer Key Pending Faculty Release
              </h3>
              <p className="text-sm text-slate-400 max-w-lg mx-auto">
                Your attempt has been recorded and scored. Faculty have configured this examination
                to withhold question-by-question answer keys until results are officially published.
              </p>
            </div>
          ) : (
            <section className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-lg font-semibold text-white">
                  Sectioned Answer Key &amp; Review
                </h2>
                <span className="text-xs text-slate-400">
                  Organized separately into MCQ, Objective, Short Answer &amp; Descriptive sections
                </span>
              </div>
              {sections.map((sec) => (
                <div key={sec.title} className="space-y-3">
                  <div className="px-1 pt-1 border-b border-white/[0.08] pb-2 flex items-center justify-between">
                    <h3 className="font-display text-sm font-semibold text-cyan-300">
                      {sec.title}
                    </h3>
                    <span className="font-mono text-xs text-slate-400">
                      {sec.indices.length} question{sec.indices.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  {sec.indices.map((idx) => {
                    const q = questions[idx];
                    const ans = completedAttempt.answers[q.id];
                    const earned = ans?.earnedPoints ?? 0;
                    const isFull = earned >= q.points;
                    const resolvedKeyAnswer =
                      q.correctAnswerText ||
                      (q.type === 'multi_select'
                        ? (q.correctIndices || []).map((i) => q.options[i]).filter(Boolean).join('; ')
                        : q.options[q.correctIndex] || '');
                    return (
                      <div key={q.id} className="liquid-glass rounded-2xl p-6 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="text-xs text-slate-400">
                            Question {idx + 1} · {QUESTION_TYPE_LABELS[q.type]} · {q.topic} ·{' '}
                            <span className="capitalize">{q.difficulty}</span>
                            {q.sourceDocument ? ` · Source: ${q.sourceDocument}` : ''}
                            {q.sourcePage ? ` · ${q.sourcePage}` : ''}
                          </div>
                          <div
                            className={`font-mono text-xs font-semibold tabular-nums ${
                              isFull
                                ? 'text-emerald-300'
                                : earned < 0
                                  ? 'text-rose-300'
                                  : 'text-amber-300'
                            }`}
                          >
                            {earned} / {q.points} pts
                          </div>
                        </div>

                        <p className="text-base text-white leading-relaxed">{q.prompt}</p>

                        {q.type === 'mcq' || q.type === 'true_false' || q.type === 'multi_select' ? (
                          <div className="space-y-2">
                            {q.options.map((opt, optIdx) => {
                              const isSelected =
                                q.type === 'multi_select'
                                  ? (ans?.selectedIndices || []).includes(optIdx)
                                  : ans?.selectedIndex === optIdx;
                              const isCorrect =
                                q.type === 'multi_select'
                                  ? (q.correctIndices || [q.correctIndex]).includes(optIdx)
                                  : q.correctIndex === optIdx;
                              return (
                                <div
                                  key={optIdx}
                                  className={`rounded-xl px-4 py-3 text-sm border flex items-center justify-between gap-3 ${
                                    isCorrect
                                      ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100'
                                      : isSelected
                                        ? 'border-rose-400/40 bg-rose-500/10 text-rose-100'
                                        : 'border-white/[0.07] bg-white/[0.02] text-slate-300'
                                  }`}
                                >
                                  <span>{opt}</span>
                                  <span className="text-xs shrink-0">
                                    {isCorrect && isSelected
                                      ? 'Correct · Selected'
                                      : isCorrect
                                        ? `Correct Answer${q.sourcePage ? ` (${q.sourcePage})` : ''}`
                                        : isSelected
                                          ? 'Your Selection'
                                          : ''}
                                  </span>
                                </div>
                              );
                            })}
                            {resolvedKeyAnswer && (
                              <div className="rounded-xl border border-cyan-400/20 bg-cyan-500/5 px-4 py-2.5 text-xs text-cyan-200">
                                <strong>
                                  Answer{q.sourcePage ? ` (${q.sourcePage})` : ''}:
                                </strong>{' '}
                                {resolvedKeyAnswer}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-1">
                              <p className="text-xs text-slate-400">Your Response</p>
                              <p className="text-slate-100 whitespace-pre-wrap">
                                {ans?.textAnswer?.trim() || 'No response submitted.'}
                              </p>
                            </div>
                            <div className="rounded-xl border border-cyan-400/20 bg-cyan-500/5 p-4 space-y-1">
                              <p className="text-xs text-cyan-300">
                                Reference Answer / Rubric{q.sourcePage ? ` (${q.sourcePage})` : ''}
                              </p>
                              <p className="text-slate-200">{resolvedKeyAnswer}</p>
                            </div>
                          </div>
                        )}

                        {ans?.feedback && (
                          <p className="text-xs text-slate-300 border-t border-white/[0.07] pt-3">
                            <strong className="text-slate-100">Grader Note:</strong> {ans.feedback}
                          </p>
                        )}

                        {q.explanation && (
                          <p className="text-xs text-slate-400">
                            <strong className="text-slate-200">
                              Reference Explanation{q.sourcePage ? ` (${q.sourcePage})` : ''}:
                            </strong>{' '}
                            {q.explanation}
                          </p>
                        )}

                        <div className="pt-1 flex items-center justify-between gap-4">
                          <button
                            type="button"
                            onClick={() => handleExplainQuestion(q)}
                            disabled={explainingId === q.id}
                            className="liquid-btn-secondary inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium text-cyan-200 cursor-pointer disabled:opacity-60"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            {explainingId === q.id
                              ? 'Generating Tutor Note...'
                              : 'Ask AI Tutor to Explain'}
                          </button>
                        </div>

                        {aiExplanations[q.id] && (
                          <div className="rounded-xl border border-violet-400/25 bg-violet-500/10 p-4 text-sm text-slate-100 leading-relaxed">
                            <p className="text-xs font-semibold text-violet-300 mb-1">
                              AI Tutor Explanation
                            </p>
                            {aiExplanations[q.id]}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </section>
          )}
        </main>
      </div>
    );
  }

  // =========================================================================
  // Active Examination Workspace
  // =========================================================================
  const activeQuestion = questions[currentIndex];
  const currentAnswer = activeQuestion ? answers[activeQuestion.id] || {} : {};
  const isTimeWarning = remainingSeconds <= 300 && remainingSeconds > 60;
  const isTimeCritical = remainingSeconds <= 60;

  return (
    <div className="min-h-screen liquid-canvas text-slate-100 flex flex-col">
      {/* Exam Top Bar */}
      <header className="sticky top-0 z-20 border-b border-white/[0.09] liquid-chrome">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-semibold text-white truncate">
              {exam.title}
            </h1>
            <p className="text-xs text-slate-400 truncate">
              {exam.subject} · {answeredCount}/{questions.length} Answered
              {lastSavedAt ? ` · Saved ${lastSavedAt}` : ''}
              {exam.negativeMarking ? ` · Negative Marking -${exam.negativeMarking}x` : ''}
            </p>
          </div>

          <div className="flex items-center gap-3 sm:gap-5 shrink-0">
            {exam.proctoringEnabled && (
              <div className="hidden md:flex items-center gap-2 text-xs text-slate-300">
                <span
                  className={`w-2 h-2 rounded-full ${
                    socketConnected ? 'bg-cyan-400' : 'bg-amber-400'
                  }`}
                />
                <span>{socketConnected ? 'Proctored Live' : 'Proctoring Local'}</span>
              </div>
            )}

            <div
              className={`font-mono text-sm sm:text-base font-semibold tabular-nums flex items-center gap-2 px-3 py-1.5 rounded-xl border ${
                isTimeCritical
                  ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                  : isTimeWarning
                    ? 'border-amber-400/40 bg-amber-500/10 text-amber-200'
                    : 'border-white/[0.1] bg-white/[0.04] text-white'
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" />
              {formatDuration(remainingSeconds)}
            </div>

            <button
              type="button"
              onClick={requestFullscreen}
              title="Enter Fullscreen"
              className="hidden sm:inline-flex liquid-btn-secondary p-2 rounded-xl text-slate-300 cursor-pointer"
            >
              <Maximize2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              disabled={submitting}
              className="liquid-btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-white whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              Submit Exam
            </button>
          </div>
        </div>
      </header>

      {/* Offline / Reconnection Sync Banner */}
      {(!isOnline || pendingOfflineSync) && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4">
          <div className="rounded-xl border border-amber-400/40 bg-amber-500/12 px-4 py-3 flex items-center justify-between gap-4 text-sm text-amber-200">
            <div className="flex items-center gap-2.5">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                {!isOnline
                  ? 'Connection lost — answers are safely buffered locally and will sync automatically upon reconnection.'
                  : 'Reconnected — syncing buffered responses to Firestore...'}
              </span>
            </div>
            {isOnline && (
              <button
                type="button"
                onClick={() => void persistAutosave()}
                className="text-xs underline shrink-0 cursor-pointer"
              >
                Sync Now
              </button>
            )}
          </div>
        </div>
      )}

      {/* Live Proctor Notices */}
      {proctorNotices.length > 0 && (
        <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4">
          <div className="rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-4 py-3 flex items-center justify-between gap-4 text-sm text-cyan-100">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-4 h-4 text-cyan-300 shrink-0" />
              <span>
                <strong>{proctorNotices[0].from}:</strong> {proctorNotices[0].message}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setProctorNotices((prev) => prev.slice(1))}
              className="text-cyan-200 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Split Exam Stage */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Question Canvas */}
        {activeQuestion && (
          <section className="lg:col-span-8 liquid-glass rounded-2xl p-6 sm:p-8 space-y-6">
            {/* Separate Format Section Navigation Strip (MCQ | Objective | Short | Brief/Long) */}
            {sections.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-white/[0.08]">
                {sections.map((sec) => {
                  const isCurrentSection = sec.indices.includes(currentIndex);
                  const answeredInSection = sec.indices.filter((i) =>
                    isQuestionAnswered(questions[i], answers[questions[i]?.id])
                  ).length;
                  return (
                    <button
                      key={sec.title}
                      type="button"
                      onClick={() => setCurrentIndex(sec.indices[0])}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                        isCurrentSection
                          ? 'border-cyan-400 bg-cyan-500/20 text-white font-semibold'
                          : 'border-white/[0.1] bg-white/[0.03] text-slate-300 hover:text-white'
                      }`}
                    >
                      {sec.shortLabel}{' '}
                      <span className="font-mono text-[11px] opacity-80">
                        ({answeredInSection}/{sec.indices.length})
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.08]">
              <div className="text-xs text-slate-400">
                {activeQuestion.section ? `${activeQuestion.section} · ` : ''}
                Question {currentIndex + 1} of {questions.length} ·{' '}
                {QUESTION_TYPE_LABELS[activeQuestion.type]} · {activeQuestion.topic} ·{' '}
                <span className="font-mono text-slate-200 tabular-nums">
                  {activeQuestion.points} pts
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleClearCurrentResponse(activeQuestion.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  Clear Response
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setAnswers((prev) => ({
                      ...prev,
                      [activeQuestion.id]: {
                        ...prev[activeQuestion.id],
                        flagged: !prev[activeQuestion.id]?.flagged,
                      },
                    }))
                  }
                  className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                    currentAnswer.flagged
                      ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                      : 'border-white/[0.1] bg-white/[0.03] text-slate-300 hover:text-white'
                  }`}
                >
                  <Flag className="w-3.5 h-3.5" />
                  {currentAnswer.flagged ? 'Flagged' : 'Flag for Review'}
                </button>
              </div>
            </div>

            <h2 className="text-lg sm:text-xl font-medium text-white leading-relaxed">
              {activeQuestion.prompt}
            </h2>

            {/* Question Input Renderer for all 6 Types */}
            {(activeQuestion.type === 'mcq' || activeQuestion.type === 'true_false') && (
              <div
                className={
                  activeQuestion.type === 'true_false'
                    ? 'grid grid-cols-1 sm:grid-cols-2 gap-3'
                    : 'space-y-3'
                }
              >
                {activeQuestion.options.map((option, optIdx) => {
                  const selected = currentAnswer.selectedIndex === optIdx;
                  const letter = String.fromCharCode(65 + optIdx);
                  return (
                    <button
                      key={optIdx}
                      type="button"
                      onClick={() =>
                        setAnswers((prev) => ({
                          ...prev,
                          [activeQuestion.id]: {
                            ...prev[activeQuestion.id],
                            selectedIndex: optIdx,
                          },
                        }))
                      }
                      className={`w-full text-left rounded-xl p-4 border transition-all flex items-start gap-4 cursor-pointer ${
                        selected
                          ? 'border-cyan-400/70 bg-cyan-500/12 text-white shadow-[0_0_0_1px_rgba(34,211,238,0.3)]'
                          : 'border-white/[0.09] bg-white/[0.025] text-slate-200 hover:bg-white/[0.05] hover:border-white/[0.18]'
                      }`}
                    >
                      <span
                        className={`font-mono text-xs font-semibold w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                          selected
                            ? 'border-cyan-300 bg-cyan-400/20 text-cyan-200'
                            : 'border-white/[0.14] text-slate-400'
                        }`}
                      >
                        {letter}
                      </span>
                      <span className="text-sm sm:text-base leading-relaxed pt-0.5">{option}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activeQuestion.type === 'multi_select' && (
              <div className="space-y-3">
                <p className="text-xs text-cyan-300">
                  Select all options that apply. Partial credit is computed proportionally.
                </p>
                {activeQuestion.options.map((option, optIdx) => {
                  const selectedArr = currentAnswer.selectedIndices || [];
                  const checked = selectedArr.includes(optIdx);
                  return (
                    <button
                      key={optIdx}
                      type="button"
                      onClick={() =>
                        setAnswers((prev) => {
                          const existingArr = prev[activeQuestion.id]?.selectedIndices || [];
                          const nextArr = existingArr.includes(optIdx)
                            ? existingArr.filter((i) => i !== optIdx)
                            : [...existingArr, optIdx].sort((a, b) => a - b);
                          return {
                            ...prev,
                            [activeQuestion.id]: {
                              ...prev[activeQuestion.id],
                              selectedIndices: nextArr,
                            },
                          };
                        })
                      }
                      className={`w-full text-left rounded-xl p-4 border transition-all flex items-start gap-4 cursor-pointer ${
                        checked
                          ? 'border-violet-400/70 bg-violet-500/15 text-white'
                          : 'border-white/[0.09] bg-white/[0.025] text-slate-200 hover:bg-white/[0.05]'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 mt-0.5 rounded border flex items-center justify-center shrink-0 text-xs font-bold ${
                          checked
                            ? 'border-violet-300 bg-violet-500 text-white'
                            : 'border-white/[0.22]'
                        }`}
                      >
                        {checked ? '✓' : ''}
                      </span>
                      <span className="text-sm sm:text-base leading-relaxed">{option}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {activeQuestion.type === 'fill_blank' && (
              <div className="space-y-2">
                <label
                  htmlFor="fill-blank-input"
                  className="block text-xs font-medium text-slate-300"
                >
                  Enter the Exact Term or Value
                </label>
                <input
                  id="fill-blank-input"
                  type="text"
                  maxLength={200}
                  value={currentAnswer.textAnswer || ''}
                  onChange={(e) =>
                    setAnswers((prev) => ({
                      ...prev,
                      [activeQuestion.id]: {
                        ...prev[activeQuestion.id],
                        textAnswer: e.target.value,
                      },
                    }))
                  }
                  placeholder="Type the missing term..."
                  className="liquid-input w-full rounded-xl px-4 py-3 text-base font-mono"
                />
                <p className="text-xs text-slate-400">
                  Case-insensitive exact match evaluation.
                </p>
              </div>
            )}

            {(activeQuestion.type === 'short_answer' || activeQuestion.type === 'descriptive') && (
              <div className="space-y-2">
                <label
                  htmlFor="written-answer-input"
                  className="block text-xs font-medium text-slate-300"
                >
                  {activeQuestion.type === 'descriptive'
                    ? 'Extended Descriptive Response (Reviewed by Faculty)'
                    : 'Structured Short-Answer Response'}
                </label>
                <textarea
                  id="written-answer-input"
                  rows={activeQuestion.type === 'descriptive' ? 10 : 6}
                  maxLength={activeQuestion.type === 'descriptive' ? 4000 : 2500}
                  value={currentAnswer.textAnswer || ''}
                  onChange={(e) =>
                    setAnswers((prev) => ({
                      ...prev,
                      [activeQuestion.id]: {
                        ...prev[activeQuestion.id],
                        textAnswer: e.target.value,
                      },
                    }))
                  }
                  placeholder="Write a clear, structured technical explanation..."
                  className="liquid-input w-full rounded-xl p-4 text-sm leading-relaxed resize-y"
                />
                <div className="flex justify-between text-xs text-slate-400 tabular-nums">
                  <span>
                    {activeQuestion.type === 'descriptive'
                      ? 'Provisional rubric estimate + faculty manual grading queue'
                      : 'Evaluated against faculty rubric upon submission'}
                  </span>
                  <span>
                    {(currentAnswer.textAnswer || '').trim().split(/\s+/).filter(Boolean).length}{' '}
                    words · {(currentAnswer.textAnswer || '').length} chars
                  </span>
                </div>
              </div>
            )}

            {/* Navigation Footer */}
            <div className="pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                disabled={currentIndex === 0}
                className="liquid-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Previous
              </button>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void persistAutosave()}
                  disabled={saving}
                  className="liquid-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-slate-200 cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  {saving ? 'Saving...' : 'Save Progress'}
                </button>

                {currentIndex < questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
                    className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium text-white cursor-pointer"
                  >
                    Next
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(true)}
                    className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                  >
                    Review &amp; Submit
                    <CheckCircle2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Right Section-Grouped Question Navigator & Integrity Summary */}
        <aside className="lg:col-span-4 space-y-5">
          <div className="liquid-glass rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-white">Question Palette</h3>
              <span className="font-mono text-xs text-cyan-300 tabular-nums">
                {answeredCount}/{questions.length}
              </span>
            </div>

            <div className="space-y-4">
              {sections.map((sec) => (
                <div key={sec.title} className="space-y-2">
                  <p className="text-[11px] font-semibold text-cyan-300">{sec.title}</p>
                  <div className="grid grid-cols-5 gap-2">
                    {sec.indices.map((idx) => {
                      const q = questions[idx];
                      const a = answers[q.id];
                      const isAnswered = isQuestionAnswered(q, a);
                      const isFlagged = Boolean(a?.flagged);
                      const isCurrent = idx === currentIndex;

                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setCurrentIndex(idx)}
                          className={`h-10 rounded-xl font-mono text-xs font-semibold tabular-nums border transition-all relative cursor-pointer ${
                            isCurrent
                              ? 'border-cyan-300 bg-cyan-400/20 text-white'
                              : isAnswered
                                ? 'border-blue-400/40 bg-blue-500/15 text-blue-100'
                                : 'border-white/[0.09] bg-white/[0.03] text-slate-400 hover:text-white'
                          }`}
                        >
                          {idx + 1}
                          {isFlagged && (
                            <span
                              aria-label="Flagged"
                              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-white/[0.08] flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-400">
              <span>Current: Cyan border</span>
              <span>Answered: Blue fill</span>
              <span>Flagged: Amber mark</span>
            </div>
          </div>

          {exam.proctoringEnabled && (
            <div className="liquid-glass rounded-2xl p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldCheck className="w-4 h-4 text-cyan-300" />
                <span>Integrity Monitoring Active</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Tab switching, window focus loss, and clipboard copy actions are logged in real time
                to your attempt record. This provides reasonable integrity telemetry without invasive
                webcam surveillance.
              </p>
              <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-300 tabular-nums">
                <span>Tab switches: {tabSwitches}</span>
                <span>Alerts: {integrityEventsCount}</span>
              </div>
            </div>
          )}
        </aside>
      </main>

      {/* Submit Confirmation Modal */}
      {confirmSubmitOpen && (
        <div className="fixed inset-0 z-50 bg-[#02050d]/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="liquid-glass rounded-2xl max-w-md w-full p-7 space-y-5">
            <h3 className="font-display text-lg font-semibold text-white">
              Submit Examination for Server Evaluation?
            </h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              You have answered{' '}
              <strong className="text-white tabular-nums">
                {answeredCount} of {questions.length}
              </strong>{' '}
              questions. Once submitted, your attempt is locked and evaluated immediately.
            </p>
            {answeredCount < questions.length && (
              <p className="text-xs text-amber-300">
                {questions.length - answeredCount} question(s) remain unanswered.
              </p>
            )}
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmSubmitOpen(false)}
                className="liquid-btn-secondary px-4 py-2 rounded-xl text-sm font-medium text-slate-200 cursor-pointer"
              >
                Continue Testing
              </button>
              <button
                type="button"
                onClick={() => void handleFinalSubmit()}
                disabled={submitting}
                className="liquid-btn-primary px-5 py-2 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Evaluating...' : 'Confirm Submission'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
