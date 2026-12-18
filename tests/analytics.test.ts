import { describe, it, expect } from 'vitest';
import { computeAnalyticsSummary, evaluateAttempt, formatDuration } from '../src/lib/analytics.ts';
import type { ExamAttempt, Question } from '../src/types/examnexus.ts';

const sampleQuestions: Question[] = [
  {
    id: 'q1',
    examId: 'exam_1',
    prompt: 'Which consensus protocol enforces leader log completeness via election restriction?',
    type: 'mcq',
    options: ['Raft', 'NTP', 'DNS', 'SMTP'],
    correctIndex: 0,
    correctAnswerText: 'Raft',
    explanation: 'Raft uses the election restriction.',
    topic: 'Consensus',
    difficulty: 'medium',
    bloomLevel: 'understand',
    points: 10,
    orderIndex: 0,
    aiGenerated: false,
    createdBy: 'faculty_1',
  },
  {
    id: 'q2',
    examId: 'exam_1',
    prompt: 'What property is sacrificed during a network partition if linearizability is chosen?',
    type: 'mcq',
    options: ['Availability', 'Durability', 'Encryption', 'Compression'],
    correctIndex: 0,
    correctAnswerText: 'Availability',
    explanation: 'CAP theorem trade-off.',
    topic: 'CAP Theorem',
    difficulty: 'easy',
    bloomLevel: 'remember',
    points: 10,
    orderIndex: 1,
    aiGenerated: false,
    createdBy: 'faculty_1',
  },
  {
    id: 'q3',
    examId: 'exam_1',
    prompt: 'Explain idempotency keys in distributed retries.',
    type: 'short_answer',
    options: [],
    correctIndex: -1,
    correctAnswerText:
      'Idempotency keys allow servers to deduplicate retried requests after network timeouts without duplicate mutations.',
    explanation: 'Deduplication guarantees safe retries.',
    topic: 'Fault Tolerance',
    difficulty: 'hard',
    bloomLevel: 'apply',
    points: 20,
    orderIndex: 2,
    aiGenerated: false,
    createdBy: 'faculty_1',
  },
];

describe('ExamNexus AI Scoring & Psychometric Analytics Engine', () => {
  it('evaluates MCQ and AI-graded short answers accurately with topic breakdown', () => {
    const result = evaluateAttempt(
      sampleQuestions,
      {
        q1: { selectedIndex: 0 },
        q2: { selectedIndex: 2 },
        q3: { textAnswer: 'They deduplicate retried mutations after timeouts.' },
      },
      70,
      {
        q3: { earnedPoints: 18, feedback: 'Accurate explanation of retry deduplication.' },
      }
    );

    expect(result.score).toBe(28);
    expect(result.maxScore).toBe(40);
    expect(result.percentage).toBe(70);
    expect(result.passed).toBe(true);
    expect(result.strongTopics).toContain('Consensus');
    expect(result.weakTopics).toContain('CAP Theorem');
    expect(result.topicScores['Fault Tolerance'].accuracy).toBe(90);
  });

  it('uses deterministic keyword rubric fallback when AI short-answer grade is absent', () => {
    const result = evaluateAttempt(
      sampleQuestions,
      {
        q1: { selectedIndex: 0 },
        q2: { selectedIndex: 0 },
        q3: {
          textAnswer:
            'Idempotency keys allow servers to deduplicate retried requests after network timeouts without duplicate mutations.',
        },
      },
      70
    );

    expect(result.score).toBe(40);
    expect(result.percentage).toBe(100);
    expect(result.passed).toBe(true);
  });

  it('returns zeroed analytics with empty arrays when no completed attempts exist', () => {
    const summary = computeAnalyticsSummary([]);
    expect(summary.totalAttempts).toBe(0);
    expect(summary.completedAttempts).toBe(0);
    expect(summary.averageScore).toBe(0);
    expect(summary.passRate).toBe(0);
    expect(summary.topicMastery).toEqual([]);
    expect(summary.recommendedDifficulty).toBe('foundational');
  });

  it('computes real cohort averages, score distributions, and adaptive difficulty tiers', () => {
    const attempts: ExamAttempt[] = [
      {
        id: 'att_1',
        examId: 'exam_1',
        examTitle: 'Distributed Systems',
        examSubject: 'CS',
        studentId: 'stu_1',
        studentName: 'Alex',
        status: 'graded',
        timeSpentSeconds: 900,
        answers: {},
        score: 36,
        maxScore: 40,
        percentage: 90,
        passed: true,
        topicScores: {
          Consensus: { earned: 10, possible: 10, accuracy: 100, questionCount: 1 },
          'CAP Theorem': { earned: 8, possible: 10, accuracy: 80, questionCount: 1 },
        },
        integrityEventsCount: 0,
        tabSwitches: 0,
        adaptiveSummary: '',
      },
      {
        id: 'att_2',
        examId: 'exam_1',
        examTitle: 'Distributed Systems',
        examSubject: 'CS',
        studentId: 'stu_2',
        studentName: 'Jordan',
        status: 'graded',
        timeSpentSeconds: 1200,
        answers: {},
        score: 32,
        maxScore: 40,
        percentage: 80,
        passed: true,
        topicScores: {
          Consensus: { earned: 10, possible: 10, accuracy: 100, questionCount: 1 },
          'CAP Theorem': { earned: 4, possible: 10, accuracy: 40, questionCount: 1 },
        },
        integrityEventsCount: 1,
        tabSwitches: 1,
        adaptiveSummary: '',
      },
    ];

    const summary = computeAnalyticsSummary(attempts);
    expect(summary.completedAttempts).toBe(2);
    expect(summary.averageScore).toBe(85);
    expect(summary.passRate).toBe(100);
    expect(summary.integrityAlertRate).toBe(50);
    expect(summary.recommendedDifficulty).toBe('advanced');
    expect(summary.topicMastery[0].topic).toBe('CAP Theorem');
    expect(summary.topicMastery[0].accuracy).toBe(60);
  });

  it('formats exam durations accurately', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65)).toBe('01:05');
    expect(formatDuration(1500)).toBe('25:00');
  });
});
