import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Eye,
  FileCheck2,
  FileText,
  FileUp,
  Plus,
  Printer,
  Radio,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  computeAnalyticsSummary,
  computeQuestionQualityMetrics,
  evaluateAttempt,
  formatDuration,
  validateExamBlueprint,
} from '../lib/analytics.ts';
import {
  createAuthenticatedSocket,
  extractMaterialTextOnServer,
  fetchActiveProctorSessions,
  generateQuestionsWithAI,
} from '../lib/api-client.ts';
import { buildAttemptsCsv, downloadTextFile, printReportAsPdf } from '../lib/export-reports.ts';
import {
  addQuestionsToExam,
  createExam,
  deleteExam,
  deleteExamQuestion,
  deleteStudyMaterial,
  facultyReviewAttempt,
  listAllAttempts,
  listExamQuestions,
  listExams,
  listProctorLogs,
  listStudyMaterials,
  saveStudyMaterial,
  seedStarterCurriculum,
  toggleExamResultsPublished,
  updateExamStatus,
} from '../lib/firestore-service.ts';
import { groupQuestionsBySection } from '../lib/question-sections.ts';
import { AnalyticsCharts } from './AnalyticsCharts.tsx';
import { PdfDragDropGenerator } from './PdfDragDropGenerator.tsx';
import { SettingsIdentityView } from './SettingsIdentityView.tsx';
import type {
  AnswerRecord,
  BloomLevel,
  Exam,
  ExamAttempt,
  ExamDifficulty,
  ExamStatus,
  GeneratedQuestionDraft,
  LiveExamSession,
  ProctorLog,
  Question,
  QuestionDifficulty,
  QuestionType,
  StudyMaterial,
  UserProfile,
} from '../types/examnexus.ts';

interface Props {
  profile: UserProfile;
  activeTab: string;
}

export function FacultyPortal({ profile, activeTab }: Props) {
  const [exams, setExams] = useState<Exam[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [proctorLogs, setProctorLogs] = useState<ProctorLog[]>([]);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [selectedExamId, setSelectedExamId] = useState<string>('');
  const [examQuestions, setExamQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Exam Form
  const [newTitle, setNewTitle] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newDuration, setNewDuration] = useState(30);
  const [newPassing, setNewPassing] = useState(70);
  const [newNegative, setNewNegative] = useState(0);
  const [newDifficulty, setNewDifficulty] = useState<ExamDifficulty>('intermediate');
  const [newProctoring, setNewProctoring] = useState(true);
  const [newResultsPublished, setNewResultsPublished] = useState(true);
  const [creatingExam, setCreatingExam] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Manual Question Form (all 6 types)
  const [manualPrompt, setManualPrompt] = useState('');
  const [manualType, setManualType] = useState<QuestionType>('mcq');
  const [manualOptions, setManualOptions] = useState(['', '', '', '']);
  const [manualCorrectIdx, setManualCorrectIdx] = useState(0);
  const [manualCorrectIndices, setManualCorrectIndices] = useState<number[]>([0, 1]);
  const [manualCorrectText, setManualCorrectText] = useState('');
  const [manualTopic, setManualTopic] = useState('');
  const [manualSection, setManualSection] = useState('Core Assessment');
  const [manualDifficulty, setManualDifficulty] = useState<QuestionDifficulty>('medium');
  const [manualPoints, setManualPoints] = useState(10);
  const [savingQuestion, setSavingQuestion] = useState(false);

  // Study Material Upload & Grounded AI Studio
  const [matTitle, setMatTitle] = useState('');
  const [matSubject, setMatSubject] = useState('');
  const [uploadingMaterial, setUploadingMaterial] = useState(false);
  const [selectedMaterialId, setSelectedMaterialId] = useState('');

  const [aiTopic, setAiTopic] = useState('');
  const [aiDifficulty, setAiDifficulty] = useState<QuestionDifficulty>('medium');
  const [aiCount, setAiCount] = useState(4);
  const [aiType, setAiType] = useState<QuestionType | 'mixed'>('mixed');
  const [aiBloom, setAiBloom] = useState<BloomLevel>('apply');
  const [aiContext, setAiContext] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiDrafts, setAiDrafts] = useState<GeneratedQuestionDraft[]>([]);
  const [importingDrafts, setImportingDrafts] = useState(false);

  // Manual Evaluation Queue State
  const [reviewAttempt, setReviewAttempt] = useState<ExamAttempt | null>(null);
  const [reviewQuestions, setReviewQuestions] = useState<Question[]>([]);
  const [reviewDraftAnswers, setReviewDraftAnswers] = useState<Record<string, AnswerRecord>>({});
  const [overrideReason, setOverrideReason] = useState('');
  const [savingReview, setSavingReview] = useState(false);

  // Real-time Socket.IO Proctoring State
  const [liveSessions, setLiveSessions] = useState<LiveExamSession[]>([]);
  const [liveAlerts, setLiveAlerts] = useState<
    Array<{
      attemptId: string;
      studentName: string;
      examTitle: string;
      eventType: string;
      severity: string;
      details: string;
      timestamp: string;
    }>
  >([]);
  const [socketConnected, setSocketConnected] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState('');
  const [targetAttemptId, setTargetAttemptId] = useState('');
  const socketRef = useRef<Socket | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [examList, attemptList, logs, matList] = await Promise.all([
        listExams(profile.role),
        listAllAttempts(),
        listProctorLogs(profile.role, profile.uid),
        listStudyMaterials(),
      ]);
      setExams(examList);
      setAttempts(attemptList);
      setProctorLogs(logs);
      setMaterials(matList);
      if (examList.length > 0 && !selectedExamId) {
        setSelectedExamId(examList[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load faculty workspace.');
    } finally {
      setLoading(false);
    }
  }, [profile.role, profile.uid, selectedExamId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (!selectedExamId) {
      setExamQuestions([]);
      return;
    }
    let active = true;
    listExamQuestions(selectedExamId)
      .then((qs) => {
        if (active) setExamQuestions(qs);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load questions.');
      });
    return () => {
      active = false;
    };
  }, [selectedExamId]);

  // Socket.IO Live Proctoring Monitor Connection
  useEffect(() => {
    if (activeTab !== 'proctoring' && activeTab !== 'overview') return;
    let active = true;

    async function connectMonitor() {
      try {
        const initial = await fetchActiveProctorSessions();
        if (active) setLiveSessions(initial);

        const sock = await createAuthenticatedSocket();
        if (!active) {
          sock.disconnect();
          return;
        }
        socketRef.current = sock;
        sock.on('connect', () => {
          setSocketConnected(true);
          sock.emit('monitor:join');
        });
        sock.on('disconnect', () => setSocketConnected(false));
        sock.on('proctor:sessions_sync', (sessions: LiveExamSession[]) => {
          setLiveSessions(sessions);
        });
        sock.on('proctor:alert', (alert) => {
          setLiveAlerts((prev) => [alert, ...prev].slice(0, 30));
        });
      } catch (err) {
        console.error('Proctor monitor socket error:', err);
      }
    }

    void connectMonitor();
    return () => {
      active = false;
      socketRef.current?.emit('monitor:leave');
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, [activeTab]);

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  const cohortAnalytics = useMemo(() => computeAnalyticsSummary(attempts), [attempts]);

  const blueprintReport = useMemo(() => validateExamBlueprint(examQuestions), [examQuestions]);

  const questionQuality = useMemo(() => {
    if (!selectedExam) return [];
    const examAttempts = attempts.filter((a) => a.examId === selectedExam.id);
    return computeQuestionQualityMetrics(examQuestions, examAttempts);
  }, [selectedExam, examQuestions, attempts]);

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newSubject.trim()) return;
    setCreatingExam(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createExam(
        {
          title: newTitle,
          subject: newSubject,
          description: newDescription,
          durationMinutes: newDuration,
          passingScore: newPassing,
          difficulty: newDifficulty,
          status: 'draft',
          shuffleQuestions: false,
          proctoringEnabled: newProctoring,
          negativeMarking: newNegative,
          resultsPublished: newResultsPublished,
        },
        profile
      );
      setNewTitle('');
      setNewSubject('');
      setNewDescription('');
      setSelectedExamId(created.id);
      setNotice(`Created draft examination "${created.title}".`);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create exam.');
    } finally {
      setCreatingExam(false);
    }
  };

  const handleSeedCurriculum = async () => {
    setSeeding(true);
    setError(null);
    setNotice(null);
    try {
      const count = await seedStarterCurriculum(profile);
      setNotice(`Seeded ${count} demo university examinations & sample lecture material into Firestore.`);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to seed sample curriculum.');
    } finally {
      setSeeding(false);
    }
  };

  const handleStatusChange = async (exam: Exam, status: ExamStatus) => {
    setError(null);
    setNotice(null);
    try {
      const targetStatus: ExamStatus =
        profile.role !== 'admin' && status === 'published' ? 'pending_approval' : status;
      await updateExamStatus(exam.id, targetStatus, profile, exam.title);
      if (targetStatus === 'pending_approval') {
        setNotice(
          `Submitted "${exam.title}" for Administrator approval. Students will see it once Admin approves & publishes it.`
        );
      } else {
        setNotice(`Updated "${exam.title}" status to ${targetStatus}.`);
      }
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update exam status.');
    }
  };

  const handleToggleResults = async (exam: Exam) => {
    setError(null);
    try {
      const nextVal = exam.resultsPublished === false;
      await toggleExamResultsPublished(exam.id, nextVal, profile, exam.title);
      setNotice(
        nextVal
          ? `Published answer keys & detailed results for "${exam.title}".`
          : `Withheld answer keys for "${exam.title}" until grading completes.`
      );
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to toggle result visibility.');
    }
  };

  const handleDeleteExam = async (examId: string) => {
    setError(null);
    try {
      await deleteExam(examId, profile);
      if (selectedExamId === examId) setSelectedExamId('');
      setNotice('Deleted examination.');
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete exam.');
    }
  };

  const handleAddManualQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExam || !manualPrompt.trim() || !manualTopic.trim()) return;
    setSavingQuestion(true);
    setError(null);
    try {
      const isObjective = manualType === 'mcq' || manualType === 'multi_select';
      const cleanOptions =
        manualType === 'true_false'
          ? ['True', 'False']
          : isObjective
            ? manualOptions.map((o) => o.trim()).filter(Boolean)
            : [];

      if (isObjective && cleanOptions.length < 2) {
        setError('Choice-based questions require at least 2 options.');
        setSavingQuestion(false);
        return;
      }

      const validMulti = manualCorrectIndices.filter((i) => i < cleanOptions.length);
      if (manualType === 'multi_select' && validMulti.length === 0) {
        setError('Select at least one correct option for multi-select questions.');
        setSavingQuestion(false);
        return;
      }

      await addQuestionsToExam(
        selectedExam.id,
        [
          {
            prompt: manualPrompt,
            type: manualType,
            options: cleanOptions,
            correctIndex:
              manualType === 'mcq' || manualType === 'true_false' ? manualCorrectIdx : -1,
            ...(manualType === 'multi_select' ? { correctIndices: validMulti } : {}),
            correctAnswerText:
              manualType === 'mcq' || manualType === 'true_false'
                ? cleanOptions[manualCorrectIdx] || ''
                : manualType === 'multi_select'
                  ? validMulti.map((i) => cleanOptions[i]).join('; ')
                  : manualCorrectText,
            explanation: manualCorrectText || 'Faculty authored reference item.',
            topic: manualTopic,
            section: manualSection || 'Core Assessment',
            difficulty: manualDifficulty,
            bloomLevel: 'apply',
            points: manualPoints,
          },
        ],
        profile,
        false
      );

      setManualPrompt('');
      setManualOptions(['', '', '', '']);
      setManualCorrectText('');
      setNotice('Question added to examination bank.');
      const updatedQs = await listExamQuestions(selectedExam.id);
      setExamQuestions(updatedQs);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save question.');
    } finally {
      setSavingQuestion(false);
    }
  };

  // Real PDF / Text Material Upload & Server Extraction
  const handleMaterialUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingMaterial(true);
    setError(null);
    setNotice(null);

    try {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error('File exceeds 5 MB upload limit.');
      }

      const base64Content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(file);
      });

      const extracted = await extractMaterialTextOnServer({
        fileName: file.name,
        mimeType: file.type || 'text/plain',
        base64Content,
      });

      const saved = await saveStudyMaterial(
        {
          title: matTitle.trim() || file.name.replace(/\.[^.]+$/, ''),
          subject: matSubject.trim() || selectedExam?.subject || 'General',
          fileName: file.name,
          mimeType: file.type || 'text/plain',
          sizeBytes: extracted.sizeBytes,
          pageCount: extracted.pageCount,
          extractedText: extracted.extractedText,
          chunks: extracted.chunks,
        },
        profile
      );

      setSelectedMaterialId(saved.id);
      setMatTitle('');
      setMatSubject('');
      setNotice(
        `Extracted ${extracted.pageCount} page/section chunk(s) from "${file.name}" and saved to Firestore.`
      );
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload study material.');
    } finally {
      setUploadingMaterial(false);
      e.target.value = '';
    }
  };

  const handleGenerateAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExam || !aiTopic.trim()) return;
    const safeCount = Math.min(50, Math.max(1, Math.round(Number(aiCount) || 10)));
    if (safeCount !== aiCount) setAiCount(safeCount);
    setAiGenerating(true);
    setError(null);
    setNotice(null);
    try {
      const mat = materials.find((m) => m.id === selectedMaterialId);
      const combinedContext = [
        mat ? mat.extractedText : '',
        aiContext.trim(),
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 24000);

      const drafts = await generateQuestionsWithAI({
        subject: selectedExam.subject.slice(0, 90),
        topic: aiTopic.trim().slice(0, 180),
        difficulty: aiDifficulty,
        count: safeCount,
        questionType: aiType,
        bloomFocus: aiBloom,
        syllabusContext: combinedContext,
        sourceDocument: mat?.fileName ? mat.fileName.slice(0, 180) : '',
      });
      const orderedDrafts = groupQuestionsBySection(drafts).ordered;
      setAiDrafts(orderedDrafts);
      setNotice(
        `Generated ${orderedDrafts.length} candidate questions organized by format section. Inspect and approve below.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI question generation failed.');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleImportDrafts = async () => {
    if (!selectedExam || aiDrafts.length === 0) return;
    setImportingDrafts(true);
    setError(null);
    try {
      await addQuestionsToExam(selectedExam.id, aiDrafts, profile, true);
      setAiDrafts([]);
      setNotice(`Approved & saved AI questions into "${selectedExam.title}".`);
      const qs = await listExamQuestions(selectedExam.id);
      setExamQuestions(qs);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save generated questions.');
    } finally {
      setImportingDrafts(false);
    }
  };

  // Manual Evaluation Queue Handlers
  const handleOpenEvaluation = async (att: ExamAttempt) => {
    setError(null);
    try {
      const qs = await listExamQuestions(att.examId);
      setReviewQuestions(qs);
      setReviewAttempt(att);
      setReviewDraftAnswers(JSON.parse(JSON.stringify(att.answers || {})) as Record<string, AnswerRecord>);
      setOverrideReason(att.overrideReason || 'Faculty rubric evaluation finalized');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load attempt questions.');
    }
  };

  const handleSaveManualReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewAttempt) return;
    setSavingReview(true);
    setError(null);
    try {
      const parentExam = exams.find((ex) => ex.id === reviewAttempt.examId);
      const passingScore = parentExam?.passingScore || 70;
      const markedAnswers: Record<string, AnswerRecord> = {};
      for (const q of reviewQuestions) {
        const entry = reviewDraftAnswers[q.id] || {};
        markedAnswers[q.id] = {
          ...entry,
          manuallyGraded: true,
          gradedBy: profile.displayName,
        };
      }
      const recalculated = evaluateAttempt(
        reviewQuestions,
        markedAnswers,
        passingScore,
        undefined,
        parentExam?.negativeMarking || 0
      );

      await facultyReviewAttempt({
        attempt: reviewAttempt,
        updatedAnswers: recalculated.gradedAnswers,
        score: recalculated.score,
        maxScore: recalculated.maxScore,
        percentage: recalculated.percentage,
        passed: recalculated.passed,
        topicScores: recalculated.topicScores,
        overrideReason: overrideReason.trim() || 'Faculty rubric evaluation finalized',
        actor: profile,
      });

      setNotice(
        `Finalized grade for ${reviewAttempt.studentName} (${recalculated.percentage}%). Audit log and student notification recorded.`
      );
      setReviewAttempt(null);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finalize faculty evaluation.');
    } finally {
      setSavingReview(false);
    }
  };

  const handleSendProctorNotice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetAttemptId || !noticeMessage.trim()) return;
    socketRef.current?.emit('proctor:send_notice', {
      attemptId: targetAttemptId,
      message: noticeMessage.trim(),
    });
    setNotice(`Sent live proctor notice to attempt ${targetAttemptId}.`);
    setNoticeMessage('');
  };

  const pendingReviewCount = attempts.filter((a) => a.manualReviewPending).length;
  const pendingApprovalCount = exams.filter((e) => e.status === 'pending_approval').length;

  if (activeTab === 'settings') {
    return <SettingsIdentityView profile={profile} />;
  }

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="liquid-glass rounded-2xl p-6 h-36 animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {error && (
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">
          {notice}
        </div>
      )}

      {/* Faculty KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="liquid-glass rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">Managed Exams</p>
          <p className="font-mono text-2xl font-bold text-white tabular-nums">{exams.length}</p>
          <p className="text-xs text-slate-400">
            {exams.filter((e) => e.status === 'published').length} live · {pendingApprovalCount}{' '}
            pending approval
          </p>
        </div>
        <div className="liquid-glass rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">Cohort Submissions</p>
          <p className="font-mono text-2xl font-bold text-white tabular-nums">
            {cohortAnalytics.completedAttempts}
          </p>
          <p className="text-xs text-slate-400">
            Pass rate {cohortAnalytics.passRate}% · {pendingReviewCount} pending review
          </p>
        </div>
        <div className="liquid-glass rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">Cohort Mean Score</p>
          <p className="font-mono text-2xl font-bold text-cyan-300 tabular-nums">
            {cohortAnalytics.completedAttempts > 0 ? `${cohortAnalytics.averageScore}%` : '—'}
          </p>
          <p className="text-xs text-slate-400">Real graded records</p>
        </div>
        <div className="liquid-glass rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">Active Live Sessions</p>
          <p className="font-mono text-2xl font-bold text-violet-300 tabular-nums">
            {liveSessions.length}
          </p>
          <p className="text-xs text-slate-400">
            {socketConnected ? 'Socket.IO connected' : 'Monitor standby'}
          </p>
        </div>
      </section>

      {/* Starter Seed Callout when Empty */}
      {exams.length === 0 && (
        <div className="liquid-glass rounded-2xl p-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="font-display text-base font-semibold text-white">
              Initialize Demo University Curriculum
            </h3>
            <p className="text-sm text-slate-300">
              Seed 3 published examinations (all 6 question types) plus a sample lecture notes
              document into Firestore to test every portal end-to-end.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSeedCurriculum()}
            disabled={seeding}
            className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <Database className="w-4 h-4" />
            {seeding ? 'Seeding...' : 'Seed Demo Curriculum'}
          </button>
        </div>
      )}

      {/* TAB: Exam Studio, Blueprint Validator & Question Quality Intelligence */}
      {(activeTab === 'overview' || activeTab === 'exams') && (
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Exam Creator & Catalog */}
          <div className="xl:col-span-5 space-y-5">
            <form onSubmit={handleCreateExam} className="liquid-glass rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-white">
                  Create Examination
                </h3>
                {exams.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleSeedCurriculum()}
                    disabled={seeding}
                    className="text-xs text-cyan-300 hover:underline cursor-pointer"
                  >
                    {seeding ? 'Seeding...' : '+ Seed Demo Set'}
                  </button>
                )}
              </div>

              <div className="space-y-3">
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={160}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Exam title (e.g., Operating Systems Midterm)"
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="Subject (e.g., Systems Engineering)"
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Scope, learning objectives, and instructions..."
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <label className="space-y-1 text-xs text-slate-400">
                    <span>Minutes</span>
                    <input
                      type="number"
                      min={5}
                      max={240}
                      value={newDuration}
                      onChange={(e) => setNewDuration(Number(e.target.value))}
                      className="liquid-input w-full rounded-xl px-2.5 py-2 text-sm font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">
                    <span>Pass %</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={newPassing}
                      onChange={(e) => setNewPassing(Number(e.target.value))}
                      className="liquid-input w-full rounded-xl px-2.5 py-2 text-sm font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">
                    <span>Neg. Penalty</span>
                    <select
                      value={newNegative}
                      onChange={(e) => setNewNegative(Number(e.target.value))}
                      className="liquid-input w-full rounded-xl px-2 py-2 text-xs font-mono"
                    >
                      <option value={0}>None (0)</option>
                      <option value={0.25}>-0.25x</option>
                      <option value={0.5}>-0.50x</option>
                    </select>
                  </label>
                  <label className="space-y-1 text-xs text-slate-400">
                    <span>Tier</span>
                    <select
                      value={newDifficulty}
                      onChange={(e) => setNewDifficulty(e.target.value as ExamDifficulty)}
                      className="liquid-input w-full rounded-xl px-2 py-2 text-xs"
                    >
                      <option value="foundational">Foundational</option>
                      <option value="intermediate">Intermediate</option>
                      <option value="advanced">Advanced</option>
                    </select>
                  </label>
                </div>

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newProctoring}
                      onChange={(e) => setNewProctoring(e.target.checked)}
                    />
                    Enable live Socket.IO integrity &amp; tab-switch monitoring
                  </label>
                  <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newResultsPublished}
                      onChange={(e) => setNewResultsPublished(e.target.checked)}
                    />
                    Publish answer keys immediately upon submission
                  </label>
                </div>
              </div>

              <button
                type="submit"
                disabled={creatingExam}
                className="liquid-btn-primary w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-4 h-4" />
                {creatingExam ? 'Creating...' : 'Create Draft Exam'}
              </button>
            </form>

            {/* Existing Exams Selector */}
            <div className="liquid-glass rounded-2xl p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold text-white">
                Examination Catalog ({exams.length})
              </h3>
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {exams.map((exam) => {
                  const active = exam.id === selectedExamId;
                  return (
                    <div
                      key={exam.id}
                      className={`rounded-xl p-3.5 border transition-colors ${
                        active
                          ? 'border-cyan-400/50 bg-cyan-500/10'
                          : 'border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedExamId(exam.id)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <p className="text-sm font-medium text-white truncate">{exam.title}</p>
                          <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                            {exam.subject} · {exam.questionCount} Qs ·{' '}
                            <span
                              className={
                                exam.status === 'published'
                                  ? 'text-emerald-300 font-medium'
                                  : exam.status === 'pending_approval'
                                    ? 'text-amber-300 font-medium'
                                    : 'text-cyan-300 capitalize'
                              }
                            >
                              {exam.status === 'pending_approval'
                                ? 'Pending Admin Approval'
                                : exam.status === 'published'
                                  ? 'Approved & Live'
                                  : exam.status}
                            </span>
                            {exam.resultsPublished === false ? ' · Keys Hidden' : ''}
                          </p>
                          {exam.approvalNotes && exam.status === 'draft' && (
                            <p className="text-[11px] text-amber-200 mt-1 line-clamp-2">
                              Admin revision note: {exam.approvalNotes}
                            </p>
                          )}
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleToggleResults(exam)}
                            className="text-[11px] px-2 py-1 rounded-lg bg-white/[0.06] text-slate-300 hover:text-white cursor-pointer"
                            title="Toggle answer key release"
                          >
                            {exam.resultsPublished === false ? 'Release Keys' : 'Hide Keys'}
                          </button>
                          {exam.status === 'draft' && (
                            <button
                              type="button"
                              disabled={exam.questionCount === 0}
                              onClick={() =>
                                void handleStatusChange(
                                  exam,
                                  profile.role === 'admin' ? 'published' : 'pending_approval'
                                )
                              }
                              className="text-xs px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-200 hover:bg-amber-500/30 cursor-pointer disabled:opacity-40"
                              title={
                                exam.questionCount === 0
                                  ? 'Add at least 1 question before submitting for Admin approval'
                                  : 'Submit to Admin for approval and student publication'
                              }
                            >
                              {profile.role === 'admin' ? 'Publish' : 'Submit for Approval'}
                            </button>
                          )}
                          {exam.status === 'pending_approval' && profile.role === 'admin' && (
                            <button
                              type="button"
                              onClick={() => void handleStatusChange(exam, 'published')}
                              className="text-xs px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
                            >
                              Approve &amp; Publish
                            </button>
                          )}
                          {exam.status === 'pending_approval' && profile.role !== 'admin' && (
                            <span className="text-[11px] px-2.5 py-1 rounded-lg bg-amber-500/12 border border-amber-400/25 text-amber-200">
                              Awaiting Admin
                            </span>
                          )}
                          {exam.status === 'published' && (
                            <button
                              type="button"
                              onClick={() => void handleStatusChange(exam, 'archived')}
                              className="text-xs px-2.5 py-1 rounded-lg bg-white/[0.06] text-slate-300 hover:text-white cursor-pointer"
                            >
                              Archive
                            </button>
                          )}
                          {(exam.status === 'draft' || profile.role === 'admin') && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteExam(exam.id)}
                              title="Delete exam"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Selected Exam Blueprint Validator + Bank + Manual Author + Quality Intelligence */}
          <div className="xl:col-span-7 space-y-5">
            {selectedExam ? (
              <>
                {/* Blueprint Validation Summary */}
                <div className="liquid-glass rounded-2xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-400">
                        Blueprint Validator · {selectedExam.subject} · {selectedExam.durationMinutes}{' '}
                        min
                      </p>
                      <h3 className="font-display text-lg font-semibold text-white">
                        {selectedExam.title}
                      </h3>
                    </div>
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        blueprintReport.readyToPublish ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {blueprintReport.totalQuestions} items · {blueprintReport.totalPoints} pts
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-3 text-xs tabular-nums">
                    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] p-3">
                      <p className="text-slate-400">Easy / Med / Hard</p>
                      <p className="font-mono text-sm font-semibold text-white mt-0.5">
                        {blueprintReport.difficultyDistribution.easy} /{' '}
                        {blueprintReport.difficultyDistribution.medium} /{' '}
                        {blueprintReport.difficultyDistribution.hard}
                      </p>
                    </div>
                    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] p-3">
                      <p className="text-slate-400">Topics Covered</p>
                      <p className="font-mono text-sm font-semibold text-cyan-300 mt-0.5">
                        {blueprintReport.topicDistribution.length}
                      </p>
                    </div>
                    <div className="rounded-xl bg-white/[0.025] border border-white/[0.07] p-3">
                      <p className="text-slate-400">Duplicate Check</p>
                      <p
                        className={`font-mono text-sm font-semibold mt-0.5 ${
                          blueprintReport.duplicateWarnings.length === 0
                            ? 'text-emerald-300'
                            : 'text-amber-300'
                        }`}
                      >
                        {blueprintReport.duplicateWarnings.length === 0
                          ? 'Clean'
                          : `${blueprintReport.duplicateWarnings.length} overlap`}
                      </p>
                    </div>
                  </div>

                  {blueprintReport.warnings.length > 0 && (
                    <div className="rounded-xl border border-amber-400/25 bg-amber-500/8 p-3.5 space-y-1 text-xs text-amber-200">
                      {blueprintReport.warnings.map((w, i) => (
                        <p key={i} className="flex items-center gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{w}</span>
                        </p>
                      ))}
                    </div>
                  )}

                  {examQuestions.length === 0 ? (
                    <p className="text-sm text-slate-400 py-2">
                      No questions authored yet. Add a question below or open AI &amp; Materials.
                    </p>
                  ) : (
                    <div className="space-y-4 max-h-[420px] overflow-y-auto pr-1">
                      {groupQuestionsBySection(examQuestions).sections.map((sec) => (
                        <div key={sec.key} className="space-y-2.5">
                          <div className="flex items-center justify-between border-b border-white/[0.08] pb-1.5">
                            <span className="text-xs font-semibold text-cyan-300">
                              {sec.title}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {sec.items.length} items
                            </span>
                          </div>
                          {sec.items.map((q, itemIdx) => {
                            const globalIdx = sec.indices[itemIdx];
                            return (
                              <div
                                key={q.id}
                                className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-2"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <p className="text-sm text-white leading-relaxed">
                                    <span className="font-mono text-cyan-300 mr-2">
                                      Q{globalIdx + 1}.
                                    </span>
                                    {q.prompt}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await deleteExamQuestion(selectedExam.id, q.id);
                                      const qs = await listExamQuestions(selectedExam.id);
                                      setExamQuestions(qs);
                                      await loadWorkspace();
                                    }}
                                    className="p-1.5 text-slate-400 hover:text-rose-300 shrink-0 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                <div className="text-xs text-slate-400">
                                  {q.type.replace('_', ' ')} · {q.topic} ·{' '}
                                  <span className="capitalize">{q.difficulty}</span> ·{' '}
                                  <span className="font-mono tabular-nums">{q.points} pts</span>
                                  {q.sourceDocument ? ` · Cited: ${q.sourceDocument}` : ''}
                                  {q.sourcePage ? ` (${q.sourcePage})` : ''}
                                  {q.aiGenerated ? ' · AI Authored' : ''}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Manual Question Author (All 6 Types) */}
                <form
                  onSubmit={handleAddManualQuestion}
                  className="liquid-glass rounded-2xl p-6 space-y-4"
                >
                  <h4 className="font-display text-base font-semibold text-white">
                    Add Question Manually (6 Assessment Types)
                  </h4>
                  <textarea
                    rows={3}
                    required
                    minLength={5}
                    value={manualPrompt}
                    onChange={(e) => setManualPrompt(e.target.value)}
                    placeholder="Write the question prompt..."
                    className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    <select
                      value={manualType}
                      onChange={(e) => setManualType(e.target.value as QuestionType)}
                      className="liquid-input rounded-xl px-2.5 py-2 text-xs"
                    >
                      <option value="mcq">Multiple Choice</option>
                      <option value="multi_select">Multiple Select</option>
                      <option value="true_false">True / False</option>
                      <option value="fill_blank">Fill in the Blank</option>
                      <option value="short_answer">Short Answer</option>
                      <option value="descriptive">Descriptive Essay</option>
                    </select>
                    <input
                      type="text"
                      required
                      value={manualTopic}
                      onChange={(e) => setManualTopic(e.target.value)}
                      placeholder="Topic tag"
                      className="liquid-input rounded-xl px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      value={manualSection}
                      onChange={(e) => setManualSection(e.target.value)}
                      placeholder="Section"
                      className="liquid-input rounded-xl px-3 py-2 text-xs"
                    />
                    <select
                      value={manualDifficulty}
                      onChange={(e) =>
                        setManualDifficulty(e.target.value as QuestionDifficulty)
                      }
                      className="liquid-input rounded-xl px-2.5 py-2 text-xs"
                    >
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={manualPoints}
                      onChange={(e) => setManualPoints(Number(e.target.value))}
                      className="liquid-input rounded-xl px-3 py-2 text-xs font-mono tabular-nums"
                    />
                  </div>

                  {manualType === 'mcq' && (
                    <div className="space-y-2">
                      {manualOptions.map((opt, idx) => (
                        <div key={idx} className="flex items-center gap-2.5">
                          <input
                            type="radio"
                            name="manualCorrect"
                            checked={manualCorrectIdx === idx}
                            onChange={() => setManualCorrectIdx(idx)}
                          />
                          <input
                            type="text"
                            value={opt}
                            onChange={(e) =>
                              setManualOptions((prev) =>
                                prev.map((item, i) => (i === idx ? e.target.value : item))
                              )
                            }
                            placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                            className="liquid-input flex-1 rounded-xl px-3 py-2 text-sm"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {manualType === 'multi_select' && (
                    <div className="space-y-2">
                      <p className="text-xs text-slate-400">Check all correct options:</p>
                      {manualOptions.map((opt, idx) => (
                        <div key={idx} className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={manualCorrectIndices.includes(idx)}
                            onChange={() =>
                              setManualCorrectIndices((prev) =>
                                prev.includes(idx)
                                  ? prev.filter((i) => i !== idx)
                                  : [...prev, idx].sort((a, b) => a - b)
                              )
                            }
                          />
                          <input
                            type="text"
                            value={opt}
                            onChange={(e) =>
                              setManualOptions((prev) =>
                                prev.map((item, i) => (i === idx ? e.target.value : item))
                              )
                            }
                            placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                            className="liquid-input flex-1 rounded-xl px-3 py-2 text-sm"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {manualType === 'true_false' && (
                    <div className="flex items-center gap-4 text-sm text-slate-200">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="tfCorrect"
                          checked={manualCorrectIdx === 0}
                          onChange={() => setManualCorrectIdx(0)}
                        />
                        Correct Answer: True
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="tfCorrect"
                          checked={manualCorrectIdx === 1}
                          onChange={() => setManualCorrectIdx(1)}
                        />
                        Correct Answer: False
                      </label>
                    </div>
                  )}

                  {(manualType === 'fill_blank' ||
                    manualType === 'short_answer' ||
                    manualType === 'descriptive') && (
                    <textarea
                      rows={2}
                      required
                      value={manualCorrectText}
                      onChange={(e) => setManualCorrectText(e.target.value)}
                      placeholder={
                        manualType === 'fill_blank'
                          ? 'Exact accepted answer(s) separated by | (e.g., availability | high availability)'
                          : 'Reference grading rubric / expected key points...'
                      }
                      className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  )}

                  <button
                    type="submit"
                    disabled={savingQuestion}
                    className="liquid-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-white cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    {savingQuestion ? 'Saving...' : 'Add to Question Bank'}
                  </button>
                </form>

                {/* Question Quality Intelligence (Real Item Psychometrics) */}
                {questionQuality.length > 0 && (
                  <div className="liquid-glass rounded-2xl p-6 space-y-3">
                    <h4 className="font-display text-base font-semibold text-white">
                      Question Quality Intelligence
                    </h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-white/[0.08] text-slate-400">
                            <th className="py-2 pr-3 font-medium">Item</th>
                            <th className="py-2 px-2 font-medium text-right">Responses</th>
                            <th className="py-2 px-2 font-medium text-right">Success</th>
                            <th className="py-2 px-2 font-medium text-right">Discrim.</th>
                            <th className="py-2 pl-2 font-medium text-right">Diagnostic</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {questionQuality.map((m, idx) => (
                            <tr key={m.questionId}>
                              <td className="py-2.5 pr-3 text-slate-200 max-w-xs truncate">
                                Q{idx + 1}. {m.prompt}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-300">
                                {m.responsesCount}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums text-cyan-300">
                                {m.responsesCount > 0 ? `${m.successRate}%` : '—'}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-300">
                                {m.responsesCount >= 2 ? m.discriminationIndex : '—'}
                              </td>
                              <td className="py-2.5 pl-2 text-right font-medium text-slate-300">
                                {m.qualityFlag}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="liquid-glass rounded-2xl p-10 text-center text-sm text-slate-400">
                Select or create an examination on the left to manage its blueprint and question bank.
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB: Study Materials Upload & Source-Grounded AI Synthesis Studio */}
      {activeTab === 'ai-studio' && (
        <section className="space-y-6">
          {/* Drag-and-Drop Multi-Format PDF Question Studio */}
          <PdfDragDropGenerator
            mode="faculty"
            defaultSubject={selectedExam?.subject || 'Computer Science'}
            selectedExamTitle={selectedExam?.title}
            onSaveExtractedMaterial={async (mat) => {
              await saveStudyMaterial(mat, profile);
              await loadWorkspace();
            }}
            onFacultyImportDrafts={async (drafts) => {
              if (!selectedExam) {
                throw new Error('Select or create a draft examination first.');
              }
              await addQuestionsToExam(selectedExam.id, drafts, profile, true);
              const qs = await listExamQuestions(selectedExam.id);
              setExamQuestions(qs);
              setNotice(
                `Added ${drafts.length} PDF-synthesized questions into "${selectedExam.title}". Submit the exam for Admin approval when ready.`
              );
              await loadWorkspace();
            }}
          />

          {/* Study Material Uploader */}
          <div className="liquid-glass rounded-2xl p-6 space-y-5">
            <div className="flex items-center gap-2.5">
              <FileUp className="w-5 h-5 text-violet-300" />
              <h2 className="font-display text-lg font-semibold text-white">
                Course Material &amp; PDF Document Library
              </h2>
            </div>
            <p className="text-sm text-slate-400">
              Upload text-selectable PDF, Markdown, or TXT lecture notes (up to 5 MB). Extracted
              page chunks ground Gemini AI question generation with source citations.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <input
                type="text"
                value={matTitle}
                onChange={(e) => setMatTitle(e.target.value)}
                placeholder="Document title (optional)"
                className="liquid-input rounded-xl px-3.5 py-2.5 text-sm"
              />
              <input
                type="text"
                value={matSubject}
                onChange={(e) => setMatSubject(e.target.value)}
                placeholder="Subject (e.g., Computer Science)"
                className="liquid-input rounded-xl px-3.5 py-2.5 text-sm"
              />
              <label className="liquid-btn-secondary inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-cyan-200 cursor-pointer">
                <FileUp className="w-4 h-4" />
                <span>{uploadingMaterial ? 'Extracting...' : 'Upload PDF / TXT / MD'}</span>
                <input
                  type="file"
                  accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                  disabled={uploadingMaterial}
                  onChange={(e) => void handleMaterialUpload(e)}
                  className="hidden"
                />
              </label>
            </div>

            {materials.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                {materials.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl p-4 border flex items-start justify-between gap-3 ${
                      selectedMaterialId === m.id
                        ? 'border-cyan-400/50 bg-cyan-500/10'
                        : 'border-white/[0.08] bg-white/[0.02]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedMaterialId(selectedMaterialId === m.id ? '' : m.id)
                      }
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <p className="text-sm font-medium text-white truncate flex items-center gap-2">
                        <FileText className="w-4 h-4 text-cyan-300 shrink-0" />
                        {m.title}
                      </p>
                      <p className="text-xs text-slate-400 mt-1 tabular-nums">
                        {m.subject} · {m.pageCount} page/section(s) ·{' '}
                        {Math.max(1, Math.round(m.sizeBytes / 1024))} KB
                        {selectedMaterialId === m.id ? ' · Selected for AI Grounding' : ''}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteStudyMaterial(m.id, profile);
                        if (selectedMaterialId === m.id) setSelectedMaterialId('');
                        await loadWorkspace();
                      }}
                      className="p-1.5 text-slate-400 hover:text-rose-300 cursor-pointer"
                      title="Delete material"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Grounded AI Question Synthesis Form */}
          <form onSubmit={handleGenerateAI} className="liquid-glass rounded-2xl p-7 space-y-5">
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-5 h-5 text-cyan-300" />
              <h2 className="font-display text-xl font-semibold text-white">
                Source-Grounded AI Question Synthesis Studio
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <label className="space-y-1.5 text-xs text-slate-400">
                <span>Target Examination</span>
                <select
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  required
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="">Select exam...</option>
                  {exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.title} ({ex.subject})
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5 text-xs text-slate-400">
                <span>Topic / Competency Focus</span>
                <input
                  type="text"
                  required
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder="e.g., Raft Log Replication & Leader Election"
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </label>

              <label className="space-y-1.5 text-xs text-slate-400">
                <span>Bloom&apos;s Taxonomy Level</span>
                <select
                  value={aiBloom}
                  onChange={(e) => setAiBloom(e.target.value as BloomLevel)}
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm capitalize"
                >
                  {(['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'] as const).map(
                    (lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    )
                  )}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="space-y-1.5 text-xs text-slate-400">
                <span>Difficulty</span>
                <select
                  value={aiDifficulty}
                  onChange={(e) => setAiDifficulty(e.target.value as QuestionDifficulty)}
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </label>

              <label className="space-y-1.5 text-xs text-slate-400">
                <span>Question Format</span>
                <select
                  value={aiType}
                  onChange={(e) => setAiType(e.target.value as QuestionType | 'mixed')}
                  className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                >
                  <option value="mixed">Mixed (All Types)</option>
                  <option value="mcq">Multiple Choice</option>
                  <option value="multi_select">Multiple Select</option>
                  <option value="true_false">True / False</option>
                  <option value="fill_blank">Fill in the Blank</option>
                  <option value="short_answer">Short Answer</option>
                  <option value="descriptive">Descriptive Essay</option>
                </select>
              </label>

              <div className="space-y-1.5 text-xs text-slate-400">
                <span>Questions Needed (1–50)</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[5, 10, 15, 20, 25, 30, 50].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAiCount(preset)}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-mono tabular-nums border cursor-pointer transition-colors ${
                        aiCount === preset
                          ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200 font-semibold'
                          : 'bg-white/[0.04] border-white/[0.12] text-slate-300 hover:border-cyan-400/50'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={aiCount}
                    onChange={(e) => setAiCount(Math.min(50, Math.max(1, Number(e.target.value) || 1)))}
                    aria-label="Custom question count"
                    className="liquid-input w-16 rounded-xl px-2.5 py-1.5 text-sm font-mono tabular-nums text-center"
                  />
                </div>
              </div>
            </div>

            <textarea
              rows={3}
              maxLength={4000}
              value={aiContext}
              onChange={(e) => setAiContext(e.target.value)}
              placeholder="Optional additional syllabus notes or constraints (automatically combined with any selected material document above)..."
              className="liquid-input w-full rounded-xl px-4 py-3 text-sm"
            />

            <button
              type="submit"
              disabled={aiGenerating || !selectedExamId}
              className="liquid-btn-primary inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {aiGenerating ? 'Synthesizing Questions...' : 'Generate Questions with Gemini AI'}
            </button>
          </form>

          {aiDrafts.length > 0 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <h3 className="font-display text-lg font-semibold text-white">
                  Faculty Approval Queue ({aiDrafts.length} Drafts)
                </h3>
                <button
                  type="button"
                  onClick={() => void handleImportDrafts()}
                  disabled={importingDrafts}
                  className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {importingDrafts ? 'Saving to Firestore...' : 'Approve & Publish to Exam Bank'}
                </button>
              </div>

              {groupQuestionsBySection(
                aiDrafts.map((d, originalIdx) => ({ ...d, originalIdx }))
              ).sections.map((sec) => (
                <div key={sec.key} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-2 pt-2">
                    <h4 className="font-display text-sm font-semibold text-cyan-300">
                      {sec.title}
                    </h4>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {sec.items.length} question{sec.items.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  {sec.items.map((draft, itemIdx) => {
                    const displayIdx = sec.indices[itemIdx];
                    const pageLabel = draft.sourcePage || 'Page 1';
                    return (
                      <div key={draft.originalIdx} className="liquid-glass rounded-2xl p-6 space-y-3">
                        <div className="flex items-start justify-between gap-4">
                          <div className="text-xs text-slate-400">
                            Item {displayIdx + 1} · {draft.type.replace('_', ' ')} · {draft.topic}{' '}
                            · <span className="capitalize">{draft.difficulty}</span> ·{' '}
                            <span className="font-mono text-cyan-300 tabular-nums">
                              {draft.points} pts
                            </span>
                            {draft.sourceDocument
                              ? ` · Source: ${draft.sourceDocument} (${pageLabel})`
                              : ` · ${pageLabel}`}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setAiDrafts((prev) =>
                                prev.filter((_, item) => item !== draft.originalIdx)
                              )
                            }
                            className="text-xs text-slate-400 hover:text-rose-300 cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                        <p className="text-base text-white">{draft.prompt}</p>
                        {draft.options.length > 0 && (
                          <ul className="space-y-1.5 text-sm">
                            {draft.options.map((opt, oIdx) => {
                              const isRight =
                                draft.type === 'multi_select'
                                  ? (draft.correctIndices || []).includes(oIdx)
                                  : oIdx === draft.correctIndex;
                              return (
                                <li
                                  key={oIdx}
                                  className={
                                    isRight ? 'text-emerald-300 font-medium' : 'text-slate-300'
                                  }
                                >
                                  {String.fromCharCode(65 + oIdx)}. {opt}
                                  {isRight ? ' (Correct)' : ''}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        <div className="rounded-xl border border-cyan-400/20 bg-cyan-500/8 px-3.5 py-2.5 text-xs space-y-1">
                          <p className="font-semibold text-cyan-300">
                            Answer ({pageLabel}):{' '}
                            {draft.correctAnswerText ||
                              (draft.options.length > 0 && draft.correctIndex >= 0
                                ? `${String.fromCharCode(65 + draft.correctIndex)}. ${draft.options[draft.correctIndex]}`
                                : 'Verified answer')}
                          </p>
                          <p className="text-slate-300">Explanation: {draft.explanation}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB: Manual Descriptive Evaluation & Score Override Queue */}
      {activeTab === 'grading' && (
        <section className="space-y-6">
          <div className="flex items-center gap-2.5">
            <FileCheck2 className="w-5 h-5 text-cyan-300" />
            <div>
              <h2 className="font-display text-xl font-semibold text-white">
                Faculty Evaluation &amp; Rubric Override Queue
              </h2>
              <p className="text-sm text-slate-400">
                Review descriptive essays, adjust partial credit with an audit trail, and notify
                students upon finalization.
              </p>
            </div>
          </div>

          {reviewAttempt ? (
            <form onSubmit={handleSaveManualReview} className="liquid-glass rounded-2xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
                <div>
                  <h3 className="font-display text-lg font-semibold text-white">
                    Evaluating: {reviewAttempt.studentName} — {reviewAttempt.examTitle}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Current score: {reviewAttempt.score}/{reviewAttempt.maxScore} (
                    {reviewAttempt.percentage}%)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReviewAttempt(null)}
                  className="liquid-btn-secondary px-3.5 py-1.5 rounded-xl text-xs text-slate-200 cursor-pointer"
                >
                  Back to Queue
                </button>
              </div>

              <div className="space-y-4">
                {reviewQuestions.map((q, idx) => {
                  const ans = reviewDraftAnswers[q.id] || {};
                  return (
                    <div
                      key={q.id}
                      className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <p className="text-sm text-white">
                          <span className="font-mono text-cyan-300 mr-2">Q{idx + 1}.</span>
                          {q.prompt}
                        </p>
                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            max={q.points}
                            value={ans.earnedPoints ?? 0}
                            onChange={(e) =>
                              setReviewDraftAnswers((prev) => ({
                                ...prev,
                                [q.id]: {
                                  ...prev[q.id],
                                  earnedPoints: Number(e.target.value),
                                },
                              }))
                            }
                            className="liquid-input w-20 rounded-lg px-2 py-1 text-xs font-mono tabular-nums text-right"
                          />
                          <span className="text-xs text-slate-400 font-mono">/ {q.points}</span>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="rounded-lg bg-white/[0.02] p-3 text-slate-200">
                          <span className="text-slate-400 block mb-1">Student Response</span>
                          {ans.textAnswer ||
                            (typeof ans.selectedIndex === 'number'
                              ? q.options[ans.selectedIndex]
                              : Array.isArray(ans.selectedIndices)
                                ? ans.selectedIndices.map((i) => q.options[i]).join('; ')
                                : 'Unanswered')}
                        </div>
                        <div className="rounded-lg bg-cyan-500/5 p-3 text-slate-300">
                          <span className="text-cyan-300 block mb-1">Reference Rubric</span>
                          {q.correctAnswerText}
                        </div>
                      </div>
                      <input
                        type="text"
                        value={ans.feedback || ''}
                        onChange={(e) =>
                          setReviewDraftAnswers((prev) => ({
                            ...prev,
                            [q.id]: {
                              ...prev[q.id],
                              feedback: e.target.value,
                            },
                          }))
                        }
                        placeholder="Faculty feedback for this item..."
                        className="liquid-input w-full rounded-lg px-3 py-1.5 text-xs"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-white/[0.08] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <input
                  type="text"
                  required
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Audit note / evaluation reason..."
                  className="liquid-input flex-1 rounded-xl px-3.5 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={savingReview}
                  className="liquid-btn-primary px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  {savingReview ? 'Finalizing...' : 'Finalize Grade & Notify Student'}
                </button>
              </div>
            </form>
          ) : (
            <div className="liquid-glass rounded-2xl overflow-x-auto">
              {attempts.filter((a) => a.status !== 'in_progress').length === 0 ? (
                <p className="p-8 text-sm text-slate-400">
                  No submitted student attempts available for review yet.
                </p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                      <th className="py-3.5 px-5 font-medium">Student</th>
                      <th className="py-3.5 px-4 font-medium">Examination</th>
                      <th className="py-3.5 px-4 font-medium">Review Status</th>
                      <th className="py-3.5 px-4 font-medium text-right">Current Score</th>
                      <th className="py-3.5 px-5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {attempts
                      .filter((a) => a.status !== 'in_progress')
                      .map((att) => (
                        <tr key={att.id} className="hover:bg-white/[0.02]">
                          <td className="py-3.5 px-5 font-medium text-white">{att.studentName}</td>
                          <td className="py-3.5 px-4 text-slate-300">{att.examTitle}</td>
                          <td className="py-3.5 px-4 text-xs">
                            {att.manualReviewPending ? (
                              <span className="text-amber-300 font-medium">
                                Manual Review Pending
                              </span>
                            ) : (
                              <span className="text-emerald-300">Graded</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums text-cyan-300">
                            {att.score}/{att.maxScore} ({att.percentage}%)
                          </td>
                          <td className="py-3.5 px-5 text-right">
                            <button
                              type="button"
                              onClick={() => void handleOpenEvaluation(att)}
                              className="liquid-btn-secondary px-3 py-1.5 rounded-lg text-xs text-cyan-200 cursor-pointer"
                            >
                              Evaluate / Override
                            </button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB: Live Socket.IO Proctoring Room */}
      {activeTab === 'proctoring' && (
        <section className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold text-white">
                Live Proctoring Command Room
              </h2>
              <p className="text-sm text-slate-400">
                Real-time Socket.IO stream of active exam takers, progress heartbeats, and integrity
                events.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Radio
                className={`w-4 h-4 ${socketConnected ? 'text-cyan-400' : 'text-amber-400'}`}
              />
              <span>{socketConnected ? 'Socket.IO Stream Connected' : 'Connecting...'}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 liquid-glass rounded-2xl p-6 space-y-4">
              <h3 className="font-display text-base font-semibold text-white">
                Active Connected Candidates ({liveSessions.length})
              </h3>
              {liveSessions.length === 0 ? (
                <div className="py-10 text-center space-y-2 text-sm text-slate-400">
                  <Eye className="w-7 h-7 mx-auto text-slate-500" />
                  <p>No students are actively taking an exam right now.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {liveSessions.map((sess) => (
                    <div
                      key={sess.socketId}
                      className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4 flex flex-wrap items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-white">{sess.studentName}</p>
                        <p className="text-xs text-slate-400">
                          {sess.examTitle} · Progress {sess.answeredCount}/{sess.totalQuestions} ·
                          Remaining{' '}
                          <span className="font-mono text-cyan-300 tabular-nums">
                            {formatDuration(sess.remainingSeconds)}
                          </span>
                        </p>
                        <p className="text-xs text-slate-400">Last event: {sess.lastEvent}</p>
                      </div>

                      <div className="flex items-center gap-3">
                        <span
                          className={`font-mono text-xs tabular-nums ${
                            sess.integrityAlerts > 0 ? 'text-amber-300' : 'text-emerald-300'
                          }`}
                        >
                          {sess.tabSwitches} switches · {sess.integrityAlerts} alerts
                        </span>
                        <button
                          type="button"
                          onClick={() => setTargetAttemptId(sess.attemptId)}
                          className="liquid-btn-secondary px-3 py-1.5 rounded-lg text-xs text-cyan-200 cursor-pointer"
                        >
                          Message
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {targetAttemptId && (
                <form
                  onSubmit={handleSendProctorNotice}
                  className="pt-4 border-t border-white/[0.08] flex gap-2.5"
                >
                  <input
                    type="text"
                    required
                    value={noticeMessage}
                    onChange={(e) => setNoticeMessage(e.target.value)}
                    placeholder={`Send live notice to attempt ${targetAttemptId}...`}
                    className="liquid-input flex-1 rounded-xl px-3.5 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    className="liquid-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send
                  </button>
                </form>
              )}
            </div>

            <div className="lg:col-span-4 liquid-glass rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldAlert className="w-4 h-4 text-amber-300" />
                <span>Real-Time Alert Feed</span>
              </div>
              {liveAlerts.length === 0 ? (
                <p className="text-xs text-slate-400">No live integrity alerts in this session.</p>
              ) : (
                <div className="space-y-2.5 max-h-80 overflow-y-auto">
                  {liveAlerts.map((al, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-amber-400/25 bg-amber-500/8 p-3 text-xs space-y-1"
                    >
                      <p className="font-semibold text-white">
                        {al.studentName} · <span className="text-amber-300">{al.eventType}</span>
                      </p>
                      <p className="text-slate-300">{al.details}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Persisted Proctor Logs */}
          <div className="liquid-glass rounded-2xl p-6 space-y-3">
            <h3 className="font-display text-base font-semibold text-white">
              Persisted Integrity Event History ({proctorLogs.length})
            </h3>
            {proctorLogs.length === 0 ? (
              <p className="text-xs text-slate-400">No integrity events recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-slate-400">
                      <th className="py-2.5 pr-4 font-medium">Student</th>
                      <th className="py-2.5 px-3 font-medium">Event</th>
                      <th className="py-2.5 px-3 font-medium">Severity</th>
                      <th className="py-2.5 pl-3 font-medium">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {proctorLogs.slice(0, 25).map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 pr-4 text-white">{log.studentName}</td>
                        <td className="py-2.5 px-3 font-mono text-cyan-300">{log.eventType}</td>
                        <td className="py-2.5 px-3 capitalize text-slate-300">{log.severity}</td>
                        <td className="py-2.5 pl-3 text-slate-300">{log.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB: Cohort Analytics & Exports */}
      {activeTab === 'analytics' && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-display text-xl font-semibold text-white">
              Cohort Performance Analytics
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile('examnexus_cohort_attempts.csv', buildAttemptsCsv(attempts))
                }
                disabled={attempts.length === 0}
                className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  printReportAsPdf({
                    title: 'Faculty Cohort Performance Report',
                    subtitle: `Prepared by ${profile.displayName} · ${profile.department}`,
                    kpis: [
                      { label: 'Managed Exams', value: String(exams.length) },
                      { label: 'Submissions', value: String(cohortAnalytics.completedAttempts) },
                      { label: 'Cohort Mean', value: `${cohortAnalytics.averageScore}%` },
                      { label: 'Pass Rate', value: `${cohortAnalytics.passRate}%` },
                    ],
                    attempts,
                    knowledgeGaps: cohortAnalytics.knowledgeGaps,
                  })
                }
                disabled={attempts.length === 0}
                className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-40"
              >
                <Printer className="w-3.5 h-3.5" />
                Print PDF
              </button>
            </div>
          </div>
          <AnalyticsCharts analytics={cohortAnalytics} scopeLabel="Cohort analytics" />
        </section>
      )}
    </div>
  );
}
