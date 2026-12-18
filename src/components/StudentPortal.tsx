import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Brain,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileText,
  Flame,
  MessageSquareText,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Target,
  Trash2,
  TrendingUp,
  Trophy,
  UploadCloud,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import welcomeBannerWave from '../assets/images/welcome_banner_wave_1797330990973.jpg';
import {
  computeAnalyticsSummary,
  formatDuration,
  selectAdaptivePracticeQuestions,
} from '../lib/analytics.ts';
import { askLearningAssistant, generateAdaptivePlanWithAI } from '../lib/api-client.ts';
import { buildAttemptsCsv, downloadTextFile, printReportAsPdf } from '../lib/export-reports.ts';
import {
  listExamQuestions,
  listExams,
  listStudentAttempts,
  listStudyMaterials,
  listStudyPlans,
  saveStudyPlan,
  updateStudyPlanTasks,
} from '../lib/firestore-service.ts';
import { useTheme } from '../context/ThemeContext.tsx';
import { groupQuestionsBySection } from '../lib/question-sections.ts';
import { AnalyticsCharts } from './AnalyticsCharts.tsx';
import { PdfDragDropGenerator } from './PdfDragDropGenerator.tsx';
import { SettingsIdentityView } from './SettingsIdentityView.tsx';
import type {
  Exam,
  ExamAttempt,
  KnowledgeGapLevel,
  Question,
  StudyMaterial,
  StudyPlan,
  StudyPlanTask,
  UserProfile,
} from '../types/examnexus.ts';

interface Props {
  profile: UserProfile;
  activeTab: string;
  onLaunchExam: (exam: Exam) => void;
  onTabChange?: (tab: string) => void;
  refreshSignal: number;
}

const GAP_STYLE: Record<KnowledgeGapLevel, string> = {
  Strong: 'text-emerald-300',
  Developing: 'text-cyan-300',
  'Needs Revision': 'text-amber-300',
  'Critical Gap': 'text-rose-300',
  'Insufficient Evidence': 'text-slate-400',
};

export function StudentPortal({
  profile,
  activeTab,
  onLaunchExam,
  onTabChange,
  refreshSignal,
}: Props) {
  const { theme } = useTheme();
  const [exams, setExams] = useState<Exam[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [studyPlans, setStudyPlans] = useState<StudyPlan[]>([]);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState<string>('all');
  const [generatingPlanId, setGeneratingPlanId] = useState<string | null>(null);
  const [planFeedback, setPlanFeedback] = useState<string | null>(null);

  // Adaptive Practice State
  const [practiceFocusTopic, setPracticeFocusTopic] = useState<string>('ALL');
  const [practiceDeck, setPracticeDeck] = useState<Question[]>([]);
  const [practiceDeckLabel, setPracticeDeckLabel] = useState<string>('Adaptive Question Bank');
  const [practiceLoading, setPracticeLoading] = useState(false);
  const [practiceIdx, setPracticeIdx] = useState(0);
  const [practiceChoice, setPracticeChoice] = useState<number | null>(null);
  const [practiceMultiChoices, setPracticeMultiChoices] = useState<number[]>([]);
  const [practiceText, setPracticeText] = useState('');
  const [practiceChecked, setPracticeChecked] = useState(false);
  const [practiceShowAnswer, setPracticeShowAnswer] = useState(false);
  const [practiceCorrectCount, setPracticeCorrectCount] = useState(0);
  const [practiceAttemptedCount, setPracticeAttemptedCount] = useState(0);

  // Study Planner Editing & Direct Plan Builder State
  const [newTaskTitle, setNewTaskTitle] = useState<Record<string, string>>({});
  const [newTaskDue, setNewTaskDue] = useState<Record<string, string>>({});
  const [planTaskFilter, setPlanTaskFilter] = useState<Record<string, 'all' | 'pending' | 'done'>>({});
  const [selectedAttemptForPlan, setSelectedAttemptForPlan] = useState('');
  const [customPlanTitle, setCustomPlanTitle] = useState('');
  const [customPlanTopics, setCustomPlanTopics] = useState('');
  const [customPlanTarget, setCustomPlanTarget] = useState(90);
  const [customPlanNotes, setCustomPlanNotes] = useState('');
  const [buildingCustomPlan, setBuildingCustomPlan] = useState(false);

  // Student AI Learning Assistant State (persisted per user so returning to AI Learning Hub never loses history)
  const aiHubStorageKey = `examnexus_ai_hub_${profile.uid}`;
  const [assistantQuery, setAssistantQuery] = useState('');
  const [selectedMaterialId, setSelectedMaterialId] = useState<string>(() => {
    try {
      const raw = localStorage.getItem(`examnexus_ai_hub_${profile.uid}`);
      if (!raw) return '';
      const parsed = JSON.parse(raw) as { selectedMaterialId?: string };
      return parsed.selectedMaterialId || '';
    } catch {
      return '';
    }
  });
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [assistantMessages, setAssistantMessages] = useState<
    Array<{ role: 'student' | 'assistant'; text: string; grounded?: boolean }>
  >(() => {
    try {
      const raw = localStorage.getItem(`examnexus_ai_hub_${profile.uid}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as {
        messages?: Array<{ role: 'student' | 'assistant'; text: string; grounded?: boolean }>;
      };
      return Array.isArray(parsed.messages) ? parsed.messages.slice(-40) : [];
    } catch {
      return [];
    }
  });
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(
        aiHubStorageKey,
        JSON.stringify({
          selectedMaterialId,
          messages: assistantMessages.slice(-40),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [aiHubStorageKey, selectedMaterialId, assistantMessages]);

  useEffect(() => {
    if (activeTab === 'assistant') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeTab, assistantMessages, assistantBusy]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [examList, attemptList, planList, matList] = await Promise.all([
        listExams('student'),
        listStudentAttempts(profile.uid),
        listStudyPlans(profile.uid),
        listStudyMaterials(),
      ]);
      setExams(examList.filter((e) => e.status === 'published'));
      setAttempts(attemptList);
      setStudyPlans(planList);
      setMaterials(matList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student workspace data.');
    } finally {
      setLoading(false);
    }
  }, [profile.uid]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshSignal]);

  const analytics = useMemo(() => computeAnalyticsSummary(attempts), [attempts]);

  const filteredExams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exams.filter((exam) => {
      const matchesDiff = difficultyFilter === 'all' || exam.difficulty === difficultyFilter;
      const matchesText =
        !q ||
        exam.title.toLowerCase().includes(q) ||
        exam.subject.toLowerCase().includes(q) ||
        exam.description.toLowerCase().includes(q);
      return matchesDiff && matchesText;
    });
  }, [exams, searchQuery, difficultyFilter]);

  const handleGenerateAdaptivePlan = async (attempt: ExamAttempt) => {
    setGeneratingPlanId(attempt.id);
    setPlanFeedback(null);
    setError(null);
    try {
      const weakTopics = Object.entries(attempt.topicScores || {})
        .filter(([, entry]) => entry.accuracy < 70)
        .map(([topic]) => topic);
      const strongTopics = Object.entries(attempt.topicScores || {})
        .filter(([, entry]) => entry.accuracy >= 80)
        .map(([topic]) => topic);

      const generated = await generateAdaptivePlanWithAI({
        studentName: profile.displayName,
        examTitle: attempt.examTitle,
        percentage: attempt.percentage,
        weakTopics,
        strongTopics,
        topicScores: attempt.topicScores || {},
      });

      await saveStudyPlan({
        studentId: profile.uid,
        examId: attempt.examId,
        examTitle: attempt.examTitle,
        summary: generated.summary,
        weakTopics,
        strongTopics,
        recommendations: generated.recommendations,
        targetScore: generated.targetScore,
      });

      setPlanFeedback(`Generated adaptive study plan and checklist for "${attempt.examTitle}".`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate adaptive study plan.');
    } finally {
      setGeneratingPlanId(null);
    }
  };

  const handleCreateCustomAdaptivePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = customPlanTitle.trim();
    const topics = customPlanTopics
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 12);
    if (!title) return;
    setBuildingCustomPlan(true);
    setPlanFeedback(null);
    setError(null);
    try {
      const safeWeak = topics.length > 0 ? topics : [title];
      const generated = await generateAdaptivePlanWithAI({
        studentName: profile.displayName,
        examTitle: title,
        percentage: 0,
        weakTopics: safeWeak,
        strongTopics: [],
        topicScores: {},
        goalNotes: customPlanNotes.trim(),
      });

      const saved = await saveStudyPlan({
        studentId: profile.uid,
        examId: `custom_sprint_${Date.now().toString(36)}`,
        examTitle: title,
        summary: generated.summary,
        weakTopics: safeWeak,
        strongTopics: [],
        recommendations: generated.recommendations,
        targetScore: Math.min(100, Math.max(50, Number(customPlanTarget) || generated.targetScore)),
      });

      setStudyPlans((prev) => [saved, ...prev]);
      setCustomPlanTitle('');
      setCustomPlanTopics('');
      setCustomPlanNotes('');
      setPlanFeedback(`Created interactive study plan "${saved.examTitle}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create custom study plan.');
    } finally {
      setBuildingCustomPlan(false);
    }
  };

  // Start Adaptive Practice Drill from Real Published Question Banks
  const handleStartAdaptivePractice = async (topicOverride?: string) => {
    const focus = topicOverride || practiceFocusTopic;
    if (topicOverride) setPracticeFocusTopic(topicOverride);
    setPracticeLoading(true);
    setError(null);
    try {
      const poolArrays = await Promise.all(
        exams.slice(0, 8).map((ex) => listExamQuestions(ex.id).catch(() => [] as Question[]))
      );
      const pool = poolArrays.flat();
      const selected = selectAdaptivePracticeQuestions(pool, analytics.knowledgeGaps, focus, 8);
      const groupedDeck = groupQuestionsBySection(selected).ordered;
      setPracticeDeck(groupedDeck);
      setPracticeDeckLabel(
        focus === 'ALL' ? 'Adaptive Priority Topics' : `Focused Topic: ${focus}`
      );
      setPracticeIdx(0);
      setPracticeChoice(null);
      setPracticeMultiChoices([]);
      setPracticeText('');
      setPracticeChecked(false);
      setPracticeShowAnswer(false);
      setPracticeCorrectCount(0);
      setPracticeAttemptedCount(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load adaptive practice items.');
    } finally {
      setPracticeLoading(false);
    }
  };

  const handleCheckPracticeItem = () => {
    const q = practiceDeck[practiceIdx];
    if (!q || practiceChecked) return;
    let isCorrect = false;
    if (q.type === 'mcq' || q.type === 'true_false') {
      isCorrect = practiceChoice === q.correctIndex;
    } else if (q.type === 'multi_select') {
      const expected = [...(q.correctIndices || (q.correctIndex >= 0 ? [q.correctIndex] : []))]
        .sort((a, b) => a - b)
        .join(',');
      const picked = [...practiceMultiChoices].sort((a, b) => a - b).join(',');
      isCorrect = expected.length > 0 && expected === picked;
    } else if (q.type === 'fill_blank') {
      const accepted = (q.correctAnswerText || '')
        .split('|')
        .map((s) => s.trim().toLowerCase());
      isCorrect = accepted.includes(practiceText.trim().toLowerCase());
    } else {
      const resp = practiceText.trim().toLowerCase();
      const refTokens = (q.correctAnswerText || '')
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 4);
      const matched = refTokens.filter((w) => resp.includes(w)).length;
      isCorrect = refTokens.length > 0 ? matched / refTokens.length >= 0.4 : resp.length >= 12;
    }
    setPracticeChecked(true);
    setPracticeAttemptedCount((c) => c + 1);
    if (isCorrect) setPracticeCorrectCount((c) => c + 1);
  };

  // Editable Study Planner Task Handlers
  const getPlanTasks = (plan: StudyPlan): StudyPlanTask[] => {
    if (Array.isArray(plan.tasks) && plan.tasks.length > 0) return plan.tasks;
    return plan.recommendations.map((rec, idx) => ({
      id: `rec_${idx + 1}`,
      title: rec,
      topic: plan.weakTopics[idx % Math.max(1, plan.weakTopics.length)] || 'Revision',
      dueDate: new Date(Date.now() + (idx + 1) * 86400000 * 2).toISOString().slice(0, 10),
      completed: false,
    }));
  };

  const handleTogglePlanTask = async (plan: StudyPlan, taskId: string) => {
    const currentTasks = getPlanTasks(plan);
    const updated = currentTasks.map((t) =>
      t.id === taskId ? { ...t, completed: !t.completed } : t
    );
    setStudyPlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, tasks: updated } : p)));
    try {
      await updateStudyPlanTasks(plan.id, updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update study task.');
    }
  };

  const handleAddPlanTask = async (plan: StudyPlan, e: React.FormEvent) => {
    e.preventDefault();
    const title = (newTaskTitle[plan.id] || '').trim();
    if (!title) return;
    const due = newTaskDue[plan.id] || new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10);
    const currentTasks = getPlanTasks(plan);
    const nextTask: StudyPlanTask = {
      id: `task_${Date.now().toString(36)}`,
      title,
      topic: plan.weakTopics[0] || 'Custom Revision',
      dueDate: due,
      completed: false,
    };
    const updated = [...currentTasks, nextTask];
    setStudyPlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, tasks: updated } : p)));
    setNewTaskTitle((prev) => ({ ...prev, [plan.id]: '' }));
    try {
      await updateStudyPlanTasks(plan.id, updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save study task.');
    }
  };

  const handleDeletePlanTask = async (plan: StudyPlan, taskId: string) => {
    const updated = getPlanTasks(plan).filter((t) => t.id !== taskId);
    setStudyPlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, tasks: updated } : p)));
    try {
      await updateStudyPlanTasks(plan.id, updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete task.');
    }
  };

  // Student AI Learning Assistant
  const handleAskAssistant = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = assistantQuery.trim();
    if (!q || assistantBusy) return;
    const recentHistory = assistantMessages.slice(-6).map((m) => ({
      role: m.role,
      text: m.text.slice(0, 1200),
    }));
    setAssistantBusy(true);
    setError(null);
    setAssistantMessages((prev) => [...prev, { role: 'student', text: q }]);
    setAssistantQuery('');
    try {
      const mat = materials.find((m) => m.id === selectedMaterialId);
      const res = await askLearningAssistant({
        question: q,
        subject: mat?.subject || exams[0]?.subject || 'Computer Science',
        weakTopics: analytics.knowledgeGaps
          .filter((g) => g.level === 'Critical Gap' || g.level === 'Needs Revision')
          .map((g) => g.topic),
        materialExcerpt: mat?.extractedText || '',
        materialTitle: mat?.title || '',
        history: recentHistory,
      });
      setAssistantMessages((prev) => [
        ...prev,
        { role: 'assistant', text: res.answer, grounded: res.groundedInMaterial },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Study assistant unavailable.';
      setError(msg);
      setAssistantMessages((prev) => [
        ...prev,
        { role: 'assistant', text: `Unable to fetch response right now: ${msg}` },
      ]);
    } finally {
      setAssistantBusy(false);
    }
  };

  const handleClearAssistantChat = () => {
    setAssistantMessages([]);
    try {
      localStorage.removeItem(aiHubStorageKey);
    } catch {
      // Ignore storage error
    }
  };

  const handleExportCsv = () => {
    const csv = buildAttemptsCsv(attempts);
    downloadTextFile(`examnexus_student_report_${profile.uid.slice(0, 8)}.csv`, csv);
  };

  const handleExportPdf = () => {
    printReportAsPdf({
      title: `Student Academic Performance Report`,
      subtitle: `${profile.displayName} · ${profile.department}`,
      kpis: [
        { label: 'Completed Exams', value: String(analytics.completedAttempts) },
        {
          label: 'Average Score',
          value: analytics.completedAttempts > 0 ? `${analytics.averageScore}%` : '—',
        },
        { label: 'Pass Rate', value: `${analytics.passRate}%` },
        { label: 'Adaptive Tier', value: analytics.recommendedDifficulty },
      ],
      attempts,
      knowledgeGaps: analytics.knowledgeGaps,
    });
  };

  // Derived real metrics for the Student Liquid Glass Overview & Achievements
  const overviewMetrics = useMemo(() => {
    const gaps = analytics.knowledgeGaps;
    const strongCount = gaps.filter((g) => g.level === 'Strong').length;
    const developingCount = gaps.filter((g) => g.level === 'Developing').length;
    const needsWorkCount = gaps.filter(
      (g) => g.level === 'Needs Revision' || g.level === 'Critical Gap'
    ).length;
    const totalTopics = Math.max(gaps.length, strongCount + developingCount + needsWorkCount);
    const masteryPct =
      totalTopics > 0
        ? Math.round(((strongCount + developingCount * 0.65) / totalTopics) * 100)
        : analytics.completedAttempts > 0
          ? analytics.averageScore
          : 0;

    const allTasks = studyPlans.flatMap((plan) =>
      getPlanTasks(plan).map((task) => ({ plan, task }))
    );
    const completedTasks = allTasks.filter((entry) => entry.task.completed).length;
    const plannerPct =
      allTasks.length > 0 ? Math.round((completedTasks / allTasks.length) * 100) : 0;

    const activeMilestones = analytics.completedAttempts + completedTasks;
    const weakestTopics = gaps
      .filter((g) => g.level === 'Critical Gap' || g.level === 'Needs Revision')
      .slice(0, 2);

    const donutData =
      totalTopics > 0
        ? [
            { name: 'Strong', value: strongCount || 0, color: '#34d399' },
            { name: 'Developing', value: developingCount || 0, color: '#38bdf8' },
            { name: 'Needs Work', value: needsWorkCount || 0, color: '#fb923c' },
          ].filter((d) => d.value > 0)
        : [{ name: 'Pending', value: 1, color: '#334155' }];

    return {
      strongCount,
      developingCount,
      needsWorkCount,
      totalTopics,
      masteryPct,
      allTasks,
      completedTasks,
      plannerPct,
      activeMilestones,
      weakestTopics,
      donutData,
    };
  }, [analytics, studyPlans]);

  const achievements = useMemo(() => {
    const completed = attempts.filter((a) => a.status === 'graded' || a.status === 'submitted');
    const passed = completed.filter((a) => a.passed);
    const cleanIntegrity = completed.filter((a) => a.integrityEventsCount === 0);
    const highScores = completed.filter((a) => a.percentage >= 85);

    return [
      {
        id: 'first_exam',
        title: 'First Examination Completed',
        description: 'Submit and evaluate your first proctored examination on ExamNexus AI.',
        unlocked: completed.length >= 1,
        progress: `${Math.min(completed.length, 1)} / 1 exam`,
        accent: 'from-cyan-500/30 to-blue-600/20 border-cyan-400/30',
      },
      {
        id: 'passing_scholar',
        title: 'Passing Scholar',
        description: 'Achieve a passing score on a published university assessment.',
        unlocked: passed.length >= 1,
        progress: `${passed.length} passed`,
        accent: 'from-emerald-500/25 to-teal-600/20 border-emerald-400/30',
      },
      {
        id: 'distinction',
        title: 'Academic Distinction (85%+)',
        description: 'Score 85% or higher on any graded examination.',
        unlocked: highScores.length >= 1,
        progress:
          completed.length > 0
            ? `Best ${Math.max(...completed.map((a) => Math.round(a.percentage)))}%`
            : 'No attempts yet',
        accent: 'from-violet-500/30 to-indigo-600/20 border-violet-400/30',
      },
      {
        id: 'topic_master',
        title: 'Topic Mastery Pioneer',
        description: 'Reach Strong mastery status on at least 2 curriculum topics.',
        unlocked: overviewMetrics.strongCount >= 2,
        progress: `${overviewMetrics.strongCount} / 2 strong topics`,
        accent: 'from-blue-500/30 to-cyan-600/20 border-blue-400/30',
      },
      {
        id: 'integrity_champion',
        title: 'Integrity Honor Roll',
        description: 'Complete an examination with zero proctoring integrity alerts.',
        unlocked: cleanIntegrity.length >= 1,
        progress: `${cleanIntegrity.length} clean session(s)`,
        accent: 'from-teal-500/25 to-emerald-600/20 border-teal-400/30',
      },
      {
        id: 'study_planner',
        title: 'Disciplined Study Planner',
        description: 'Complete at least 3 adaptive study planner milestones.',
        unlocked: overviewMetrics.completedTasks >= 3,
        progress: `${overviewMetrics.completedTasks} / 3 tasks completed`,
        accent: 'from-amber-500/25 to-orange-600/20 border-amber-400/30',
      },
    ];
  }, [attempts, overviewMetrics.strongCount, overviewMetrics.completedTasks]);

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

  const nameParts = profile.displayName
    .trim()
    .split(/\s+/)
    .filter((part) => !/^(dr|prof|mr|mrs|ms|mx)\.?$/i.test(part));
  const firstName = nameParts[0] || profile.displayName.split(' ')[0] || 'Student';

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200 flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="text-xs underline shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {planFeedback && (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200 flex items-center justify-between gap-3">
          <span>{planFeedback}</span>
          <button
            type="button"
            onClick={() => setPlanFeedback(null)}
            className="text-xs underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB: Student Liquid Glass Overview Dashboard */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Welcome Hero Banner */}
          <section className="surface-dark relative overflow-hidden rounded-3xl border border-blue-400/30 shadow-[0_20px_50px_-24px_rgba(37,99,235,0.45)]">
            <img
              src={welcomeBannerWave}
              alt=""
              className="absolute inset-0 w-full h-full object-cover object-center opacity-60"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-blue-700/88 via-indigo-700/80 to-cyan-700/72" />
            <div className="relative z-10 px-6 py-7 sm:px-8 sm:py-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <p className="text-xs font-mono uppercase tracking-[0.2em] text-cyan-300">
                  {profile.srn ? `SRN ${profile.srn}` : 'Student Portal'} ·{' '}
                  {profile.section || 'Section A'} · {profile.department}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  Welcome back, {firstName}!
                </h2>
                <p className="text-sm text-slate-200/90">
                  Continue your learning journey towards excellence. Launch live assessments, drop
                  PDF notes for multi-format AI drills, or track topic mastery.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (exams[0] && exams[0].questionCount > 0) {
                      onLaunchExam(exams[0]);
                    } else {
                      onTabChange?.('exams');
                    }
                  }}
                  className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                >
                  Launch Examination
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange?.('practice')}
                  className="liquid-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-cyan-100 cursor-pointer"
                >
                  <UploadCloud className="w-4 h-4 text-cyan-300" />
                  PDF Practice Lab
                </button>
              </div>
            </div>
          </section>

          {/* 4 Glowing Liquid Glass KPI Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="liquid-glass rounded-2xl p-5 flex items-center gap-4 border border-cyan-400/20">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-cyan-400/25 to-blue-600/30 border border-cyan-400/35 flex items-center justify-center shrink-0">
                <Trophy className="w-6 h-6 text-cyan-300" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-slate-400">Overall Accuracy</p>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">
                  {analytics.completedAttempts > 0 ? `${analytics.averageScore}%` : '—'}
                </p>
                <p className="text-xs text-emerald-300">
                  {analytics.completedAttempts > 0
                    ? `Pass rate ${analytics.passRate}%`
                    : 'Complete an exam'}
                </p>
              </div>
            </div>

            <div className="liquid-glass rounded-2xl p-5 flex items-center gap-4 border border-blue-400/20">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-400/25 to-violet-600/30 border border-blue-400/35 flex items-center justify-center shrink-0">
                <Target className="w-6 h-6 text-blue-300" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-slate-400">Topics Mastered</p>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">
                  {overviewMetrics.strongCount} / {Math.max(overviewMetrics.totalTopics, 1)}
                </p>
                <p className="text-xs text-cyan-300">
                  {overviewMetrics.developingCount} developing
                </p>
              </div>
            </div>

            <div className="liquid-glass rounded-2xl p-5 flex items-center gap-4 border border-amber-400/20">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-400/25 to-orange-600/30 border border-amber-400/35 flex items-center justify-center shrink-0">
                <Flame className="w-6 h-6 text-amber-300" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-slate-400">Study Momentum</p>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">
                  {overviewMetrics.activeMilestones} Actions
                </p>
                <p className="text-xs text-amber-300">
                  {analytics.completedAttempts} exams · {overviewMetrics.completedTasks} tasks
                </p>
              </div>
            </div>

            <div className="liquid-glass rounded-2xl p-5 flex items-center gap-4 border border-violet-400/20">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-violet-400/25 to-indigo-600/30 border border-violet-400/35 flex items-center justify-center shrink-0">
                <Calendar className="w-6 h-6 text-violet-300" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-slate-400">Published Exams</p>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">
                  {exams.length} Ready
                </p>
                <p className="text-xs text-slate-300 truncate">
                  {exams[0]?.subject || 'Curriculum catalog'}
                </p>
              </div>
            </div>
          </section>

          {/* 3-Panel Mid Row: Performance Overview + Topic Mastery Donut + AI Learning Assistant */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Performance Overview Area Chart */}
            <div className="xl:col-span-5 liquid-glass rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-white">
                    Performance Overview
                  </h3>
                  <p className="text-xs text-slate-400">Graded score progression</p>
                </div>
                {analytics.completedAttempts > 0 && (
                  <span className="font-mono text-xs text-emerald-300 bg-emerald-500/12 border border-emerald-400/25 px-2.5 py-1 rounded-lg tabular-nums">
                    Avg {analytics.averageScore}%
                  </span>
                )}
              </div>

              <div className="h-52 w-full">
                {analytics.recentTrend.length === 0 ? (
                  <div className="h-full rounded-xl border border-white/[0.06] bg-white/[0.02] flex flex-col items-center justify-center text-center p-4 text-xs text-slate-400">
                    <TrendingUp className="w-6 h-6 text-cyan-300/60 mb-2" />
                    Complete your first exam to chart live accuracy trends.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={analytics.recentTrend}
                      margin={{ top: 8, right: 8, left: -24, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="scoreWaveGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.45} />
                          <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <XAxis
                        dataKey="label"
                        tick={{ fill: theme === 'light' ? '#475569' : '#94a3b8', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        domain={[0, 100]}
                        tick={{ fill: theme === 'light' ? '#475569' : '#94a3b8', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: theme === 'light' ? '#ffffff' : '#0b1533',
                          border:
                            theme === 'light'
                              ? '1px solid rgba(15,23,42,0.14)'
                              : '1px solid rgba(56,189,248,0.28)',
                          borderRadius: '12px',
                          fontSize: '12px',
                          color: theme === 'light' ? '#0f172a' : '#f8fafc',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="score"
                        name="Your Score (%)"
                        stroke="#38bdf8"
                        strokeWidth={2.5}
                        fill="url(#scoreWaveGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Topic Mastery Donut Chart */}
            <div className="xl:col-span-4 liquid-glass rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-semibold text-white">Topic Mastery</h3>
                <p className="text-xs text-slate-400">Evidence-gated competency split</p>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="relative w-40 h-40 shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={overviewMetrics.donutData}
                        dataKey="value"
                        cx="50%"
                        cy="50%"
                        innerRadius={48}
                        outerRadius={68}
                        paddingAngle={3}
                        stroke="none"
                      >
                        {overviewMetrics.donutData.map((entry, idx) => (
                          <Cell key={idx} fill={entry.color} />
                        ))}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="font-mono text-2xl font-bold text-white tabular-nums">
                      {overviewMetrics.masteryPct}%
                    </span>
                    <span className="text-[10px] text-slate-400">Mastery</span>
                  </div>
                </div>

                <div className="flex-1 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-slate-200">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                      Strong
                    </span>
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {overviewMetrics.strongCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-slate-200">
                      <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
                      Developing
                    </span>
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {overviewMetrics.developingCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-slate-200">
                      <span className="w-2.5 h-2.5 rounded-full bg-orange-400" />
                      Needs Work
                    </span>
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {overviewMetrics.needsWorkCount}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onTabChange?.('analytics')}
                    className="pt-2 text-cyan-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    Full diagnostics <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>

            {/* AI Learning Assistant Glow Card */}
            <div className="surface-dark xl:col-span-3 rounded-2xl p-5 bg-gradient-to-br from-blue-600 via-indigo-600 to-violet-600 border border-indigo-300/35 backdrop-blur-xl flex flex-col justify-between gap-4 shadow-[0_18px_46px_-20px_rgba(79,70,229,0.5)]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Brain className="w-5 h-5 text-cyan-200" />
                  <h3 className="font-display text-base font-semibold text-white">
                    AI Learning Hub
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-cyan-100">Ready</span>
              </div>

              <div className="rounded-xl bg-slate-950/30 border border-white/15 p-3.5 text-xs text-slate-100 leading-relaxed">
                {overviewMetrics.weakestTopics.length > 0 ? (
                  <>
                    Focus next on{' '}
                    <strong className="text-cyan-300">
                      {overviewMetrics.weakestTopics.map((g) => g.topic).join(' & ')}
                    </strong>{' '}
                    to boost your accuracy above 85%.
                  </>
                ) : (
                  <>
                    Upload lecture PDFs for instant multi-format practice or ask our syllabus-grounded
                    AI tutor conceptual questions.
                  </>
                )}
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => onTabChange?.('adaptive')}
                  className="liquid-btn-primary w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                >
                  Open Study Planner
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange?.('assistant')}
                  className="liquid-btn-secondary w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium text-cyan-100 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Ask AI Tutor
                </button>
              </div>
            </div>
          </section>

          {/* 4-Panel Bottom Row: Upcoming Exams + Recommended + Study Planner Ring + Live Activity */}
          <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
            {/* Upcoming Examinations */}
            <div className="liquid-glass rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-white">
                  Upcoming Examinations
                </h3>
                <button
                  type="button"
                  onClick={() => onTabChange?.('exams')}
                  className="text-xs text-cyan-300 hover:underline cursor-pointer"
                >
                  View All →
                </button>
              </div>

              <div className="space-y-2.5">
                {exams.length === 0 ? (
                  <p className="text-xs text-slate-400">No published exams available yet.</p>
                ) : (
                  exams.slice(0, 3).map((exam) => (
                    <div
                      key={exam.id}
                      className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{exam.title}</p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {exam.subject} · {exam.durationMinutes}m · {exam.questionCount} Qs
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onLaunchExam(exam)}
                        disabled={exam.questionCount === 0}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-500/25 hover:bg-blue-500/40 text-cyan-100 text-[11px] font-semibold shrink-0 cursor-pointer disabled:opacity-40"
                      >
                        Start
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Recommended for You */}
            <div className="liquid-glass rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-white">
                  Recommended for You
                </h3>
                <button
                  type="button"
                  onClick={() => onTabChange?.('practice')}
                  className="text-xs text-cyan-300 hover:underline cursor-pointer"
                >
                  Practice →
                </button>
              </div>

              <div className="rounded-xl bg-gradient-to-br from-blue-600/20 to-violet-600/20 border border-blue-400/25 p-4 space-y-2.5">
                <p className="text-xs font-mono uppercase tracking-wider text-cyan-300">
                  {overviewMetrics.weakestTopics[0] ? 'Priority Revision' : 'PDF Question Lab'}
                </p>
                <p className="text-sm font-semibold text-white leading-snug">
                  {overviewMetrics.weakestTopics[0]
                    ? `${overviewMetrics.weakestTopics[0].topic} Mastery Drill`
                    : 'Drag & Drop Any Study PDF'}
                </p>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {overviewMetrics.weakestTopics[0]
                    ? `Current accuracy: ${overviewMetrics.weakestTopics[0].accuracy}%. Run a targeted multi-format drill to close this gap.`
                    : 'Turn lecture notes into MCQ, multi-select, true/false, fill-in-the-blank & essay practice.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onTabChange?.('practice');
                    if (overviewMetrics.weakestTopics[0]) {
                      void handleStartAdaptivePractice(overviewMetrics.weakestTopics[0].topic);
                    }
                  }}
                  className="liquid-btn-primary w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                >
                  Start Learning
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Study Planner Progress Ring */}
            <div className="liquid-glass rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-white">Study Planner</h3>
                <button
                  type="button"
                  onClick={() => onTabChange?.('adaptive')}
                  className="text-xs text-cyan-300 hover:underline cursor-pointer"
                >
                  View Plan →
                </button>
              </div>

              <div className="flex items-center gap-3.5">
                <div className="relative w-16 h-16 shrink-0">
                  <svg viewBox="0 0 64 64" className="w-16 h-16 -rotate-90">
                    <circle
                      cx="32"
                      cy="32"
                      r="26"
                      fill="none"
                      stroke="rgba(148,163,184,0.2)"
                      strokeWidth="6"
                    />
                    <circle
                      cx="32"
                      cy="32"
                      r="26"
                      fill="none"
                      stroke="#34d399"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={`${Math.round((overviewMetrics.plannerPct / 100) * 163.36)} 163.36`}
                    />
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center font-mono text-xs font-bold text-white tabular-nums">
                    {overviewMetrics.plannerPct}%
                  </span>
                </div>

                <div className="flex-1 min-w-0 space-y-1.5">
                  {overviewMetrics.allTasks.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      Generate an adaptive plan from My Results to populate tasks.
                    </p>
                  ) : (
                    overviewMetrics.allTasks.slice(0, 3).map(({ plan, task }) => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => void handleTogglePlanTask(plan, task.id)}
                        className="w-full flex items-center gap-2 text-left text-xs text-slate-200 hover:text-white cursor-pointer"
                      >
                        <span
                          className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 ${
                            task.completed
                              ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/40'
                              : 'border border-white/20 text-transparent'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                        </span>
                        <span
                          className={`truncate ${task.completed ? 'line-through text-slate-500' : ''}`}
                        >
                          {task.title}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Real-Time Activity */}
            <div className="liquid-glass rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-white">Recent Activity</h3>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Synced
                </span>
              </div>

              <div className="space-y-2.5">
                {attempts.length === 0 && studyPlans.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Your submitted assessments and study plan updates will appear here.
                  </p>
                ) : (
                  <>
                    {attempts.slice(0, 2).map((att) => (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => onTabChange?.('attempts')}
                        className="w-full text-left rounded-xl bg-white/[0.025] border border-white/[0.07] p-2.5 hover:bg-white/[0.05] transition-colors cursor-pointer"
                      >
                        <p className="text-xs font-medium text-white truncate">{att.examTitle}</p>
                        <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                          {att.status === 'in_progress'
                            ? 'In progress'
                            : `Scored ${att.percentage}% (${att.score}/${att.maxScore})`}
                        </p>
                      </button>
                    ))}
                    {studyPlans.slice(0, 1).map((plan) => (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => onTabChange?.('adaptive')}
                        className="w-full text-left rounded-xl bg-white/[0.025] border border-white/[0.07] p-2.5 hover:bg-white/[0.05] transition-colors cursor-pointer"
                      >
                        <p className="text-xs font-medium text-cyan-200 truncate">
                          Study Plan: {plan.examTitle}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Target {plan.targetScore}% · {getPlanTasks(plan).length} milestones
                        </p>
                      </button>
                    ))}
                  </>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB: Available Examinations */}
      {activeTab === 'exams' && (
        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold text-white">
                Published Examinations
              </h2>
              <p className="text-sm text-slate-400">
                Launch timed, autosaved assessments with server evaluation and diagnostic scorecards.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search exams or subjects..."
                  className="liquid-input pl-9 pr-3 py-2 rounded-xl text-sm w-56"
                />
              </div>

              <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
                {(['all', 'foundational', 'intermediate', 'advanced'] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setDifficultyFilter(level)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                      difficultyFilter === level
                        ? 'bg-blue-500/30 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredExams.length === 0 ? (
            <div className="liquid-glass rounded-2xl p-10 text-center space-y-3">
              <BookOpen className="w-8 h-8 text-cyan-300/70 mx-auto" />
              <h3 className="font-display text-base font-semibold text-white">
                No Published Examinations Found
              </h3>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                {exams.length === 0
                  ? 'No examinations have been published yet. Faculty or Admins can create exams or seed the demo curriculum from the Faculty/Admin Portal.'
                  : 'Try adjusting your search query or difficulty filter.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredExams.map((exam) => {
                const prior = attempts.filter(
                  (a) => a.examId === exam.id && (a.status === 'graded' || a.status === 'submitted')
                );
                const bestScore =
                  prior.length > 0 ? Math.max(...prior.map((p) => Number(p.percentage) || 0)) : null;

                return (
                  <article
                    key={exam.id}
                    className="liquid-glass rounded-2xl p-6 flex flex-col justify-between gap-5"
                  >
                    <div className="space-y-3">
                      <div className="text-xs text-slate-400">
                        {exam.subject} · <span className="capitalize">{exam.difficulty}</span>
                        {exam.proctoringEnabled ? ' · Proctored' : ''}
                        {exam.negativeMarking ? ` · -${exam.negativeMarking}x Penalty` : ''}
                        {exam.isDemo ? ' · Seeded Demo' : ''}
                      </div>

                      <h3 className="font-display text-lg font-semibold text-white leading-snug">
                        {exam.title}
                      </h3>

                      <p className="text-sm text-slate-300 leading-relaxed line-clamp-3">
                        {exam.description || 'Comprehensive curriculum assessment.'}
                      </p>
                    </div>

                    <div className="space-y-4 pt-3 border-t border-white/[0.08]">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-cyan-300" />
                          {exam.durationMinutes} min · {exam.questionCount} questions
                        </span>
                        <span>Pass {exam.passingScore}%</span>
                      </div>

                      {bestScore !== null && (
                        <div className="text-xs text-emerald-300 tabular-nums flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Best score: {bestScore}% ({prior.length} attempt
                          {prior.length > 1 ? 's' : ''})
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => onLaunchExam(exam)}
                        disabled={exam.questionCount === 0}
                        className="liquid-btn-primary w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-white cursor-pointer disabled:opacity-40"
                      >
                        {exam.questionCount === 0 ? 'Awaiting Questions' : 'Start Examination'}
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB: PDF Drag & Drop + Interactive Multi-Format Practice Runner */}
      {activeTab === 'practice' && (
        <section className="space-y-6">
          {/* Student Drag-and-Drop PDF Question Generator (All 6 Formats) */}
          <PdfDragDropGenerator
            mode="student"
            defaultSubject={exams[0]?.subject || 'Computer Science'}
            onStudentLaunchPractice={(qs, title) => {
              const groupedDeck = groupQuestionsBySection(qs).ordered;
              setPracticeDeck(groupedDeck);
              setPracticeDeckLabel(`PDF Drill: ${title}`);
              setPracticeIdx(0);
              setPracticeChoice(null);
              setPracticeMultiChoices([]);
              setPracticeText('');
              setPracticeChecked(false);
              setPracticeShowAnswer(false);
              setPracticeCorrectCount(0);
              setPracticeAttemptedCount(0);
              setPlanFeedback(
                `Loaded ${groupedDeck.length} section-organized practice questions generated from "${title}".`
              );
            }}
          />

          <div className="liquid-glass rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Target className="w-5 h-5 text-cyan-300" />
                <h2 className="font-display text-xl font-semibold text-white">
                  Adaptive Practice Engine
                </h2>
              </div>
              <p className="text-sm text-slate-400">
                Or assemble an adaptive drill directly from published course question banks
                prioritizing your weakest topics.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={practiceFocusTopic}
                onChange={(e) => setPracticeFocusTopic(e.target.value)}
                className="liquid-input rounded-xl px-3.5 py-2 text-sm"
              >
                <option value="ALL">All Priority Topics (Adaptive)</option>
                {analytics.knowledgeGaps.map((g) => (
                  <option key={g.topic} value={g.topic}>
                    {g.topic} ({g.level})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => void handleStartAdaptivePractice()}
                disabled={practiceLoading || exams.length === 0}
                className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4" />
                {practiceLoading ? 'Building Drill...' : 'Launch Adaptive Drill'}
              </button>
            </div>
          </div>

          {practiceDeck.length > 0 && practiceDeck[practiceIdx] ? (
            (() => {
              const practiceGrouped = groupQuestionsBySection(practiceDeck);
              const activeSectionKey = practiceGrouped.sections.find((s) =>
                s.indices.includes(practiceIdx)
              )?.key;
              return (
            <div className="liquid-glass rounded-2xl p-7 space-y-6">
              {practiceGrouped.sections.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {practiceGrouped.sections.map((sec) => {
                    const isSecActive = sec.key === activeSectionKey;
                    return (
                      <button
                        key={sec.key}
                        type="button"
                        onClick={() => {
                          setPracticeIdx(sec.indices[0]);
                          setPracticeChoice(null);
                          setPracticeMultiChoices([]);
                          setPracticeText('');
                          setPracticeChecked(false);
                          setPracticeShowAnswer(false);
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                          isSecActive
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                            : 'bg-white/[0.03] border-white/[0.1] text-slate-300 hover:border-cyan-400/50'
                        }`}
                      >
                        {sec.shortLabel} ({sec.items.length})
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
                <div className="text-xs text-slate-400">
                  <span className="text-cyan-300 font-semibold">{practiceDeckLabel}</span> · Item{' '}
                  {practiceIdx + 1} of {practiceDeck.length} ·{' '}
                  {practiceDeck[practiceIdx].type.replace('_', ' ')} ·{' '}
                  {practiceDeck[practiceIdx].topic} ·{' '}
                  <span className="capitalize">{practiceDeck[practiceIdx].difficulty}</span>
                  {practiceDeck[practiceIdx].sourcePage
                    ? ` · ${practiceDeck[practiceIdx].sourcePage}`
                    : ''}
                </div>
                <div className="font-mono text-xs text-cyan-300 tabular-nums">
                  Session Accuracy: {practiceCorrectCount}/{practiceAttemptedCount}
                </div>
              </div>

              <h3 className="text-lg font-medium text-white leading-relaxed">
                {practiceDeck[practiceIdx].prompt}
              </h3>

              {practiceDeck[practiceIdx].type === 'multi_select' ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-cyan-300">Select all options that apply:</p>
                  {practiceDeck[practiceIdx].options.map((opt, oIdx) => {
                    const isSelected = practiceMultiChoices.includes(oIdx);
                    const isRight = (practiceDeck[practiceIdx].correctIndices || []).includes(oIdx);
                    return (
                      <button
                        key={oIdx}
                        type="button"
                        disabled={practiceChecked}
                        onClick={() =>
                          setPracticeMultiChoices((prev) =>
                            prev.includes(oIdx)
                              ? prev.filter((idx) => idx !== oIdx)
                              : [...prev, oIdx].sort((a, b) => a - b)
                          )
                        }
                        className={`w-full text-left rounded-xl p-4 border text-sm transition-colors flex items-center gap-3 cursor-pointer ${
                          practiceChecked && isRight
                            ? 'border-emerald-400/50 bg-emerald-500/12 text-emerald-100'
                            : practiceChecked && isSelected && !isRight
                              ? 'border-rose-400/50 bg-rose-500/12 text-rose-100'
                              : isSelected
                                ? 'border-cyan-400/60 bg-cyan-500/12 text-white'
                                : 'border-white/[0.09] bg-white/[0.025] text-slate-200 hover:bg-white/[0.05]'
                        }`}
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-cyan-300 shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <span>
                          <span className="font-mono text-xs text-slate-400 mr-2">
                            {String.fromCharCode(65 + oIdx)}.
                          </span>
                          {opt}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : practiceDeck[practiceIdx].type === 'mcq' ||
                practiceDeck[practiceIdx].type === 'true_false' ? (
                <div className="space-y-2.5">
                  {practiceDeck[practiceIdx].options.map((opt, oIdx) => {
                    const isSelected = practiceChoice === oIdx;
                    const isRight = practiceDeck[practiceIdx].correctIndex === oIdx;
                    return (
                      <button
                        key={oIdx}
                        type="button"
                        disabled={practiceChecked}
                        onClick={() => setPracticeChoice(oIdx)}
                        className={`w-full text-left rounded-xl p-4 border text-sm transition-colors cursor-pointer ${
                          practiceChecked && isRight
                            ? 'border-emerald-400/50 bg-emerald-500/12 text-emerald-100'
                            : practiceChecked && isSelected && !isRight
                              ? 'border-rose-400/50 bg-rose-500/12 text-rose-100'
                              : isSelected
                                ? 'border-cyan-400/60 bg-cyan-500/12 text-white'
                                : 'border-white/[0.09] bg-white/[0.025] text-slate-200 hover:bg-white/[0.05]'
                        }`}
                      >
                        <span className="font-mono text-xs text-slate-400 mr-3">
                          {String.fromCharCode(65 + oIdx)}.
                        </span>
                        {opt}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <textarea
                  rows={practiceDeck[practiceIdx].type === 'descriptive' ? 6 : 3}
                  disabled={practiceChecked}
                  value={practiceText}
                  onChange={(e) => setPracticeText(e.target.value)}
                  placeholder={
                    practiceDeck[practiceIdx].type === 'fill_blank'
                      ? 'Type the exact missing term or phrase...'
                      : 'Write your structured answer to check against the reference solution...'
                  }
                  className="liquid-input w-full rounded-xl p-4 text-sm"
                />
              )}

              {(practiceChecked || practiceShowAnswer) && (
                <div className="rounded-xl border border-cyan-400/25 bg-cyan-500/8 p-4 space-y-2 text-sm">
                  <p className="text-xs font-semibold text-cyan-300">
                    Reference Answer ({practiceDeck[practiceIdx].sourcePage || 'Page 1'}):{' '}
                    {practiceDeck[practiceIdx].correctAnswerText ||
                      (practiceDeck[practiceIdx].options.length > 0 &&
                      practiceDeck[practiceIdx].correctIndex >= 0
                        ? `${String.fromCharCode(65 + practiceDeck[practiceIdx].correctIndex)}. ${practiceDeck[practiceIdx].options[practiceDeck[practiceIdx].correctIndex]}`
                        : 'Verified solution')}
                  </p>
                  <p className="text-slate-200 leading-relaxed">
                    {practiceDeck[practiceIdx].explanation}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleCheckPracticeItem}
                    disabled={practiceChecked}
                    className="liquid-btn-primary px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    Check Answer
                  </button>
                  <button
                    type="button"
                    onClick={() => setPracticeShowAnswer((v) => !v)}
                    className="liquid-btn-secondary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-medium text-cyan-200 cursor-pointer"
                  >
                    {practiceShowAnswer ? (
                      <>
                        <EyeOff className="w-4 h-4" />
                        Hide Answer
                      </>
                    ) : (
                      <>
                        <Eye className="w-4 h-4" />
                        Show Answer &amp; Page
                      </>
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (practiceIdx < practiceDeck.length - 1) {
                      setPracticeIdx((i) => i + 1);
                      setPracticeChoice(null);
                      setPracticeMultiChoices([]);
                      setPracticeText('');
                      setPracticeChecked(false);
                      setPracticeShowAnswer(false);
                    } else {
                      setPracticeDeck([]);
                    }
                  }}
                  className="liquid-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-slate-200 cursor-pointer"
                >
                  {practiceIdx < practiceDeck.length - 1 ? 'Next Practice Item' : 'Finish Drill'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
              );
            })()
          ) : (
            <div className="liquid-glass rounded-2xl p-9 text-center space-y-2 text-sm text-slate-400">
              <p className="text-white font-medium">Ready for targeted practice</p>
              <p>
                Drop a study PDF above to generate multi-format questions (MCQ, Multi-Select,
                True/False, Fill-in-the-Blank, Short Answer, Essay) or click{' '}
                <strong>Launch Adaptive Drill</strong>.
              </p>
            </div>
          )}
        </section>
      )}

      {/* TAB: Analytics, 5-Tier Knowledge-Gap Intelligence & Learning Recovery */}
      {activeTab === 'analytics' && (
        <section className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold text-white">
                Performance Analytics &amp; Knowledge-Gap Intelligence
              </h2>
              <p className="text-sm text-slate-400">
                Evidence-gated mastery classification calculated strictly from your graded attempts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={attempts.length === 0}
                className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={attempts.length === 0}
                className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-40"
              >
                <Printer className="w-3.5 h-3.5" />
                Print PDF
              </button>
              <button
                type="button"
                onClick={() => void loadData()}
                className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-200 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </button>
            </div>
          </div>

          <AnalyticsCharts analytics={analytics} scopeLabel="Student performance" />

          {/* 5-Tier Knowledge-Gap Diagnostics */}
          <div className="space-y-4">
            <h3 className="font-display text-lg font-semibold text-white">
              Evidence-Gated Topic Diagnostics
            </h3>
            {analytics.knowledgeGaps.length === 0 ? (
              <div className="liquid-glass rounded-2xl p-6 text-sm text-slate-400">
                Complete at least one examination to unlock 5-tier topic diagnostics (Strong,
                Developing, Needs Revision, Critical Gap, or Insufficient Evidence).
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {analytics.knowledgeGaps.map((gap) => (
                  <div key={gap.topic} className="liquid-glass rounded-2xl p-5 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-base font-semibold text-white">{gap.topic}</p>
                        <p className={`text-xs font-semibold ${GAP_STYLE[gap.level]}`}>
                          {gap.level} · {gap.accuracy}% ({gap.questionExposure} items evaluated)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onTabChange?.('practice');
                          void handleStartAdaptivePractice(gap.topic);
                        }}
                        className="liquid-btn-secondary px-3 py-1.5 rounded-lg text-xs text-cyan-200 shrink-0 cursor-pointer"
                      >
                        Practice Topic
                      </button>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">{gap.reasoning}</p>
                    <p className="text-xs text-slate-400 border-t border-white/[0.07] pt-2">
                      Next step: {gap.recommendedAction}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Learning Recovery Comparison */}
          {analytics.learningRecovery.length > 0 && (
            <div className="liquid-glass rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-emerald-300" />
                <h3 className="font-display text-base font-semibold text-white">
                  Learning Recovery Progress (Reassessment Comparison)
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {analytics.learningRecovery.map((rec) => (
                  <div
                    key={rec.examId}
                    className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4 flex items-center justify-between gap-4"
                  >
                    <div>
                      <p className="text-sm font-medium text-white">{rec.examTitle}</p>
                      <p className="text-xs text-slate-400 tabular-nums">
                        First: {rec.firstScore}% · Latest: {rec.latestScore}% ({rec.attemptCount}{' '}
                        attempts)
                      </p>
                    </div>
                    <span
                      className={`font-mono text-sm font-bold tabular-nums ${
                        rec.delta >= 0 ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {rec.delta >= 0 ? `+${rec.delta}%` : `${rec.delta}%`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB: Editable Adaptive Study Planner */}
      {activeTab === 'adaptive' && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Brain className="w-5 h-5 text-violet-300" />
              <div>
                <h2 className="font-display text-xl font-semibold text-white">
                  Interactive Adaptive Study Planner
                </h2>
                <p className="text-xs text-slate-400">
                  Build personalized revision roadmaps from your exam scores or custom study sprints, track progress live, and jump directly into topic drills.
                </p>
              </div>
            </div>

            {overviewMetrics.allTasks.length > 0 && (
              <div className="liquid-glass rounded-xl px-4 py-2.5 flex items-center gap-3">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-slate-400">
                    Overall Progress
                  </p>
                  <p className="font-mono text-sm font-bold text-cyan-300 tabular-nums">
                    {overviewMetrics.completedTasks}/{overviewMetrics.allTasks.length} tasks ({overviewMetrics.plannerPct}%)
                  </p>
                </div>
                <div className="w-24 h-2 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all"
                    style={{ width: `${overviewMetrics.plannerPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {planFeedback && (
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
              {planFeedback}
            </div>
          )}

          {/* Direct Adaptive Plan Builder Studio */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={(e) => void handleCreateCustomAdaptivePlan(e)}
              className="lg:col-span-7 liquid-glass rounded-2xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-cyan-300" />
                  Create AI Adaptive Study Roadmap
                </h3>
                <span className="text-[11px] font-mono text-cyan-300">Fast AI Sprint</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="sm:col-span-2 space-y-1 text-xs text-slate-400">
                  <span>Study Goal / Exam Title</span>
                  <input
                    type="text"
                    required
                    value={customPlanTitle}
                    onChange={(e) => setCustomPlanTitle(e.target.value)}
                    placeholder="e.g., Distributed Systems Midterm Sprint"
                    className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm"
                  />
                </label>
                <label className="space-y-1 text-xs text-slate-400">
                  <span>Target Score (%)</span>
                  <input
                    type="number"
                    min={50}
                    max={100}
                    value={customPlanTarget}
                    onChange={(e) =>
                      setCustomPlanTarget(Math.min(100, Math.max(50, Number(e.target.value) || 85)))
                    }
                    className="liquid-input w-full rounded-xl px-3.5 py-2 text-sm font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs text-slate-400">
                  <span>Focus Topics (comma-separated)</span>
                  <input
                    type="text"
                    value={customPlanTopics}
                    onChange={(e) => setCustomPlanTopics(e.target.value)}
                    placeholder="e.g., Raft Consensus, TLS Handshake, Indexing"
                    className="liquid-input w-full rounded-xl px-3.5 py-2 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs text-slate-400">
                  <span>Schedule / Study Notes (optional)</span>
                  <input
                    type="text"
                    value={customPlanNotes}
                    onChange={(e) => setCustomPlanNotes(e.target.value)}
                    placeholder="e.g., 45 mins/day for next 5 days"
                    className="liquid-input w-full rounded-xl px-3.5 py-2 text-xs"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={buildingCustomPlan || !customPlanTitle.trim()}
                className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4" />
                {buildingCustomPlan ? 'Generating Interactive Plan...' : 'Build Interactive Study Plan'}
              </button>
            </form>

            {/* Quick Generate From Completed Exam Attempts */}
            <div className="lg:col-span-5 liquid-glass rounded-2xl p-6 space-y-4">
              <h3 className="font-display text-base font-semibold text-white flex items-center gap-2">
                <Target className="w-4 h-4 text-emerald-300" />
                Diagnose &amp; Build From Exam Results
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Pick any graded attempt to auto-target weak topics into an interactive study checklist.
              </p>
              {attempts.filter((a) => a.status === 'graded' || a.status === 'submitted').length ===
              0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 text-xs text-slate-400">
                  Complete an examination first, or create a custom sprint on the left anytime.
                </div>
              ) : (
                <div className="space-y-3">
                  <select
                    value={selectedAttemptForPlan}
                    onChange={(e) => setSelectedAttemptForPlan(e.target.value)}
                    className="liquid-input w-full rounded-xl px-3.5 py-2.5 text-xs"
                  >
                    <option value="">Select completed examination...</option>
                    {attempts
                      .filter((a) => a.status === 'graded' || a.status === 'submitted')
                      .map((att) => (
                        <option key={att.id} value={att.id}>
                          {att.examTitle} — {att.percentage}% ({att.score}/{att.maxScore})
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedAttemptForPlan || Boolean(generatingPlanId)}
                    onClick={() => {
                      const att = attempts.find((a) => a.id === selectedAttemptForPlan);
                      if (att) void handleGenerateAdaptivePlan(att);
                    }}
                    className="liquid-btn-secondary w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-cyan-200 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-4 h-4" />
                    {generatingPlanId ? 'Building Diagnostic Plan...' : 'Generate Plan From Selected Exam'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {studyPlans.length === 0 ? (
            <div className="liquid-glass rounded-2xl p-7 text-sm text-slate-400">
              No study plans yet. Use <strong className="text-white">Create AI Adaptive Study Roadmap</strong> above to generate your first interactive checklist!
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {studyPlans.map((plan) => {
                const tasks = getPlanTasks(plan);
                const doneCount = tasks.filter((t) => t.completed).length;
                const pct = tasks.length > 0 ? Math.round((doneCount / tasks.length) * 100) : 0;
                const filterMode = planTaskFilter[plan.id] || 'all';
                const visibleTasks = tasks.filter((t) =>
                  filterMode === 'pending' ? !t.completed : filterMode === 'done' ? t.completed : true
                );
                return (
                  <div key={plan.id} className="liquid-glass rounded-2xl p-6 space-y-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <h4 className="font-display text-base font-semibold text-white">
                        {plan.examTitle}
                      </h4>
                      <span className="font-mono text-xs text-cyan-300 tabular-nums shrink-0">
                        Target {plan.targetScore}% · {doneCount}/{tasks.length} done ({pct}%)
                      </span>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-violet-400 via-cyan-400 to-emerald-400 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <p className="text-sm text-slate-300 leading-relaxed">{plan.summary}</p>

                    {plan.weakTopics.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-amber-300 font-medium">
                          Priority Topics:
                        </span>
                        {plan.weakTopics.map((wt) => (
                          <button
                            key={wt}
                            type="button"
                            onClick={() => {
                              onTabChange?.('practice');
                              void handleStartAdaptivePractice(wt);
                            }}
                            className="px-2 py-0.5 rounded-md text-[11px] bg-amber-500/12 border border-amber-400/25 text-amber-200 hover:bg-amber-500/22 transition-colors cursor-pointer"
                            title={`Launch adaptive practice drill for ${wt}`}
                          >
                            {wt} →
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Filter Tabs */}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                      <div className="flex items-center gap-1.5">
                        {(['all', 'pending', 'done'] as const).map((modeKey) => (
                          <button
                            key={modeKey}
                            type="button"
                            onClick={() =>
                              setPlanTaskFilter((prev) => ({ ...prev, [plan.id]: modeKey }))
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] capitalize cursor-pointer border transition-colors ${
                              filterMode === modeKey
                                ? 'bg-cyan-500/20 border-cyan-400/40 text-cyan-200 font-medium'
                                : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                            }`}
                          >
                            {modeKey === 'all'
                              ? `All (${tasks.length})`
                              : modeKey === 'pending'
                                ? `Pending (${tasks.length - doneCount})`
                                : `Done (${doneCount})`}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Editable Checklist */}
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {visibleTasks.length === 0 ? (
                        <p className="text-xs text-slate-400 py-2">
                          No tasks in this filter.
                        </p>
                      ) : (
                        visibleTasks.map((task) => (
                          <div
                            key={task.id}
                            className="flex items-start justify-between gap-3 rounded-xl px-3 py-2 bg-white/[0.02] border border-white/[0.06]"
                          >
                            <button
                              type="button"
                              onClick={() => void handleTogglePlanTask(plan, task.id)}
                              className="flex items-start gap-2.5 text-left flex-1 cursor-pointer"
                            >
                              {task.completed ? (
                                <CheckSquare className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                              )}
                              <div>
                                <p
                                  className={`text-xs leading-relaxed ${
                                    task.completed ? 'line-through text-slate-500' : 'text-slate-200'
                                  }`}
                                >
                                  {task.title}
                                </p>
                                <p className="text-[11px] text-slate-400 font-mono">
                                  {task.topic} · Due {task.dueDate}
                                </p>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeletePlanTask(plan, task.id)}
                              className="p-1 text-slate-500 hover:text-rose-300 cursor-pointer"
                              aria-label="Delete study task"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>

                    {/* Add Custom Task */}
                    <form
                      onSubmit={(e) => void handleAddPlanTask(plan, e)}
                      className="flex flex-wrap sm:flex-nowrap gap-2 pt-2"
                    >
                      <input
                        type="text"
                        value={newTaskTitle[plan.id] || ''}
                        onChange={(e) =>
                          setNewTaskTitle((prev) => ({ ...prev, [plan.id]: e.target.value }))
                        }
                        placeholder="Add custom study milestone..."
                        className="liquid-input flex-1 rounded-xl px-3 py-2 text-xs"
                      />
                      <input
                        type="date"
                        value={newTaskDue[plan.id] || ''}
                        onChange={(e) =>
                          setNewTaskDue((prev) => ({ ...prev, [plan.id]: e.target.value }))
                        }
                        className="liquid-input rounded-xl px-2.5 py-2 text-xs font-mono"
                      />
                      <button
                        type="submit"
                        className="liquid-btn-secondary inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-medium text-cyan-200 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add
                      </button>
                    </form>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB: Grounded AI Learning Assistant (Study Mode Only — Persistent Chat History) */}
      {activeTab === 'assistant' && (
        <section className="space-y-5">
          <div className="liquid-glass rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <MessageSquareText className="w-5 h-5 text-cyan-300" />
                  <h2 className="font-display text-xl font-semibold text-white">
                    Course-Grounded AI Learning Assistant
                  </h2>
                </div>
                <p className="text-sm text-slate-400">
                  Your study conversation stays saved as you switch across My Results, Planner, and Exams.
                </p>
              </div>

              <div className="flex flex-wrap items-end gap-2.5">
                <label className="space-y-1 text-xs text-slate-400 min-w-[220px]">
                  <span>Ground in Course Material</span>
                  <select
                    value={selectedMaterialId}
                    onChange={(e) => setSelectedMaterialId(e.target.value)}
                    className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                  >
                    <option value="">General Curriculum Knowledge</option>
                    {materials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title} ({m.subject})
                      </option>
                    ))}
                  </select>
                </label>

                {assistantMessages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAssistantChat}
                    className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs text-slate-300 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear Chat
                  </button>
                )}
              </div>
            </div>

            {analytics.knowledgeGaps.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {analytics.knowledgeGaps.slice(0, 4).map((g) => (
                  <button
                    key={g.topic}
                    type="button"
                    onClick={() =>
                      setAssistantQuery(
                        `Explain the key concepts and common mistakes in "${g.topic}" with one concrete example.`
                      )
                    }
                    className="liquid-btn-secondary px-3 py-1.5 rounded-lg text-xs text-slate-200 cursor-pointer"
                  >
                    Explain {g.topic}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {[
                  'Summarize key architectural trade-offs and core invariants in Distributed Systems.',
                  'Give me 3 active-recall tips for preparing multi-format technical exams.',
                ].map((starter, sIdx) => (
                  <button
                    key={sIdx}
                    type="button"
                    onClick={() => setAssistantQuery(starter)}
                    className="liquid-btn-secondary px-3 py-1.5 rounded-lg text-xs text-slate-200 cursor-pointer"
                  >
                    {starter.slice(0, 56)}…
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
              {assistantMessages.length === 0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-6 text-sm text-slate-400 flex items-center gap-3">
                  <FileText className="w-5 h-5 text-cyan-300 shrink-0" />
                  <span>
                    Select an uploaded study document above (if available) and ask any conceptual
                    question to receive fast, structured guidance and self-check prompts.
                  </span>
                </div>
              ) : (
                assistantMessages.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl p-4 text-sm leading-relaxed whitespace-pre-wrap ${
                      msg.role === 'student'
                        ? 'bg-blue-500/15 border border-blue-400/25 text-white ml-8'
                        : 'bg-white/[0.03] border border-white/[0.08] text-slate-200 mr-8'
                    }`}
                  >
                    <p className="text-[11px] font-semibold text-cyan-300 mb-1">
                      {msg.role === 'student'
                        ? 'You'
                        : msg.grounded
                          ? 'AI Learning Assistant · Source-Grounded'
                          : 'AI Learning Assistant'}
                    </p>
                    {msg.text}
                  </div>
                ))
              )}
              {assistantBusy && (
                <div className="rounded-xl p-4 text-xs bg-white/[0.03] border border-cyan-400/25 text-cyan-200 mr-8 animate-pulse">
                  AI Learning Assistant is synthesizing a concise explanation...
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <form onSubmit={handleAskAssistant} className="flex gap-2.5 pt-2">
              <input
                type="text"
                required
                minLength={1}
                maxLength={1600}
                value={assistantQuery}
                onChange={(e) => setAssistantQuery(e.target.value)}
                placeholder="Ask a conceptual question about your syllabus or weak topics..."
                className="liquid-input flex-1 rounded-xl px-4 py-2.5 text-sm"
              />
              <button
                type="submit"
                disabled={assistantBusy}
                className="liquid-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                <Send className="w-4 h-4" />
                {assistantBusy ? 'Thinking...' : 'Ask'}
              </button>
            </form>
          </div>
        </section>
      )}

      {/* TAB: Achievements & Milestones */}
      {activeTab === 'achievements' && (
        <section className="space-y-5">
          <div>
            <h2 className="font-display text-xl font-semibold text-white">
              Verified Academic Achievements
            </h2>
            <p className="text-sm text-slate-400">
              Computed live from your real submitted assessments, integrity records, and study
              planner progress.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {achievements.map((item) => (
              <div
                key={item.id}
                className={`rounded-2xl p-5 border backdrop-blur-xl space-y-3 transition-all ${
                  item.unlocked
                    ? `bg-gradient-to-br ${item.accent}`
                    : 'liquid-glass opacity-75 border-white/[0.08]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center">
                    <Award
                      className={`w-5 h-5 ${item.unlocked ? 'text-cyan-200' : 'text-slate-500'}`}
                    />
                  </div>
                  <span
                    className={`font-mono text-[11px] px-2.5 py-1 rounded-lg ${
                      item.unlocked
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                        : 'bg-white/[0.05] text-slate-400'
                    }`}
                  >
                    {item.unlocked ? 'Unlocked' : 'In Progress'}
                  </span>
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-white">{item.title}</h3>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">{item.description}</p>
                </div>
                <p className="text-xs font-mono text-cyan-300 pt-2 border-t border-white/[0.08]">
                  {item.progress}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB: Attempt History */}
      {activeTab === 'attempts' && (
        <section className="space-y-4">
          <h2 className="font-display text-xl font-semibold text-white">Examination History</h2>
          {attempts.length === 0 ? (
            <div className="liquid-glass rounded-2xl p-8 text-sm text-slate-400">
              You have not started any examinations yet.
            </div>
          ) : (
            <div className="liquid-glass rounded-2xl overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                    <th className="py-3.5 px-5 font-medium">Examination</th>
                    <th className="py-3.5 px-4 font-medium">Status</th>
                    <th className="py-3.5 px-4 font-medium text-right">Score</th>
                    <th className="py-3.5 px-4 font-medium text-right">Duration</th>
                    <th className="py-3.5 px-4 font-medium text-right">Integrity</th>
                    <th className="py-3.5 px-5 font-medium text-right">Adaptive Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {attempts.map((att) => (
                    <tr key={att.id} className="hover:bg-white/[0.025] transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="font-medium text-white">{att.examTitle}</div>
                        <div className="text-xs text-slate-400">
                          {att.examSubject}
                          {att.manualReviewPending ? ' · Awaiting Faculty Review' : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 capitalize text-slate-300">
                        {att.status.replace('_', ' ')}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                        {att.status === 'graded' || att.status === 'submitted' ? (
                          <span className={att.passed ? 'text-emerald-300' : 'text-amber-300'}>
                            {att.percentage}% ({att.score}/{att.maxScore})
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-slate-300 tabular-nums">
                        {formatDuration(att.timeSpentSeconds)}
                      </td>
                      <td className="py-3.5 px-4 text-right text-xs tabular-nums">
                        {att.integrityEventsCount === 0 ? (
                          <span className="inline-flex items-center gap-1 text-emerald-300">
                            <ShieldCheck className="w-3.5 h-3.5" /> Clean
                          </span>
                        ) : (
                          <span className="text-amber-300">
                            {att.integrityEventsCount} alert(s)
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        {(att.status === 'graded' || att.status === 'submitted') && (
                          <button
                            type="button"
                            onClick={() => void handleGenerateAdaptivePlan(att)}
                            disabled={generatingPlanId === att.id}
                            className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-cyan-200 whitespace-nowrap cursor-pointer disabled:opacity-50"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            {generatingPlanId === att.id ? 'Generating...' : 'Build Adaptive Plan'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
