import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  answerStudentQueryLocally,
  buildAdaptivePlanLocally,
  explainQuestionLocally,
  generateQuestionsLocally,
  gradeShortAnswerLocally,
} from '../src/lib/local-ai-fallback.ts';
import { groupQuestionsBySection } from '../src/lib/question-sections.ts';

describe('Local Deterministic AI Fallback & Supabase Migration Readiness', () => {
  it('synthesizes all 6 question types grounded in uploaded study text with citations', () => {
    const sampleText =
      'Raft consensus guarantees election safety by allowing at most one leader per term. Network partitions require choosing between linearizable consistency and availability under the CAP theorem. Idempotency keys prevent duplicate payment processing when clients retry requests.';
    const qs = generateQuestionsLocally({
      subject: 'Computer Science',
      topic: 'Distributed Systems',
      difficulty: 'medium',
      count: 6,
      questionType: 'mixed',
      bloomFocus: 'apply',
      syllabusContext: sampleText,
      sourceDocument: 'Distributed_Systems_Notes.pdf',
    });

    expect(qs).toHaveLength(6);
    const types = new Set(qs.map((q) => q.type));
    expect(types.has('mcq')).toBe(true);
    expect(types.has('multi_select')).toBe(true);
    expect(types.has('true_false')).toBe(true);
    expect(types.has('fill_blank')).toBe(true);
    expect(types.has('short_answer')).toBe(true);
    expect(types.has('descriptive')).toBe(true);
    expect(qs.every((q) => q.sourceDocument === 'Distributed_Systems_Notes.pdf')).toBe(true);
  });

  it('grades short answers proportionally using key-concept rubric matching', () => {
    const strong = gradeShortAnswerLocally({
      referenceAnswer:
        'Lamport clocks preserve happens-before causal ordering, while vector clocks detect concurrent distributed events.',
      studentAnswer:
        'Lamport clocks preserve happens-before ordering whereas vector clocks detect concurrent events.',
      maxPoints: 10,
    });
    const empty = gradeShortAnswerLocally({
      referenceAnswer: 'Vector clocks detect concurrent events.',
      studentAnswer: '   ',
      maxPoints: 10,
    });

    expect(strong.earnedPoints).toBeGreaterThanOrEqual(7);
    expect(empty.earnedPoints).toBe(0);
  });

  it('generates grounded adaptive study plans, explanations, and course-grounded answers without Gemini key', () => {
    const plan = buildAdaptivePlanLocally({
      studentName: 'Aarav',
      examTitle: 'Distributed Systems',
      percentage: 58,
      weakTopics: ['Consensus Protocols'],
      strongTopics: ['Idempotency'],
      topicScores: {
        'Consensus Protocols': { earned: 4, possible: 10, accuracy: 40, questionCount: 2 },
        Idempotency: { earned: 10, possible: 10, accuracy: 100, questionCount: 1 },
      },
    });
    expect(plan.summary).toContain('Consensus Protocols');
    expect(plan.recommendations.length).toBeGreaterThanOrEqual(3);
    expect(plan.targetScore).toBeGreaterThan(58);

    const explanation = explainQuestionLocally({
      prompt: 'What is a quorum in a 5-node cluster?',
      correctAnswer: '3',
      studentAnswer: '2',
      topic: 'Consensus',
    });
    expect(explanation).toContain('3');

    const tutor = answerStudentQueryLocally({
      question: 'How does Raft guarantee election safety?',
      subject: 'Distributed Systems',
      weakTopics: ['Consensus'],
      materialTitle: 'Lecture_4.pdf',
      materialExcerpt:
        'Raft guarantees election safety by ensuring at most one leader can be elected in a given term using majority quorums. Heartbeats maintain leadership authority.',
    });
    expect(tutor.groundedInMaterial).toBe(true);
    expect(tutor.answer).toContain('Lecture_4.pdf');
    expect(tutor.answer).toContain('election safety');
  });

  it('ships complete v2 Supabase SQL migration with all 9 tables, 6 question types, RLS, and demo seed', () => {
    const migration = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/001_examnexus_schema.sql'),
      'utf-8'
    );
    const seed = fs.readFileSync(path.resolve(process.cwd(), 'supabase/seed.sql'), 'utf-8');

    for (const table of [
      'public.users',
      'public.exams',
      'public.questions',
      'public.attempts',
      'public.proctor_logs',
      'public.study_plans',
      'public.study_materials',
      'public.notifications',
      'public.audit_logs',
    ]) {
      expect(migration).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
      expect(migration).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    }
    expect(migration).toContain("'multi_select'");
    expect(migration).toContain("'descriptive'");
    expect(migration).toContain('results_published');
    expect(migration).toContain('negative_marking');
    expect(seed).toContain('exam_demo_distributed_systems');
    expect(seed).toContain('mat_demo_distributed_notes');
  });

  it('generates 25 distinct multi-format questions beyond the old 10/12 cap and builds custom adaptive plans', () => {
    const bulk = generateQuestionsLocally({
      subject: 'Operating Systems',
      topic: 'Virtual Memory',
      difficulty: 'hard',
      count: 25,
      questionType: 'mcq',
      bloomFocus: 'analyze',
      syllabusContext: '',
    });
    expect(bulk).toHaveLength(25);
    expect(new Set(bulk.map((q) => q.prompt)).size).toBe(25);

    const customPlan = buildAdaptivePlanLocally({
      studentName: 'Aarav',
      examTitle: 'OS Midterm Sprint',
      percentage: 0,
      weakTopics: ['Page Replacement', 'TLB Shootdown'],
      strongTopics: [],
      topicScores: {},
      goalNotes: '45 mins/day for 5 days',
    });
    expect(customPlan.targetScore).toBe(90);
    expect(customPlan.summary).toContain('Page Replacement');
    expect(customPlan.recommendations.length).toBeGreaterThanOrEqual(4);
  });

  it('cites exact [Page X] numbers from uploaded notes in both sourcePage and answer explanations', () => {
    const pagedNotes = [
      '[Page 1]\nRaft consensus elects a single leader per term using randomized election timeouts.',
      '[Page 2]\nTwo-Phase Commit uses a coordinator to prepare and commit distributed transactions.',
      '[Page 4]\nConsistent hashing maps keys and nodes onto a ring to minimize re-sharding.',
    ].join('\n\n');

    const qs = generateQuestionsLocally({
      subject: 'Distributed Systems',
      topic: 'Replication & Partitioning',
      difficulty: 'medium',
      count: 3,
      questionType: 'mixed',
      bloomFocus: 'apply',
      syllabusContext: pagedNotes,
      sourceDocument: 'Lecture_Notes.pdf',
    });

    expect(qs).toHaveLength(3);
    expect(qs[0].sourcePage).toBe('Page 1');
    expect(qs[0].explanation).toContain('Page 1');
    expect(qs[1].sourcePage).toBe('Page 2');
    expect(qs[1].explanation).toContain('Page 2');
    expect(qs[2].sourcePage).toBe('Page 4');
    expect(qs[2].explanation).toContain('Page 4');
  });

  it('keeps MCQ, Short Answer, and Brief/Long questions strictly grouped by section even when shuffled', () => {
    const mixed = [
      { type: 'descriptive' as const, prompt: 'Long essay prompt' },
      { type: 'mcq' as const, prompt: 'MCQ 1' },
      { type: 'short_answer' as const, prompt: 'Short 1' },
      { type: 'mcq' as const, prompt: 'MCQ 2' },
      { type: 'true_false' as const, prompt: 'TF 1' },
      { type: 'descriptive' as const, prompt: 'Long essay 2' },
    ];

    const grouped = groupQuestionsBySection(mixed, true);
    expect(grouped.sections.map((s) => s.key)).toEqual([
      'section_mcq',
      'section_objective',
      'section_short',
      'section_long',
    ]);
    expect(grouped.ordered.slice(0, 2).every((q) => q.type === 'mcq')).toBe(true);
    expect(grouped.ordered[2].type).toBe('true_false');
    expect(grouped.ordered[3].type).toBe('short_answer');
    expect(grouped.ordered.slice(4).every((q) => q.type === 'descriptive')).toBe(true);
  });

  it('generates exact sectionCounts per format from paged notes with Page citations in answers', () => {
    const pagedNotes = [
      '[Page 1]\nTCP uses a three-way handshake (SYN, SYN-ACK, ACK) to establish reliable connections.',
      '[Page 3]\nCongestion control adjusts the congestion window using slow start and additive increase.',
      '[Page 5]\nTLS encrypts transport sessions using asymmetric key exchange followed by symmetric session keys.',
    ].join('\n\n');

    const qs = generateQuestionsLocally({
      subject: 'Computer Networks',
      topic: 'Transport Protocols',
      difficulty: 'medium',
      count: 6,
      questionType: 'mixed',
      bloomFocus: 'apply',
      syllabusContext: pagedNotes,
      sourceDocument: 'Networks_Ch4.pdf',
      sectionCounts: {
        mcq: 2,
        short_answer: 2,
        descriptive: 1,
        true_false: 1,
      },
    });

    expect(qs).toHaveLength(6);
    expect(qs.slice(0, 2).every((q) => q.type === 'mcq')).toBe(true);
    expect(qs[2].type).toBe('true_false');
    expect(qs.slice(3, 5).every((q) => q.type === 'short_answer')).toBe(true);
    expect(qs[5].type).toBe('descriptive');
    expect(qs.every((q) => /Page \d+/.test(q.sourcePage || ''))).toBe(true);
    expect(qs.every((q) => /Page \d+/.test(q.correctAnswerText || ''))).toBe(true);
  });
});
