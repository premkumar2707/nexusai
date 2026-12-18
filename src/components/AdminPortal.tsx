import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BellPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Download,
  GraduationCap,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Trash2,
  User,
  Users,
  XCircle,
} from 'lucide-react';
import { computeAnalyticsSummary } from '../lib/analytics.ts';
import {
  fetchServerHealth,
  fetchSupabaseStatus,
  syncSnapshotToSupabase,
  type SupabaseStatusReport,
} from '../lib/api-client.ts';
import { buildAttemptsCsv, downloadTextFile, printReportAsPdf } from '../lib/export-reports.ts';
import {
  adminUpdateUserRole,
  createNotification,
  deleteExam,
  listAllAttempts,
  listAllUsersAdmin,
  listAuditLogs,
  listExamQuestions,
  listExams,
  listProctorLogs,
  resetDemoEnvironment,
  seedStarterCurriculum,
  toggleExamResultsPublished,
  updateExamStatus,
} from '../lib/firestore-service.ts';
import { AnalyticsCharts } from './AnalyticsCharts.tsx';
import { IdentityQrCode, SettingsIdentityView } from './SettingsIdentityView.tsx';
import { parseIdentityQrPayload } from '../lib/qrcode.ts';
import type {
  AuditLog,
  Exam,
  ExamAttempt,
  ProctorLog,
  Question,
  UserProfile,
  UserRole,
} from '../types/examnexus.ts';

interface Props {
  profile: UserProfile;
  activeTab: string;
}

const STUDENT_SECTIONS = ['Section A', 'Section B', 'Section C', 'Section D'];

export function AdminPortal({ profile, activeTab }: Props) {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [proctorLogs, setProctorLogs] = useState<ProctorLog[]>([]);
  const [serverHealth, setServerHealth] = useState<{
    status: string;
    aiConfigured: boolean;
    aiProvider?: 'gemini' | 'local-deterministic';
    supabaseConfigured?: boolean;
    activeExamSessions: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseStatusReport | null>(null);
  const [checkingSupabase, setCheckingSupabase] = useState(false);
  const [syncingSupabase, setSyncingSupabase] = useState(false);

  // Pending Faculty Approval Queue State
  const [inspectExamId, setInspectExamId] = useState<string | null>(null);
  const [inspectedQuestions, setInspectedQuestions] = useState<Record<string, Question[]>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [processingExamId, setProcessingExamId] = useState<string | null>(null);

  // Section-Separated Directory Filters & Instant QR Verifier
  const [directorySearch, setDirectorySearch] = useState('');
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');
  const [qrLookupInput, setQrLookupInput] = useState('');

  // Broadcast Notification Form
  const [announceTitle, setAnnounceTitle] = useState('');
  const [announceMessage, setAnnounceMessage] = useState('');
  const [announceRole, setAnnounceRole] = useState<'all' | UserRole>('all');
  const [sendingAnnounce, setSendingAnnounce] = useState(false);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [uList, eList, aList, audList, pList, health] = await Promise.all([
        listAllUsersAdmin(),
        listExams('admin'),
        listAllAttempts(),
        listAuditLogs(),
        listProctorLogs('admin', profile.uid),
        fetchServerHealth().catch(() => null),
      ]);
      setUsers(uList);
      setExams(eList);
      setAttempts(aList);
      setAuditLogs(audList);
      setProctorLogs(pList);
      if (health) setServerHealth(health);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load administrator governance data.');
    } finally {
      setLoading(false);
    }
  }, [profile.uid]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const orgAnalytics = useMemo(() => computeAnalyticsSummary(attempts), [attempts]);
  const demoExamCount = useMemo(() => exams.filter((e) => e.isDemo).length, [exams]);
  const pendingApprovalExams = useMemo(
    () => exams.filter((e) => e.status === 'pending_approval'),
    [exams]
  );

  // Split directory into Students (grouped by Section) vs Faculty vs Admins
  const filteredUsers = useMemo(() => {
    const q = directorySearch.trim().toLowerCase();
    return users.filter((u) => {
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.srn || '').toLowerCase().includes(q) ||
        (u.section || '').toLowerCase().includes(q) ||
        u.department.toLowerCase().includes(q)
      );
    });
  }, [users, directorySearch]);

  const studentGroupsBySection = useMemo(() => {
    const map = new Map<string, UserProfile[]>();
    for (const u of filteredUsers.filter((x) => x.role === 'student')) {
      const sec = u.section?.trim() || 'Section A';
      if (sectionFilter !== 'ALL' && sec !== sectionFilter) continue;
      const arr = map.get(sec) || [];
      arr.push(u);
      map.set(sec, arr);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredUsers, sectionFilter]);

  const facultyMembers = useMemo(
    () => filteredUsers.filter((u) => u.role === 'faculty'),
    [filteredUsers]
  );

  const adminMembers = useMemo(
    () => filteredUsers.filter((u) => u.role === 'admin'),
    [filteredUsers]
  );

  const availableStudentSections = useMemo(() => {
    const set = new Set<string>(STUDENT_SECTIONS);
    users
      .filter((u) => u.role === 'student' && u.section)
      .forEach((u) => set.add(u.section!));
    return Array.from(set).sort();
  }, [users]);

  const qrVerifiedUser = useMemo(() => {
    const parsed = parseIdentityQrPayload(qrLookupInput);
    if (!parsed) return null;
    const match = users.find((u) => (u.srn || '').toUpperCase() === parsed.srn);
    return match ? { user: match, parsed } : { user: null, parsed };
  }, [qrLookupInput, users]);

  const handleToggleInspectExam = async (examId: string) => {
    if (inspectExamId === examId) {
      setInspectExamId(null);
      return;
    }
    setInspectExamId(examId);
    if (!inspectedQuestions[examId]) {
      try {
        const qs = await listExamQuestions(examId);
        setInspectedQuestions((prev) => ({ ...prev, [examId]: qs }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load exam questions.');
      }
    }
  };

  const handleApproveExam = async (exam: Exam) => {
    setProcessingExamId(exam.id);
    setError(null);
    setNotice(null);
    try {
      await updateExamStatus(
        exam.id,
        'published',
        profile,
        exam.title,
        reviewNotes[exam.id]?.trim() || 'Approved by Administrator for student examination.'
      );
      setNotice(
        `Approved "${exam.title}" — it is now live in the Student Portal and notifications were sent.`
      );
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve examination.');
    } finally {
      setProcessingExamId(null);
    }
  };

  const handleReturnExam = async (exam: Exam) => {
    setProcessingExamId(exam.id);
    setError(null);
    setNotice(null);
    try {
      const note =
        reviewNotes[exam.id]?.trim() ||
        'Please review question difficulty balance and resubmit for approval.';
      await updateExamStatus(exam.id, 'draft', profile, exam.title, note);
      setNotice(`Returned "${exam.title}" to Faculty Draft with revision feedback.`);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to return examination.');
    } finally {
      setProcessingExamId(null);
    }
  };

  const handleUserUpdate = async (
    user: UserProfile,
    newRole: UserRole,
    newSection?: string
  ) => {
    setUpdatingUid(user.uid);
    setError(null);
    setNotice(null);
    try {
      await adminUpdateUserRole(user.uid, newRole, user.department, profile, {
        section: newSection ?? user.section,
      });
      setNotice(
        `Updated ${user.displayName} (${newRole}${newSection ? ` · ${newSection}` : ''}).`
      );
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user account.');
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleSeedCurriculum = async () => {
    setSeeding(true);
    setError(null);
    setNotice(null);
    try {
      const count = await seedStarterCurriculum(profile);
      setNotice(`Seeded ${count} demo examinations & sample course material into Firestore.`);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to seed starter curriculum.');
    } finally {
      setSeeding(false);
    }
  };

  const handleResetDemo = async () => {
    setResettingDemo(true);
    setError(null);
    setNotice(null);
    try {
      const res = await resetDemoEnvironment(profile);
      setNotice(
        `Demo reset complete: removed ${res.deletedExams} seeded demo exam(s) and ${res.deletedMaterials} demo material(s). Non-demo records were preserved.`
      );
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset demo environment.');
    } finally {
      setResettingDemo(false);
    }
  };

  const handleCheckSupabase = async () => {
    setCheckingSupabase(true);
    setError(null);
    try {
      const report = await fetchSupabaseStatus();
      setSupabaseStatus(report);
      setNotice(report.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check Supabase status.');
    } finally {
      setCheckingSupabase(false);
    }
  };

  const handleSyncSupabase = async () => {
    setSyncingSupabase(true);
    setError(null);
    setNotice(null);
    try {
      const result = await syncSnapshotToSupabase({
        users: users.map((u) => ({
          uid: u.uid,
          email: u.email,
          displayName: u.displayName,
          role: u.role,
          department: u.department,
        })),
        exams: exams.map((ex) => ({
          id: ex.id,
          title: ex.title,
          subject: ex.subject,
          description: ex.description,
          durationMinutes: ex.durationMinutes,
          passingScore: ex.passingScore,
          difficulty: ex.difficulty,
          status: ex.status,
          shuffleQuestions: ex.shuffleQuestions,
          shuffleOptions: ex.shuffleOptions,
          proctoringEnabled: ex.proctoringEnabled,
          negativeMarking: ex.negativeMarking,
          resultsPublished: ex.resultsPublished,
          isDemo: ex.isDemo,
          createdBy: ex.createdBy,
          creatorName: ex.creatorName,
          questionCount: ex.questionCount,
          totalPoints: ex.totalPoints,
        })),
        attempts: attempts.map((a) => ({
          id: a.id,
          examId: a.examId,
          examTitle: a.examTitle,
          examSubject: a.examSubject,
          studentId: a.studentId,
          studentName: a.studentName,
          status: a.status,
          timeSpentSeconds: a.timeSpentSeconds,
          answers: a.answers as Record<string, unknown>,
          score: a.score,
          maxScore: a.maxScore,
          percentage: a.percentage,
          passed: a.passed,
          topicScores: a.topicScores as Record<string, unknown>,
          integrityEventsCount: a.integrityEventsCount,
          tabSwitches: a.tabSwitches,
          adaptiveSummary: a.adaptiveSummary,
          manualReviewPending: a.manualReviewPending,
          overrideReason: a.overrideReason,
        })),
      });
      setNotice(
        `Synced ${result.syncedUsers} user(s), ${result.syncedExams} exam(s), and ${result.syncedAttempts} attempt(s) to Supabase PostgreSQL.`
      );
      await handleCheckSupabase();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Supabase sync failed.');
    } finally {
      setSyncingSupabase(false);
    }
  };

  const handleSendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!announceTitle.trim() || !announceMessage.trim()) return;
    setSendingAnnounce(true);
    setError(null);
    try {
      await createNotification({
        recipientId: 'all',
        recipientRole: announceRole,
        title: announceTitle.trim(),
        message: announceMessage.trim(),
        category: 'announcement',
        actor: profile,
      });
      setAnnounceTitle('');
      setAnnounceMessage('');
      setNotice(`Broadcast notification dispatched to ${announceRole} accounts.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send broadcast announcement.');
    } finally {
      setSendingAnnounce(false);
    }
  };

  if (activeTab === 'settings') {
    return <SettingsIdentityView profile={profile} />;
  }

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="liquid-glass rounded-2xl p-6 h-32 animate-pulse" />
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

      {/* Executive KPI Row */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="liquid-glass rounded-2xl p-5 space-y-1">
          <p className="text-xs text-slate-400">Pending Approvals</p>
          <p
            className={`font-mono text-2xl font-bold tabular-nums ${
              pendingApprovalExams.length > 0 ? 'text-amber-300' : 'text-emerald-300'
            }`}
          >
            {pendingApprovalExams.length}
          </p>
          <p className="text-xs text-slate-400">Faculty exams awaiting review</p>
        </div>
        <div className="liquid-glass rounded-2xl p-5 space-y-1">
          <p className="text-xs text-slate-400">Registered Accounts</p>
          <p className="font-mono text-2xl font-bold text-white tabular-nums">{users.length}</p>
          <p className="text-xs text-slate-400">
            {users.filter((u) => u.role === 'faculty').length} faculty ·{' '}
            {users.filter((u) => u.role === 'student').length} students
          </p>
        </div>
        <div className="liquid-glass rounded-2xl p-5 space-y-1">
          <p className="text-xs text-slate-400">Published Exams</p>
          <p className="font-mono text-2xl font-bold text-cyan-300 tabular-nums">
            {exams.filter((e) => e.status === 'published').length}
          </p>
          <p className="text-xs text-slate-400">{exams.length} total · {demoExamCount} demo</p>
        </div>
        <div className="liquid-glass rounded-2xl p-5 space-y-1">
          <p className="text-xs text-slate-400">Graded Attempts</p>
          <p className="font-mono text-2xl font-bold text-white tabular-nums">
            {orgAnalytics.completedAttempts}
          </p>
          <p className="text-xs text-slate-400">Pass rate {orgAnalytics.passRate}%</p>
        </div>
        <div className="liquid-glass rounded-2xl p-5 space-y-1">
          <p className="text-xs text-slate-400">Integrity &amp; Audit</p>
          <p className="font-mono text-2xl font-bold text-violet-300 tabular-nums">
            {auditLogs.length}
          </p>
          <p className="text-xs text-slate-400">
            {proctorLogs.filter((l) => l.severity !== 'info').length} proctor alerts
          </p>
        </div>
      </section>

      {/* PENDING FACULTY EXAM APPROVAL QUEUE (Overview + Governance) */}
      {(activeTab === 'overview' || activeTab === 'governance') && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Clock className="w-5 h-5 text-amber-300" />
              <div>
                <h2 className="font-display text-xl font-semibold text-white">
                  Pending Faculty Exam Approval Queue ({pendingApprovalExams.length})
                </h2>
                <p className="text-xs text-slate-400">
                  Faculty-authored exams and questions stay gated here until an Administrator
                  inspects and approves them for Students.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadAdminData()}
              className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs text-slate-200 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Queue
            </button>
          </div>

          {pendingApprovalExams.length === 0 ? (
            <div className="liquid-glass rounded-2xl p-6 flex items-center gap-3 text-sm text-emerald-200 border border-emerald-400/20">
              <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0" />
              <span>
                All caught up! No faculty examinations are currently waiting for approval.
              </span>
            </div>
          ) : (
            <div className="space-y-4">
              {pendingApprovalExams.map((ex) => {
                const isOpen = inspectExamId === ex.id;
                const qs = inspectedQuestions[ex.id] || [];
                const busy = processingExamId === ex.id;
                return (
                  <div
                    key={ex.id}
                    className="liquid-glass rounded-2xl p-5 border border-amber-400/35 bg-amber-500/[0.04] space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-mono uppercase font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/35">
                            Pending Admin Approval
                          </span>
                          <span className="text-xs text-slate-400">{ex.subject}</span>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs text-cyan-300">By {ex.creatorName}</span>
                        </div>
                        <h3 className="font-display text-lg font-bold text-white">{ex.title}</h3>
                        <p className="text-xs text-slate-300 max-w-3xl">{ex.description}</p>
                        <div className="flex flex-wrap gap-4 text-xs text-slate-400 font-mono pt-1">
                          <span>{ex.questionCount} questions</span>
                          <span>{ex.totalPoints} pts</span>
                          <span>{ex.durationMinutes} min</span>
                          <span>Pass {ex.passingScore}%</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleToggleInspectExam(ex.id)}
                          className="liquid-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
                        >
                          {isOpen ? (
                            <>
                              <ChevronUp className="w-3.5 h-3.5" /> Hide Questions
                            </>
                          ) : (
                            <>
                              <ChevronDown className="w-3.5 h-3.5" /> Inspect Questions ({ex.questionCount})
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReturnExam(ex)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-500/15 border border-rose-400/35 text-rose-200 hover:bg-rose-500/25 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Return for Revisions
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApproveExam(ex)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-500/25 border border-emerald-400/45 text-emerald-100 hover:bg-emerald-500/35 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {busy ? 'Publishing...' : 'Approve & Publish to Students'}
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={reviewNotes[ex.id] || ''}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [ex.id]: e.target.value }))
                      }
                      placeholder="Optional approval note or revision instructions for faculty..."
                      className="liquid-input w-full rounded-xl px-3.5 py-2 text-xs"
                    />

                    {isOpen && (
                      <div className="pt-3 border-t border-white/[0.1] space-y-2.5">
                        <p className="text-xs font-semibold text-cyan-200">
                          Question Bank Inspection ({qs.length} items)
                        </p>
                        {qs.length === 0 ? (
                          <p className="text-xs text-slate-400">
                            Loading questions or no questions attached yet.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {qs.map((q, idx) => (
                              <div
                                key={q.id}
                                className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3.5 space-y-1.5"
                              >
                                <div className="flex items-center justify-between text-[10px] font-mono text-cyan-300 uppercase">
                                  <span>
                                    Q{idx + 1} · {q.type.replace('_', ' ')} · {q.difficulty}
                                  </span>
                                  <span>{q.points} pts</span>
                                </div>
                                <p className="text-xs font-medium text-white leading-relaxed">
                                  {q.prompt}
                                </p>
                                <p className="text-[11px] text-emerald-300">
                                  Answer: {q.correctAnswerText}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Demo Environment & Platform Health Controls */}
      {activeTab === 'overview' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 liquid-glass rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <Database className="w-5 h-5 text-cyan-300" />
                <h3 className="font-display text-base font-semibold text-white">
                  Demo Environment &amp; Database Sync
                </h3>
              </div>
              {serverHealth && (
                <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300 font-mono">
                  <Activity className="w-3.5 h-3.5" />
                  API {serverHealth.status} · AI{' '}
                  {serverHealth.aiConfigured ? 'Gemini Active' : 'Local NLP'} · Supabase{' '}
                  {serverHealth.supabaseConfigured ? 'Connected' : 'Migration Ready'}
                </span>
              )}
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              Seed or reset demo examinations across all 6 formats, or sync the live workspace
              snapshot directly to Supabase PostgreSQL.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void handleSeedCurriculum()}
                disabled={seeding}
                className="liquid-btn-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                <Database className="w-4 h-4" />
                {seeding ? 'Seeding...' : 'Seed Demo Curriculum'}
              </button>
              <button
                type="button"
                onClick={() => void handleResetDemo()}
                disabled={resettingDemo || demoExamCount === 0}
                className="liquid-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-amber-200 cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-4 h-4" />
                {resettingDemo ? 'Resetting...' : `Reset Demo (${demoExamCount})`}
              </button>
              <button
                type="button"
                onClick={() => void handleCheckSupabase()}
                disabled={checkingSupabase}
                className="liquid-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-cyan-200 cursor-pointer disabled:opacity-50"
              >
                <Database className="w-4 h-4" />
                {checkingSupabase ? 'Checking...' : 'Verify Supabase'}
              </button>
              <button
                type="button"
                onClick={() => void handleSyncSupabase()}
                disabled={syncingSupabase}
                className="liquid-btn-secondary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-emerald-200 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-4 h-4" />
                {syncingSupabase ? 'Syncing...' : 'Sync to Supabase'}
              </button>
            </div>
            {supabaseStatus && (
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5 text-xs text-slate-300 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-white">
                    Supabase {supabaseStatus.reachable ? 'Reachable' : 'Pending Setup'}
                    {supabaseStatus.projectHost ? ` · ${supabaseStatus.projectHost}` : ''}
                  </span>
                  <span className="font-mono text-cyan-300">
                    {supabaseStatus.tablesReady.length}/
                    {supabaseStatus.tablesReady.length + supabaseStatus.missingTables.length} tables
                    ready
                  </span>
                </div>
                <p className="text-slate-400">{supabaseStatus.message}</p>
              </div>
            )}
          </div>

          <form
            onSubmit={handleSendAnnouncement}
            className="lg:col-span-5 liquid-glass rounded-2xl p-6 space-y-3"
          >
            <div className="flex items-center gap-2">
              <BellPlus className="w-5 h-5 text-violet-300" />
              <h3 className="font-display text-base font-semibold text-white">
                Broadcast Announcement
              </h3>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={announceTitle}
                onChange={(e) => setAnnounceTitle(e.target.value)}
                placeholder="Announcement title..."
                className="liquid-input col-span-2 rounded-xl px-3 py-2 text-xs"
              />
              <select
                value={announceRole}
                onChange={(e) => setAnnounceRole(e.target.value as 'all' | UserRole)}
                className="liquid-input rounded-xl px-2.5 py-2 text-xs capitalize"
              >
                <option value="all">All Users</option>
                <option value="student">Students</option>
                <option value="faculty">Faculty</option>
              </select>
            </div>
            <textarea
              rows={2}
              required
              value={announceMessage}
              onChange={(e) => setAnnounceMessage(e.target.value)}
              placeholder="Write schedule update or system announcement..."
              className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={sendingAnnounce}
              className="liquid-btn-secondary w-full py-2 rounded-xl text-xs font-medium text-cyan-200 cursor-pointer disabled:opacity-60"
            >
              {sendingAnnounce ? 'Dispatching...' : 'Send Notification'}
            </button>
          </form>
        </section>
      )}

      {/* TAB: SECTION-SEPARATED STUDENTS & FACULTY DIRECTORY */}
      {(activeTab === 'overview' || activeTab === 'users') && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-cyan-300" />
              <div>
                <h2 className="font-display text-xl font-semibold text-white">
                  Section-Wise Student Roster &amp; Faculty Directory
                </h2>
                <p className="text-xs text-slate-400">
                  Students organized into distinct section rows alongside dedicated Faculty &amp;
                  Administrator panels, each with scannable SRN QR identity passes.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={directorySearch}
                  onChange={(e) => setDirectorySearch(e.target.value)}
                  placeholder="Search name, SRN, section..."
                  className="liquid-input pl-8 pr-3 py-1.5 rounded-xl text-xs w-52"
                />
              </div>
              <select
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
                className="liquid-input rounded-xl px-3 py-1.5 text-xs"
              >
                <option value="ALL">All Student Sections</option>
                {availableStudentSections.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Instant QR / SRN Identity Pass Verifier */}
          <div className="liquid-glass rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border border-cyan-400/20">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center shrink-0">
                <QrCode className="w-4 h-4 text-cyan-300" />
              </div>
              <input
                type="text"
                value={qrLookupInput}
                onChange={(e) => setQrLookupInput(e.target.value)}
                placeholder="Scan or paste QR payload (EXAMNEXUS://ID?...) or SRN (e.g. PES1UG24CS101) to verify pass..."
                className="liquid-input flex-1 rounded-xl px-3.5 py-2 text-xs font-mono"
              />
            </div>

            {qrLookupInput.trim() && (
              <div className="shrink-0">
                {qrVerifiedUser?.user ? (
                  <div className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-xs text-emerald-200">
                    <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                    <span>
                      <strong>{qrVerifiedUser.user.displayName}</strong> ·{' '}
                      <span className="uppercase font-mono">{qrVerifiedUser.user.role}</span> ·{' '}
                      {qrVerifiedUser.user.section || qrVerifiedUser.user.department}
                    </span>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200">
                    No directory record matched that QR / SRN.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* TWO DISTINCT COLUMNS: Left = Students by Section Rows | Right = Faculty & Admin */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* LEFT COLUMN (7 cols): Students Grouped by Section */}
            <div className="xl:col-span-7 space-y-4">
              <div className="flex items-center justify-between px-1">
                <span className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-200">
                  <GraduationCap className="w-4 h-4 text-cyan-300" />
                  Students by Section ({filteredUsers.filter((u) => u.role === 'student').length})
                </span>
                <span className="text-xs text-slate-400 font-mono">
                  {studentGroupsBySection.length} active section(s)
                </span>
              </div>

              {studentGroupsBySection.length === 0 ? (
                <div className="liquid-glass rounded-2xl p-6 text-sm text-slate-400">
                  No students match the current filter.
                </div>
              ) : (
                studentGroupsBySection.map(([secName, members]) => (
                  <div
                    key={secName}
                    className="liquid-glass rounded-2xl overflow-hidden border border-cyan-400/20"
                  >
                    <div className="px-5 py-3 bg-cyan-500/10 border-b border-white/[0.08] flex items-center justify-between">
                      <span className="font-display text-sm font-bold text-white">{secName}</span>
                      <span className="text-xs font-mono text-cyan-200 tabular-nums">
                        {members.length} student{members.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="divide-y divide-white/[0.06]">
                      {members.map((u) => {
                        const srnVal = u.srn || `EXN-2026-CS-${u.uid.slice(-3).toUpperCase()}`;
                        return (
                          <div
                            key={u.uid}
                            className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-white/[0.02]"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {u.photoUrl ? (
                                <img
                                  src={u.photoUrl}
                                  alt={u.displayName}
                                  className="w-10 h-10 rounded-full object-cover border border-cyan-400/40 shrink-0"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-500/40 to-cyan-500/40 border border-white/[0.15] flex items-center justify-center shrink-0">
                                  <User className="w-4 h-4 text-cyan-200" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-white truncate">
                                  {u.displayName}
                                </p>
                                <p className="text-xs text-slate-400 truncate">{u.email}</p>
                                <p className="text-[11px] font-mono text-cyan-300 mt-0.5">
                                  SRN: {srnVal} · {u.department}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                              <IdentityQrCode
                                srn={srnVal}
                                displayName={u.displayName}
                                role={u.role}
                                section={u.section || secName}
                                compact
                              />
                              <div className="flex flex-col gap-1.5">
                                <select
                                  value={u.section || 'Section A'}
                                  disabled={updatingUid === u.uid}
                                  onChange={(e) =>
                                    void handleUserUpdate(u, u.role, e.target.value)
                                  }
                                  className="liquid-input rounded-lg px-2.5 py-1 text-[11px]"
                                  aria-label={`Change section for ${u.displayName}`}
                                >
                                  {STUDENT_SECTIONS.map((s) => (
                                    <option key={s} value={s}>
                                      {s}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  value={u.role}
                                  disabled={updatingUid === u.uid}
                                  onChange={(e) =>
                                    void handleUserUpdate(u, e.target.value as UserRole, u.section)
                                  }
                                  className="liquid-input rounded-lg px-2.5 py-1 text-[11px] capitalize"
                                  aria-label={`Change role for ${u.displayName}`}
                                >
                                  <option value="student">Student</option>
                                  <option value="faculty">Faculty</option>
                                  <option value="admin">Admin</option>
                                </select>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* RIGHT COLUMN (5 cols): Dedicated Faculty Column + Administrators */}
            <div className="xl:col-span-5 space-y-5">
              {/* Faculty Panel */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-violet-200">
                    <Sparkles className="w-4 h-4 text-violet-300" />
                    Faculty Directory ({facultyMembers.length})
                  </span>
                </div>

                <div className="liquid-glass rounded-2xl overflow-hidden border border-violet-400/25">
                  <div className="px-5 py-3 bg-violet-500/12 border-b border-white/[0.08] flex items-center justify-between">
                    <span className="font-display text-sm font-bold text-white">
                      Teaching Faculty
                    </span>
                    <span className="text-xs font-mono text-violet-200">Exam Authors</span>
                  </div>
                  {facultyMembers.length === 0 ? (
                    <p className="p-5 text-xs text-slate-400">No faculty accounts found.</p>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {facultyMembers.map((u) => {
                        const srnVal = u.srn || `EXN-2026-FAC-${u.uid.slice(-3).toUpperCase()}`;
                        return (
                          <div key={u.uid} className="p-4 space-y-3 hover:bg-white/[0.02]">
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                {u.photoUrl ? (
                                  <img
                                    src={u.photoUrl}
                                    alt={u.displayName}
                                    className="w-10 h-10 rounded-full object-cover border border-violet-400/40 shrink-0"
                                  />
                                ) : (
                                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-violet-500/40 to-indigo-500/40 border border-white/[0.15] flex items-center justify-center shrink-0">
                                    <Sparkles className="w-4 h-4 text-violet-200" />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-white truncate">
                                    {u.displayName}
                                  </p>
                                  <p className="text-xs text-slate-400 truncate">{u.email}</p>
                                  <p className="text-[11px] font-mono text-violet-300 mt-0.5">
                                    {srnVal} · {u.section || u.department}
                                  </p>
                                </div>
                              </div>
                              <select
                                value={u.role}
                                disabled={updatingUid === u.uid}
                                onChange={(e) =>
                                  void handleUserUpdate(u, e.target.value as UserRole, u.section)
                                }
                                className="liquid-input rounded-lg px-2.5 py-1 text-[11px] capitalize shrink-0"
                              >
                                <option value="student">Student</option>
                                <option value="faculty">Faculty</option>
                                <option value="admin">Admin</option>
                              </select>
                            </div>
                            <IdentityQrCode
                              srn={srnVal}
                              displayName={u.displayName}
                              role={u.role}
                              section={u.section || u.department}
                              compact
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Administrators Panel */}
              <div className="liquid-glass rounded-2xl overflow-hidden border border-blue-400/20">
                <div className="px-5 py-3 bg-blue-500/12 border-b border-white/[0.08] flex items-center justify-between">
                  <span className="font-display text-sm font-bold text-white">
                    Administrators ({adminMembers.length})
                  </span>
                  <Shield className="w-4 h-4 text-blue-300" />
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {adminMembers.map((u) => {
                    const srnVal = u.srn || `EXN-2026-ADM-${u.uid.slice(-3).toUpperCase()}`;
                    return (
                      <div key={u.uid} className="p-4 space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate">
                              {u.displayName}
                            </p>
                            <p className="text-xs text-slate-400 truncate">{u.email}</p>
                            <p className="text-[11px] font-mono text-blue-300 mt-0.5">
                              {srnVal} · {u.department}
                            </p>
                          </div>
                          <span className="px-2.5 py-1 rounded-lg text-[11px] font-mono uppercase bg-blue-500/20 text-blue-200 border border-blue-400/30 shrink-0">
                            Admin
                          </span>
                        </div>
                        <IdentityQrCode
                          srn={srnVal}
                          displayName={u.displayName}
                          role={u.role}
                          section={u.section || 'Administration'}
                          compact
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB: All Examinations Lifecycle Governance */}
      {(activeTab === 'overview' || activeTab === 'governance') && (
        <section className="space-y-4">
          <div className="flex items-center gap-2.5">
            <Shield className="w-5 h-5 text-violet-300" />
            <h2 className="font-display text-xl font-semibold text-white">
              All Examinations Registry
            </h2>
          </div>

          <div className="liquid-glass rounded-2xl overflow-x-auto">
            {exams.length === 0 ? (
              <p className="p-6 text-sm text-slate-400">No examinations created yet.</p>
            ) : (
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                    <th className="py-3.5 px-5 font-medium">Title</th>
                    <th className="py-3.5 px-4 font-medium">Author</th>
                    <th className="py-3.5 px-4 font-medium text-right">Items</th>
                    <th className="py-3.5 px-4 font-medium">Status</th>
                    <th className="py-3.5 px-5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {exams.map((ex) => (
                    <tr key={ex.id} className="hover:bg-white/[0.02]">
                      <td className="py-3.5 px-5">
                        <div className="font-medium text-white">
                          {ex.title}
                          {ex.isDemo ? (
                            <span className="text-[11px] text-cyan-300 ml-2 font-mono">[Demo]</span>
                          ) : null}
                        </div>
                        <div className="text-xs text-slate-400">{ex.subject}</div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-300">{ex.creatorName}</td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-200">
                        {ex.questionCount}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`text-xs font-medium capitalize ${
                            ex.status === 'published'
                              ? 'text-emerald-300'
                              : ex.status === 'pending_approval'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                          }`}
                        >
                          {ex.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={async () => {
                            await toggleExamResultsPublished(
                              ex.id,
                              ex.resultsPublished === false,
                              profile,
                              ex.title
                            );
                            await loadAdminData();
                          }}
                          className="text-xs px-2.5 py-1 rounded-lg bg-white/[0.06] text-slate-300 cursor-pointer"
                        >
                          {ex.resultsPublished === false ? 'Release Keys' : 'Hide Keys'}
                        </button>
                        {ex.status !== 'published' && (
                          <button
                            type="button"
                            onClick={() => void handleApproveExam(ex)}
                            className="text-xs px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-200 cursor-pointer"
                          >
                            Approve &amp; Publish
                          </button>
                        )}
                        {ex.status !== 'archived' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await updateExamStatus(ex.id, 'archived', profile, ex.title);
                              await loadAdminData();
                            }}
                            className="text-xs px-2.5 py-1 rounded-lg bg-white/[0.07] text-slate-300 cursor-pointer"
                          >
                            Archive
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteExam(ex.id, profile);
                            await loadAdminData();
                          }}
                          title="Delete exam"
                          className="p-1.5 text-slate-400 hover:text-rose-300 inline-flex align-middle cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {/* TAB: Organization Analytics */}
      {activeTab === 'analytics' && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-display text-xl font-semibold text-white">
              Institutional Performance Analytics
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadTextFile('examnexus_institutional_attempts.csv', buildAttemptsCsv(attempts))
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
                    title: 'Institutional Assessment Governance Report',
                    subtitle: `Administered by ${profile.displayName}`,
                    kpis: [
                      { label: 'Accounts', value: String(users.length) },
                      { label: 'Published Exams', value: String(exams.length) },
                      { label: 'Mean Score', value: `${orgAnalytics.averageScore}%` },
                      { label: 'Pass Rate', value: `${orgAnalytics.passRate}%` },
                    ],
                    attempts,
                    knowledgeGaps: orgAnalytics.knowledgeGaps,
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
          <AnalyticsCharts analytics={orgAnalytics} scopeLabel="Institutional analytics" />
        </section>
      )}

      {/* TAB: Immutable Audit Trail */}
      {activeTab === 'audit' && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-5 h-5 text-cyan-300" />
              <h2 className="font-display text-xl font-semibold text-white">
                Immutable Security &amp; Governance Audit Trail
              </h2>
            </div>
          </div>

          <div className="liquid-glass rounded-2xl overflow-x-auto">
            {auditLogs.length === 0 ? (
              <p className="p-6 text-sm text-slate-400">No governance actions recorded yet.</p>
            ) : (
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                    <th className="py-3.5 px-5 font-medium">Actor</th>
                    <th className="py-3.5 px-4 font-medium">Action</th>
                    <th className="py-3.5 px-4 font-medium">Target</th>
                    <th className="py-3.5 px-5 font-medium">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-white/[0.02]">
                      <td className="py-3.5 px-5">
                        <span className="font-medium text-white">{log.actorName}</span>
                        <span className="text-xs text-slate-400 ml-2 capitalize">
                          ({log.actorRole})
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-cyan-300">{log.action}</td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-400">
                        {log.targetType}/{log.targetId}
                      </td>
                      <td className="py-3.5 px-5 text-slate-300">{log.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
