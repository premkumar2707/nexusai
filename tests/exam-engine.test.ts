import { describe, expect, it } from 'vitest';
import {
  classifyKnowledgeGap,
  computeAnalyticsSummary,
  computeQuestionQualityMetrics,
  computeTextSimilarity,
  evaluateAttempt,
  selectAdaptivePracticeQuestions,
  validateExamBlueprint,
} from '../src/lib/analytics.ts';
import { buildAttemptsCsv, escapeCsvCell } from '../src/lib/export-reports.ts';
import type { ExamAttempt, Question } from '../src/types/examnexus.ts';

const SAMPLE_QUESTIONS: Question[] = [
  {
    id: 'q_mcq',
    examId: 'ex_1',
    prompt: 'Which consensus protocol uses an explicit Election Restriction?',
    type: 'mcq',
    options: ['Raft', 'NTP', 'UDP', 'ARP'],
    correctIndex: 0,
    correctAnswerText: 'Raft',
    explanation: 'Raft enforces Election Restriction.',
    topic: 'Consensus',
    section: 'Section A',
    difficulty: 'medium',
    bloomLevel: 'understand',
    points: 10,
    orderIndex: 0,
    aiGenerated: false,
    createdBy: 'fac_1',
  },
  {
    id: 'q_multi',
    examId: 'ex_1',
    prompt: 'Select all properties guaranteed by Raft:',
    type: 'multi_select',
    options: ['Log Matching', 'State Machine Safety', 'Zero Latency', 'Leader Completeness'],
    correctIndex: 0,
    correctIndices: [0, 1, 3],
    correctAnswerText: 'Log Matching; State Machine Safety; Leader Completeness',
    explanation: 'Raft guarantees these 3 properties.',
    topic: 'Consensus',
    section: 'Section A',
    difficulty: 'hard',
    bloomLevel: 'analyze',
    points: 12,
    orderIndex: 1,
    aiGenerated: false,
    createdBy: 'fac_1',
  },
  {
    id: 'q_tf',
    examId: 'ex_1',
    prompt: 'Vector clocks detect concurrent events without synchronized clocks.',
    type: 'true_false',
    options: ['True', 'False'],
    correctIndex: 0,
    correctAnswerText: 'True',
    explanation: 'Incomparable vector timestamps indicate concurrency.',
    topic: 'Logical Time',
    section: 'Section B',
    difficulty: 'easy',
    bloomLevel: 'remember',
    points: 8,
    orderIndex: 2,
    aiGenerated: false,
    createdBy: 'fac_1',
  },
  {
    id: 'q_blank',
    examId: 'ex_1',
    prompt: 'Under CAP, preserving consistency sacrifices ________ on minority partitions.',
    type: 'fill_blank',
    options: [],
    correctIndex: -1,
    correctAnswerText: 'availability | high availability',
    explanation: 'CAP trades consistency against availability under partitions.',
    topic: 'CAP Theorem',
    section: 'Section B',
    difficulty: 'medium',
    bloomLevel: 'remember',
    points: 10,
    orderIndex: 3,
    aiGenerated: false,
    createdBy: 'fac_1',
  },
  {
    id: 'q_desc',
    examId: 'ex_1',
    prompt: 'Explain idempotency keys in distributed APIs.',
    type: 'descriptive',
    options: [],
    correctIndex: -1,
    correctAnswerText: 'idempotency keys deduplicate client retries after network timeouts',
    explanation: 'Prevents duplicate mutations.',
    topic: 'Fault Tolerance',
    section: 'Section C',
    difficulty: 'hard',
    bloomLevel: 'evaluate',
    points: 10,
    orderIndex: 4,
    aiGenerated: false,
    createdBy: 'fac_1',
  },
];

describe('ExamNexus AI Advanced Examination & Intelligence Engine', () => {
  it('evaluates all 6 question types accurately including partial multi-select and descriptive review flag', () => {
    const result = evaluateAttempt(
      SAMPLE_QUESTIONS,
      {
        q_mcq: { selectedIndex: 0 },
        q_multi: { selectedIndices: [0, 1, 3] },
        q_tf: { selectedIndex: 0 },
        q_blank: { textAnswer: 'Availability' },
        q_desc: { textAnswer: 'Idempotency keys let servers deduplicate retries after timeouts.' },
      },
      70
    );

    expect(result.maxScore).toBe(50);
    expect(result.score).toBeGreaterThanOrEqual(46);
    expect(result.passed).toBe(true);
    expect(result.manualReviewPending).toBe(true);
  });

  it('applies negative marking on incorrect objective selections without dropping total below 0', () => {
    const result = evaluateAttempt(
      [SAMPLE_QUESTIONS[0]],
      { q_mcq: { selectedIndex: 2 } },
      60,
      undefined,
      0.25
    );
    expect(result.gradedAnswers.q_mcq.earnedPoints).toBe(-2.5);
    expect(result.score).toBe(0);
    expect(result.percentage).toBe(0);
  });

  it('enforces evidence gate before classifying a Critical Gap', () => {
    const singleItem = classifyKnowledgeGap('Consensus', 0, 0, 10, 1, 1);
    expect(singleItem.level).toBe('Insufficient Evidence');

    const sufficientItems = classifyKnowledgeGap('Consensus', 25, 5, 20, 3, 2);
    expect(sufficientItems.level).toBe('Critical Gap');

    const strong = classifyKnowledgeGap('Logical Time', 90, 18, 20, 2, 1);
    expect(strong.level).toBe('Strong');
  });

  it('detects duplicate questions and validates blueprint readiness', () => {
    const duplicateQ: Question = {
      ...SAMPLE_QUESTIONS[0],
      id: 'q_dup',
      prompt: 'Which consensus protocol uses an explicit Election Restriction for leaders?',
    };
    expect(computeTextSimilarity(SAMPLE_QUESTIONS[0].prompt, duplicateQ.prompt)).toBeGreaterThan(0.65);

    const report = validateExamBlueprint([...SAMPLE_QUESTIONS, duplicateQ]);
    expect(report.duplicateWarnings.length).toBeGreaterThan(0);
    expect(report.readyToPublish).toBe(false);
  });

  it('computes learning recovery deltas and item quality metrics from real attempts', () => {
    const attempts: ExamAttempt[] = [
      {
        id: 'att_1',
        examId: 'ex_1',
        examTitle: 'Distributed Systems',
        examSubject: 'CS',
        studentId: 'stu_1',
        studentName: 'Aarav',
        status: 'graded',
        timeSpentSeconds: 600,
        answers: {
          q_mcq: { selectedIndex: 1, earnedPoints: 0 },
        },
        score: 20,
        maxScore: 50,
        percentage: 40,
        passed: false,
        topicScores: {
          Consensus: { earned: 0, possible: 22, accuracy: 0, questionCount: 2 },
        },
        integrityEventsCount: 0,
        tabSwitches: 0,
        adaptiveSummary: '',
      },
      {
        id: 'att_2',
        examId: 'ex_1',
        examTitle: 'Distributed Systems',
        examSubject: 'CS',
        studentId: 'stu_1',
        studentName: 'Aarav',
        status: 'graded',
        timeSpentSeconds: 540,
        answers: {
          q_mcq: { selectedIndex: 0, earnedPoints: 10 },
        },
        score: 42,
        maxScore: 50,
        percentage: 84,
        passed: true,
        topicScores: {
          Consensus: { earned: 20, possible: 22, accuracy: 90.9, questionCount: 2 },
        },
        integrityEventsCount: 0,
        tabSwitches: 0,
        adaptiveSummary: '',
      },
    ];

    const summary = computeAnalyticsSummary(attempts);
    expect(summary.learningRecovery).toHaveLength(1);
    expect(summary.learningRecovery[0].delta).toBe(44);

    const quality = computeQuestionQualityMetrics([SAMPLE_QUESTIONS[0]], attempts);
    expect(quality[0].responsesCount).toBe(2);
    expect(quality[0].successRate).toBe(50);
    expect(quality[0].discriminationIndex).toBe(1);
    expect(quality[0].qualityFlag).toBe('Calibrated');

    const practice = selectAdaptivePracticeQuestions(SAMPLE_QUESTIONS, summary.knowledgeGaps, 'ALL', 3);
    expect(practice).toHaveLength(3);
  });

  it('escapes spreadsheet formula injection safely in CSV exports', () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('+SUM(A1:A5)')).toBe("'+SUM(A1:A5)");
    const csv = buildAttemptsCsv([]);
    expect(csv.split('\n')[0]).toContain('Attempt ID,Student,Examination');
  });
});
