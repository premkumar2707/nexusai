/**
 * ExamNexus AI — Real Server-Side Seeded Demo Data Store
 *
 * Powers interactive end-to-end testing across Admin, Faculty, and Student portals
 * with clearly labeled [DEMO] records and real scores computed by `evaluateAttempt()`.
 * Supports full CRUD mutations and authorized Admin reset.
 */

import { evaluateAttempt } from './analytics.ts';
import type {
  AnswerRecord,
  AuditLog,
  Exam,
  ExamAttempt,
  NotificationItem,
  ProctorLog,
  Question,
  StudyMaterial,
  StudyPlan,
  UserProfile,
} from '../types/examnexus.ts';

export interface DemoDataSnapshot {
  users: UserProfile[];
  exams: Exam[];
  questionsByExam: Record<string, Question[]>;
  attempts: ExamAttempt[];
  proctorLogs: ProctorLog[];
  studyPlans: StudyPlan[];
  materials: StudyMaterial[];
  notifications: NotificationItem[];
  auditLogs: AuditLog[];
}

export const DEMO_ACCOUNTS: Record<'admin' | 'faculty' | 'student', UserProfile> = {
  admin: {
    uid: 'demo_admin_uid',
    email: 'admin.demo@examnexus.edu',
    displayName: 'Dr. Elena Vance (Demo Admin)',
    role: 'admin',
    department: 'Academic Governance',
    srn: 'EXN-2026-ADM-001',
    section: 'Administration',
  },
  faculty: {
    uid: 'demo_faculty_uid',
    email: 'faculty.demo@examnexus.edu',
    displayName: 'Prof. Marcus Chen (Demo Faculty)',
    role: 'faculty',
    department: 'Computer Science',
    srn: 'EXN-2026-FAC-104',
    section: 'Faculty · Systems',
  },
  student: {
    uid: 'demo_student_uid',
    email: 'student.demo@examnexus.edu',
    displayName: 'Aarav Patel (Demo Student)',
    role: 'student',
    department: 'Computer Science',
    srn: 'EXN-2026-CS-101',
    section: 'Section A',
  },
};

function isoMinutesAgo(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

export function createInitialDemoStore(): DemoDataSnapshot {
  const cohortStudents: UserProfile[] = [
    { ...DEMO_ACCOUNTS.admin },
    { ...DEMO_ACCOUNTS.faculty },
    {
      uid: 'demo_faculty_2',
      email: 'priya.nair.faculty@examnexus.edu',
      displayName: 'Dr. Priya Nair (Demo Faculty)',
      role: 'faculty',
      department: 'Artificial Intelligence',
      srn: 'EXN-2026-FAC-208',
      section: 'Faculty · AI & ML',
    },
    { ...DEMO_ACCOUNTS.student },
    {
      uid: 'demo_student_2',
      email: 'maya.lin.demo@examnexus.edu',
      displayName: 'Maya Lin (Demo Student)',
      role: 'student',
      department: 'Computer Science',
      srn: 'EXN-2026-CS-102',
      section: 'Section A',
    },
    {
      uid: 'demo_student_3',
      email: 'rohan.verma.demo@examnexus.edu',
      displayName: 'Rohan Verma (Demo Student)',
      role: 'student',
      department: 'Data Science',
      srn: 'EXN-2026-DS-201',
      section: 'Section B',
    },
    {
      uid: 'demo_student_4',
      email: 'ananya.rao.demo@examnexus.edu',
      displayName: 'Ananya Rao (Demo Student)',
      role: 'student',
      department: 'Computer Science',
      srn: 'EXN-2026-CS-204',
      section: 'Section B',
    },
    {
      uid: 'demo_student_5',
      email: 'kabir.singh.demo@examnexus.edu',
      displayName: 'Kabir Singh (Demo Student)',
      role: 'student',
      department: 'Artificial Intelligence',
      srn: 'EXN-2026-AI-301',
      section: 'Section C',
    },
  ];

  const exam1Id = 'exam_demo_ds_v2';
  const exam2Id = 'exam_demo_ml_v2';
  const exam3Id = 'exam_demo_cn_pending';

  const exam1Questions: Question[] = [
    {
      id: 'q_demo_ds_1',
      examId: exam1Id,
      prompt:
        'Under the CAP theorem, when a network partition occurs in a replicated datastore, which two guarantees must the architect trade off?',
      type: 'mcq',
      options: [
        'Throughput and Storage Compression',
        'Linearizable Consistency and High Availability',
        'TLS Encryption and Query Indexing',
        'Horizontal Sharding and Schema Normalization',
      ],
      correctIndex: 1,
      correctAnswerText: 'Linearizable Consistency and High Availability',
      explanation:
        'When a network partition (P) splits nodes, a system must either reject requests to preserve linearizability (CP) or serve potentially stale reads/writes to stay available (AP).',
      topic: 'CAP Theorem & Replication',
      section: 'Section A · Distributed Foundations',
      difficulty: 'medium',
      bloomLevel: 'understand',
      points: 10,
      orderIndex: 0,
      aiGenerated: false,
      sourceDocument: 'Distributed_Systems_Lecture_Notes.pdf',
      sourcePage: 'Page 2',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(600),
    },
    {
      id: 'q_demo_ds_2',
      examId: exam1Id,
      prompt:
        'Select ALL safety guarantees maintained by the Raft consensus algorithm under a crash-fault model with a strict majority quorum.',
      type: 'multi_select',
      options: [
        'Election Safety (at most one leader elected per term)',
        'Log Matching across identical log index and term',
        'Zero-latency cross-region writes without quorum',
        'State Machine Safety for committed entries',
      ],
      correctIndex: -1,
      correctIndices: [0, 1, 3],
      correctAnswerText:
        'Election Safety (at most one leader elected per term); Log Matching across identical log index and term; State Machine Safety for committed entries',
      explanation:
        'Raft enforces Election Safety, Log Matching, Leader Completeness, and State Machine Safety, while still requiring quorum round-trips for durability.',
      topic: 'Consensus Protocols (Raft)',
      section: 'Section A · Distributed Foundations',
      difficulty: 'hard',
      bloomLevel: 'analyze',
      points: 15,
      orderIndex: 1,
      aiGenerated: true,
      sourceDocument: 'Distributed_Systems_Lecture_Notes.pdf',
      sourcePage: 'Page 4',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(598),
    },
    {
      id: 'q_demo_ds_3',
      examId: exam1Id,
      prompt:
        'True or False: Assigning a unique idempotency key to payment API requests ensures that client retries after a timeout will not execute duplicate charges.',
      type: 'true_false',
      options: ['True', 'False'],
      correctIndex: 0,
      correctAnswerText: 'True',
      explanation:
        'Idempotency keys let the server recognize retried requests and return the original outcome rather than applying the mutation twice.',
      topic: 'Fault Tolerance & Idempotency',
      section: 'Section B · Reliability Engineering',
      difficulty: 'easy',
      bloomLevel: 'remember',
      points: 5,
      orderIndex: 2,
      aiGenerated: false,
      sourceDocument: 'Distributed_Systems_Lecture_Notes.pdf',
      sourcePage: 'Page 6',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(595),
    },
    {
      id: 'q_demo_ds_4',
      examId: exam1Id,
      prompt:
        'In a 5-node Raft cluster, what is the minimum number of nodes required to form a majority quorum?',
      type: 'fill_blank',
      options: [],
      correctIndex: -1,
      correctAnswerText: '3',
      explanation: 'Majority quorum size is floor(N / 2) + 1 = floor(5 / 2) + 1 = 3 nodes.',
      topic: 'Consensus Protocols (Raft)',
      section: 'Section B · Reliability Engineering',
      difficulty: 'easy',
      bloomLevel: 'apply',
      points: 5,
      orderIndex: 3,
      aiGenerated: false,
      sourceDocument: 'Distributed_Systems_Lecture_Notes.pdf',
      sourcePage: 'Page 5',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(592),
    },
    {
      id: 'q_demo_ds_5',
      examId: exam1Id,
      prompt:
        'Explain why Lamport logical clocks alone cannot detect whether two distributed events occurred concurrently.',
      type: 'short_answer',
      options: [],
      correctIndex: -1,
      correctAnswerText:
        'Lamport clocks guarantee that if event A happens before B then L(A) < L(B), but the converse does not hold; L(A) < L(B) does not prove causality, so vector clocks are required to detect concurrency.',
      explanation:
        'Vector clocks track per-node causal histories and allow exact concurrency detection.',
      topic: 'Logical Time & Ordering',
      section: 'Section C · Written Synthesis',
      difficulty: 'medium',
      bloomLevel: 'evaluate',
      points: 10,
      orderIndex: 4,
      aiGenerated: true,
      sourceDocument: 'Distributed_Systems_Lecture_Notes.pdf',
      sourcePage: 'Page 7',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(590),
    },
    {
      id: 'q_demo_ds_6',
      examId: exam1Id,
      prompt:
        'Design an offline-resilient examination autosave pipeline that handles temporary network drops, prevents duplicate submissions, and enforces server-side submission locks.',
      type: 'descriptive',
      options: [],
      correctIndex: -1,
      correctAnswerText:
        'Rubric: (1) Durable local answer buffering; (2) Idempotent upsert endpoint with monotonic timestamps; (3) Online reconnection sync queue; (4) Server-enforced terminal state lock preventing edits after submission.',
      explanation:
        'Combines browser resilience with server-authoritative state machine transitions.',
      topic: 'Fault Tolerance & Idempotency',
      section: 'Section C · Written Synthesis',
      difficulty: 'hard',
      bloomLevel: 'create',
      points: 20,
      orderIndex: 5,
      aiGenerated: false,
      sourceDocument: 'Distributed_Systems_Lecture_Notes.pdf',
      sourcePage: 'Page 9',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(588),
    },
  ];

  const exam2Questions: Question[] = [
    {
      id: 'q_demo_ml_1',
      examId: exam2Id,
      prompt:
        'Which regularization technique adds an L1 penalty to the loss function and naturally encourages sparse model weights?',
      type: 'mcq',
      options: ['Ridge (L2)', 'Lasso (L1)', 'Batch Normalization', 'Early Stopping'],
      correctIndex: 1,
      correctAnswerText: 'Lasso (L1)',
      explanation:
        'L1 (Lasso) regularization penalizes absolute weight magnitudes, driving less informative feature weights to exact zero.',
      topic: 'Regularization & Generalization',
      section: 'Section A · Core ML Theory',
      difficulty: 'easy',
      bloomLevel: 'remember',
      points: 10,
      orderIndex: 0,
      aiGenerated: true,
      sourceDocument: 'Applied_ML_Evaluation_Guide.pdf',
      sourcePage: 'Page 1',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(480),
    },
    {
      id: 'q_demo_ml_2',
      examId: exam2Id,
      prompt:
        'Why is Precision-Recall AUC preferred over raw Accuracy when evaluating a rare-fraud classifier where only 0.4% of transactions are fraudulent?',
      type: 'short_answer',
      options: [],
      correctIndex: -1,
      correctAnswerText:
        'Under severe class imbalance, predicting the majority class yields 99.6% accuracy while catching zero fraud; Precision-Recall AUC directly evaluates minority-class detection quality and false-alarm trade-offs.',
      explanation:
        'Precision and recall focus on true positives, false positives, and false negatives rather than true negatives.',
      topic: 'Evaluation Metrics',
      section: 'Section A · Core ML Theory',
      difficulty: 'medium',
      bloomLevel: 'analyze',
      points: 15,
      orderIndex: 1,
      aiGenerated: true,
      sourceDocument: 'Applied_ML_Evaluation_Guide.pdf',
      sourcePage: 'Page 3',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(475),
    },
    {
      id: 'q_demo_ml_3',
      examId: exam2Id,
      prompt:
        'True or False: Fitting a StandardScaler on the combined training and test dataset before splitting causes data leakage.',
      type: 'true_false',
      options: ['True', 'False'],
      correctIndex: 0,
      correctAnswerText: 'True',
      explanation:
        'Computing mean/variance across the test split leaks distribution statistics into training.',
      topic: 'Evaluation Metrics',
      section: 'Section A · Core ML Theory',
      difficulty: 'easy',
      bloomLevel: 'understand',
      points: 10,
      orderIndex: 2,
      aiGenerated: false,
      sourceDocument: 'Applied_ML_Evaluation_Guide.pdf',
      sourcePage: 'Page 2',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(470),
    },
  ];

  const exam3Questions: Question[] = [
    {
      id: 'q_demo_cn_1',
      examId: exam3Id,
      prompt:
        'Which TCP congestion control mechanism cuts the congestion window (cwnd) roughly in half upon receiving three duplicate ACKs rather than resetting it to 1 MSS?',
      type: 'mcq',
      options: ['Slow Start', 'Fast Recovery (TCP Reno)', 'Stop-and-Wait ARQ', 'SYN Flood Mitigation'],
      correctIndex: 1,
      correctAnswerText: 'Fast Recovery (TCP Reno)',
      explanation:
        'Three duplicate ACKs signal mild packet loss while segments still flow; Fast Recovery halves cwnd instead of dropping to 1 MSS.',
      topic: 'Transport Layer & Congestion',
      section: 'Section A · Protocols',
      difficulty: 'medium',
      bloomLevel: 'understand',
      points: 10,
      orderIndex: 0,
      aiGenerated: true,
      sourceDocument: 'Computer_Networks_Unit3.pdf',
      sourcePage: 'Page 4',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(75),
    },
    {
      id: 'q_demo_cn_2',
      examId: exam3Id,
      prompt:
        'In TLS 1.3, the handshake completes in ________ round-trip time(s) (RTT) for a fresh full connection.',
      type: 'fill_blank',
      options: [],
      correctIndex: -1,
      correctAnswerText: '1',
      explanation: 'TLS 1.3 streamlined cipher suites and key share negotiation to complete in 1-RTT.',
      topic: 'Network Security & TLS',
      section: 'Section B · Security',
      difficulty: 'easy',
      bloomLevel: 'remember',
      points: 10,
      orderIndex: 1,
      aiGenerated: true,
      sourceDocument: 'Computer_Networks_Unit3.pdf',
      sourcePage: 'Page 9',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(72),
    },
    {
      id: 'q_demo_cn_3',
      examId: exam3Id,
      prompt:
        'Explain why HTTP/3 runs over QUIC (UDP) instead of TCP and how this eliminates transport-layer head-of-line blocking.',
      type: 'short_answer',
      options: [],
      correctIndex: -1,
      correctAnswerText:
        'QUIC multiplexes independent streams over UDP so packet loss in one stream stalls only that stream instead of blocking all multiplexed streams at the TCP kernel buffer.',
      explanation: 'Stream independence inside QUIC prevents cross-stream stalls caused by single-packet loss.',
      topic: 'Modern Web Transport',
      section: 'Section B · Security',
      difficulty: 'hard',
      bloomLevel: 'analyze',
      points: 15,
      orderIndex: 2,
      aiGenerated: true,
      sourceDocument: 'Computer_Networks_Unit3.pdf',
      sourcePage: 'Page 12',
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      createdAt: isoMinutesAgo(70),
    },
  ];

  const exams: Exam[] = [
    {
      id: exam1Id,
      title: '[DEMO] Distributed Systems & Fault Tolerance Comprehensive',
      subject: 'Computer Science',
      description:
        'Enterprise demonstration assessment spanning CAP theorem, Raft consensus, logical clocks, and offline-resilient design across all 6 question formats.',
      durationMinutes: 45,
      passingScore: 65,
      difficulty: 'advanced',
      status: 'published',
      approvedBy: DEMO_ACCOUNTS.admin.displayName,
      shuffleQuestions: false,
      shuffleOptions: false,
      proctoringEnabled: true,
      negativeMarking: 0.25,
      resultsPublished: true,
      isDemo: true,
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      creatorName: DEMO_ACCOUNTS.faculty.displayName,
      questionCount: exam1Questions.length,
      totalPoints: exam1Questions.reduce((s, q) => s + q.points, 0),
      createdAt: isoMinutesAgo(610),
      updatedAt: isoMinutesAgo(580),
    },
    {
      id: exam2Id,
      title: '[DEMO] Applied Machine Learning & Evaluation Diagnostics',
      subject: 'Artificial Intelligence',
      description:
        'Evaluates regularization, class-imbalance metrics, and leakage-free validation pipelines.',
      durationMinutes: 30,
      passingScore: 70,
      difficulty: 'intermediate',
      status: 'published',
      approvedBy: DEMO_ACCOUNTS.admin.displayName,
      shuffleQuestions: true,
      shuffleOptions: false,
      proctoringEnabled: true,
      negativeMarking: 0,
      resultsPublished: true,
      isDemo: true,
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      creatorName: DEMO_ACCOUNTS.faculty.displayName,
      questionCount: exam2Questions.length,
      totalPoints: exam2Questions.reduce((s, q) => s + q.points, 0),
      createdAt: isoMinutesAgo(490),
      updatedAt: isoMinutesAgo(465),
    },
    {
      id: exam3Id,
      title: '[DEMO] Computer Networks & TLS 1.3 Security Midterm',
      subject: 'Computer Networks',
      description:
        'Submitted by Faculty for Administrator approval before release to Section A, B, and C students. Contains MCQ, Fill-in-Blank, and Short Answer items.',
      durationMinutes: 35,
      passingScore: 65,
      difficulty: 'intermediate',
      status: 'pending_approval',
      shuffleQuestions: false,
      shuffleOptions: false,
      proctoringEnabled: true,
      negativeMarking: 0,
      resultsPublished: true,
      isDemo: true,
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      creatorName: DEMO_ACCOUNTS.faculty.displayName,
      questionCount: exam3Questions.length,
      totalPoints: exam3Questions.reduce((s, q) => s + q.points, 0),
      createdAt: isoMinutesAgo(80),
      updatedAt: isoMinutesAgo(65),
    },
  ];

  // Build real graded attempts using the exact deterministic evaluation engine (zero fake math)
  const aaravAttempt1Answers: Record<string, AnswerRecord> = {
    q_demo_ds_1: { selectedIndex: 0 }, // wrong (-2.5 neg)
    q_demo_ds_2: { selectedIndices: [0, 1] }, // partial
    q_demo_ds_3: { selectedIndex: 0 }, // correct
    q_demo_ds_4: { textAnswer: '3' }, // correct
    q_demo_ds_5: {
      textAnswer: 'Lamport timestamps give a partial order, so vector clocks are needed for concurrency.',
    },
    q_demo_ds_6: {
      textAnswer:
        'Buffer answers locally in browser memory/storage, use idempotent autosave requests on reconnect, and lock the attempt on the server when submitted.',
    },
  };
  const aaravEval1 = evaluateAttempt(
    exam1Questions,
    aaravAttempt1Answers,
    65,
    {
      q_demo_ds_5: { earnedPoints: 8, feedback: 'Clear explanation of Lamport vs vector clocks.' },
      q_demo_ds_6: {
        earnedPoints: 14,
        feedback: 'Solid pipeline; add explicit monotonic revision conflict handling.',
      },
    },
    0.25
  );

  const aaravAttempt2Answers: Record<string, AnswerRecord> = {
    q_demo_ds_1: { selectedIndex: 1 }, // recovered!
    q_demo_ds_2: { selectedIndices: [0, 1, 3] }, // recovered!
    q_demo_ds_3: { selectedIndex: 0 },
    q_demo_ds_4: { textAnswer: '3' },
    q_demo_ds_5: {
      textAnswer:
        'Lamport clocks satisfy A->B implies L(A)<L(B) but not the converse, so vector clocks are required to detect concurrent events.',
    },
    q_demo_ds_6: {
      textAnswer:
        'Use local durable buffering, monotonic revision IDs, idempotent upsert retries upon reconnection, and a server-side terminal submission lock.',
    },
  };
  const aaravEval2 = evaluateAttempt(
    exam1Questions,
    aaravAttempt2Answers,
    65,
    {
      q_demo_ds_5: { earnedPoints: 9.5, feedback: 'Precise causal ordering distinction.' },
      q_demo_ds_6: { earnedPoints: 18, feedback: 'Comprehensive architecture; pending final sign-off.' },
    },
    0.25
  );

  const mayaAnswers: Record<string, AnswerRecord> = {
    q_demo_ml_1: { selectedIndex: 1 },
    q_demo_ml_2: {
      textAnswer:
        'Class imbalance makes accuracy misleading; Precision-Recall AUC directly captures minority fraud detection and false-positive trade-offs.',
    },
    q_demo_ml_3: { selectedIndex: 0 },
  };
  const mayaEval = evaluateAttempt(
    exam2Questions,
    mayaAnswers,
    70,
    {
      q_demo_ml_2: { earnedPoints: 14, feedback: 'Strong class-imbalance metric analysis.' },
    },
    0
  );

  const attempts: ExamAttempt[] = [
    {
      id: 'att_demo_aarav_1',
      examId: exam1Id,
      examTitle: exams[0].title,
      examSubject: exams[0].subject,
      studentId: DEMO_ACCOUNTS.student.uid,
      studentName: DEMO_ACCOUNTS.student.displayName,
      status: 'graded',
      timeSpentSeconds: 1840,
      answers: aaravEval1.gradedAnswers,
      score: aaravEval1.score,
      maxScore: aaravEval1.maxScore,
      percentage: aaravEval1.percentage,
      passed: aaravEval1.passed,
      topicScores: aaravEval1.topicScores,
      integrityEventsCount: 1,
      tabSwitches: 1,
      adaptiveSummary:
        'Initial baseline attempt showing strong recall in Idempotency with growth opportunities in CAP Theorem & Raft Consensus.',
      manualReviewPending: false,
      createdAt: isoMinutesAgo(360),
      updatedAt: isoMinutesAgo(330),
      submittedAt: isoMinutesAgo(330),
    },
    {
      id: 'att_demo_aarav_2',
      examId: exam1Id,
      examTitle: exams[0].title,
      examSubject: exams[0].subject,
      studentId: DEMO_ACCOUNTS.student.uid,
      studentName: DEMO_ACCOUNTS.student.displayName,
      status: 'graded',
      timeSpentSeconds: 1620,
      answers: aaravEval2.gradedAnswers,
      score: aaravEval2.score,
      maxScore: aaravEval2.maxScore,
      percentage: aaravEval2.percentage,
      passed: aaravEval2.passed,
      topicScores: aaravEval2.topicScores,
      integrityEventsCount: 0,
      tabSwitches: 0,
      adaptiveSummary:
        'Strong recovery across CAP Theorem & Raft Consensus; descriptive architecture item queued for optional faculty verification.',
      manualReviewPending: true,
      createdAt: isoMinutesAgo(120),
      updatedAt: isoMinutesAgo(92),
      submittedAt: isoMinutesAgo(92),
    },
    {
      id: 'att_demo_maya_1',
      examId: exam2Id,
      examTitle: exams[1].title,
      examSubject: exams[1].subject,
      studentId: 'demo_student_2',
      studentName: 'Maya Lin (Demo Student)',
      status: 'graded',
      timeSpentSeconds: 1120,
      answers: mayaEval.gradedAnswers,
      score: mayaEval.score,
      maxScore: mayaEval.maxScore,
      percentage: mayaEval.percentage,
      passed: mayaEval.passed,
      topicScores: mayaEval.topicScores,
      integrityEventsCount: 0,
      tabSwitches: 0,
      adaptiveSummary: 'Consistent mastery across Regularization and Evaluation Metrics.',
      manualReviewPending: false,
      createdAt: isoMinutesAgo(200),
      updatedAt: isoMinutesAgo(180),
      submittedAt: isoMinutesAgo(180),
    },
  ];

  const materials: StudyMaterial[] = [
    {
      id: 'mat_demo_ds_notes',
      title: '[DEMO] Distributed Systems & Consensus Lecture Notes',
      subject: 'Computer Science',
      fileName: 'Distributed_Systems_Lecture_Notes.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 4820,
      pageCount: 9,
      extractedText:
        'Chapter 1 (CAP Theorem): In a distributed datastore experiencing a network partition, nodes cannot synchronize synchronously without blocking, requiring a trade-off between linearizable consistency (CP) and high availability (AP). Chapter 2 (Raft Consensus): Raft uses strict majority quorums of floor(N/2)+1 nodes to guarantee Election Safety (at most one leader per term), Log Matching, Leader Completeness, and State Machine Safety. Chapter 3 (Idempotency & Fault Tolerance): Idempotency keys ensure retried API requests never trigger duplicate side effects. Chapter 4 (Logical Clocks): Lamport timestamps preserve happens-before ordering, while vector clocks detect exact concurrency.',
      chunks: [
        {
          page: 'Page 1-2',
          excerpt:
            'CAP Theorem requires choosing between linearizable consistency and high availability during a network partition.',
        },
        {
          page: 'Page 4-5',
          excerpt:
            'Raft guarantees Election Safety, Log Matching, and State Machine Safety using majority quorums floor(N/2)+1.',
        },
        {
          page: 'Page 6-9',
          excerpt:
            'Idempotency keys prevent duplicate side effects; vector clocks detect concurrent events beyond Lamport clocks.',
        },
      ],
      uploadedBy: DEMO_ACCOUNTS.faculty.uid,
      uploaderName: DEMO_ACCOUNTS.faculty.displayName,
      isDemo: true,
      createdAt: isoMinutesAgo(620),
    },
    {
      id: 'mat_demo_ml_guide',
      title: '[DEMO] Applied Machine Learning Evaluation & Regularization Guide',
      subject: 'Artificial Intelligence',
      fileName: 'Applied_ML_Evaluation_Guide.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 3190,
      pageCount: 4,
      extractedText:
        'Section 1 (Regularization): Lasso (L1) regularization adds an absolute-value penalty that drives weak feature coefficients to exact zero, creating sparse models, whereas Ridge (L2) shrinks correlated weights smoothly. Section 2 (Data Leakage): Always fit scalers, encoders, and imputers strictly on training folds before transforming validation or test splits. Section 3 (Imbalanced Metrics): Precision-Recall AUC outperforms raw accuracy when evaluating rare-event classification.',
      chunks: [
        {
          page: 'Page 1-2',
          excerpt:
            'Lasso (L1) encourages sparse weights; fitting preprocessing transformers on test data causes leakage.',
        },
        {
          page: 'Page 3-4',
          excerpt:
            'Precision-Recall AUC directly evaluates minority-class detection quality under severe class imbalance.',
        },
      ],
      uploadedBy: DEMO_ACCOUNTS.faculty.uid,
      uploaderName: DEMO_ACCOUNTS.faculty.displayName,
      isDemo: true,
      createdAt: isoMinutesAgo(500),
    },
  ];

  const studyPlans: StudyPlan[] = [
    {
      id: 'plan_demo_aarav_1',
      studentId: DEMO_ACCOUNTS.student.uid,
      examId: exam1Id,
      examTitle: exams[0].title,
      summary:
        'Your latest attempt demonstrated major score recovery in CAP Theorem and Raft Consensus. Focus next on perfecting offline conflict resolution rubrics in descriptive architecture answers.',
      weakTopics: ['Logical Time & Ordering'],
      strongTopics: ['CAP Theorem & Replication', 'Fault Tolerance & Idempotency'],
      recommendations: [
        'Compare Lamport clocks vs Vector clocks with a 3-node message diagram.',
        'Practice 5 timed Raft quorum and leader-election edge-case questions in Adaptive Practice.',
        'Review monotonic revision conflict resolution for offline autosave pipelines.',
      ],
      tasks: [
        {
          id: 'task_demo_1',
          title: 'Review Raft quorum formula and election safety notes (Page 4-5)',
          topic: 'Consensus Protocols (Raft)',
          dueDate: '2026-12-16',
          completed: true,
        },
        {
          id: 'task_demo_2',
          title: 'Complete 5-question Adaptive Practice drill on Logical Time & Ordering',
          topic: 'Logical Time & Ordering',
          dueDate: '2026-12-18',
          completed: false,
        },
        {
          id: 'task_demo_3',
          title: 'Write a 4-point architecture checklist for idempotent offline autosave',
          topic: 'Fault Tolerance & Idempotency',
          dueDate: '2026-12-20',
          completed: false,
        },
      ],
      targetScore: 92,
      createdAt: isoMinutesAgo(85),
      updatedAt: isoMinutesAgo(85),
    },
  ];

  const proctorLogs: ProctorLog[] = [
    {
      id: 'plog_demo_1',
      attemptId: 'att_demo_aarav_1',
      examId: exam1Id,
      studentId: DEMO_ACCOUNTS.student.uid,
      studentName: DEMO_ACCOUNTS.student.displayName,
      eventType: 'tab_switch',
      severity: 'warning',
      details: '[DEMO] Candidate tab lost focus for 4 seconds during Question 2.',
      createdAt: isoMinutesAgo(345),
    },
  ];

  const notifications: NotificationItem[] = [
    {
      id: 'notif_demo_1',
      recipientId: 'all',
      recipientRole: 'all',
      title: '[DEMO] Welcome to the Interactive ExamNexus AI Sandbox',
      message:
        'All three portals (Student, Faculty, Admin) are pre-loaded with realistic exams, attempts, study materials, and analytics.',
      category: 'announcement',
      readBy: [],
      createdBy: DEMO_ACCOUNTS.admin.uid,
      creatorName: DEMO_ACCOUNTS.admin.displayName,
      createdAt: isoMinutesAgo(60),
    },
    {
      id: 'notif_demo_2',
      recipientId: DEMO_ACCOUNTS.student.uid,
      recipientRole: 'student',
      title: '[DEMO] Results Published: Distributed Systems Comprehensive',
      message:
        'Your score and topic mastery diagnostics are now available. Check Adaptive Practice for targeted recovery drills.',
      category: 'result',
      readBy: [],
      createdBy: DEMO_ACCOUNTS.faculty.uid,
      creatorName: DEMO_ACCOUNTS.faculty.displayName,
      createdAt: isoMinutesAgo(90),
    },
  ];

  const auditLogs: AuditLog[] = [
    {
      id: 'audit_demo_1',
      actorId: DEMO_ACCOUNTS.admin.uid,
      actorName: DEMO_ACCOUNTS.admin.displayName,
      actorRole: 'admin',
      action: 'DEMO_ENVIRONMENT_SEEDED',
      targetType: 'system',
      targetId: 'demo_sandbox',
      summary: 'Initialized seeded demo environment with 2 exams, 9 questions, 3 attempts, and 2 lecture materials.',
      createdAt: isoMinutesAgo(620),
    },
    {
      id: 'audit_demo_2',
      actorId: DEMO_ACCOUNTS.faculty.uid,
      actorName: DEMO_ACCOUNTS.faculty.displayName,
      actorRole: 'faculty',
      action: 'EXAM_PUBLISHED',
      targetType: 'exam',
      targetId: exam1Id,
      summary: 'Published [DEMO] Distributed Systems & Fault Tolerance Comprehensive with negative marking (0.25).',
      createdAt: isoMinutesAgo(580),
    },
  ];

  return {
    users: cohortStudents,
    exams,
    questionsByExam: {
      [exam1Id]: exam1Questions,
      [exam2Id]: exam2Questions,
      [exam3Id]: exam3Questions,
    },
    attempts,
    proctorLogs,
    studyPlans,
    materials,
    notifications,
    auditLogs,
  };
}
