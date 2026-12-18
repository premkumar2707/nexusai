import type {
  AnalyticsSummary,
  AnswerRecord,
  BlueprintValidationReport,
  ExamAttempt,
  ExamDifficulty,
  KnowledgeGapDiagnostic,
  KnowledgeGapLevel,
  LearningRecoveryComparison,
  Question,
  QuestionDifficulty,
  QuestionQualityMetric,
  TopicScoreEntry,
} from '../types/examnexus.ts';

export interface ScoringResult {
  score: number;
  maxScore: number;
  percentage: number;
  passed: boolean;
  manualReviewPending: boolean;
  topicScores: Record<string, TopicScoreEntry>;
  gradedAnswers: Record<string, AnswerRecord>;
  weakTopics: string[];
  strongTopics: string[];
}

function tokenize(text: string): string[] {
  return Array.from(
    new Set(
      (text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3)
    )
  );
}

/**
 * Computes Jaccard lexical similarity between two text strings (0..1).
 * Used for blueprint duplicate-question warnings.
 */
export function computeTextSimilarity(a: string, b: string): number {
  const tokensA = new Set(tokenize(a));
  const tokensB = new Set(tokenize(b));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection += 1;
  }
  const union = tokensA.size + tokensB.size - intersection;
  return union > 0 ? Math.round((intersection / union) * 1000) / 1000 : 0;
}

/**
 * Deterministic scoring engine supporting all 6 question types:
 * mcq, multi_select, true_false, fill_blank, short_answer, and descriptive.
 * Supports optional negative marking for objective questions and external AI/faculty rubric grades.
 */
export function evaluateAttempt(
  questions: Question[],
  answers: Record<string, AnswerRecord>,
  passingScore: number,
  shortAnswerGrades?: Record<string, { earnedPoints: number; feedback: string }>,
  negativeMarking = 0
): ScoringResult {
  let score = 0;
  let maxScore = 0;
  let manualReviewPending = false;
  const safeNeg = Math.min(2, Math.max(0, Number(negativeMarking) || 0));
  const topicBuckets: Record<string, { earned: number; possible: number; questionCount: number }> = {};
  const gradedAnswers: Record<string, AnswerRecord> = {};

  for (const q of questions) {
    const pts = Math.max(1, Number(q.points) || 1);
    maxScore += pts;

    if (!topicBuckets[q.topic]) {
      topicBuckets[q.topic] = { earned: 0, possible: 0, questionCount: 0 };
    }
    topicBuckets[q.topic].possible += pts;
    topicBuckets[q.topic].questionCount += 1;

    const current = answers[q.id] || {};
    let earned = 0;
    let feedback = current.feedback || '';

    if (q.type === 'mcq' || q.type === 'true_false') {
      const hasAnswer = typeof current.selectedIndex === 'number' && current.selectedIndex >= 0;
      if (!hasAnswer) {
        earned = 0;
        feedback = 'Unanswered.';
      } else if (current.selectedIndex === q.correctIndex) {
        earned = pts;
        feedback = 'Correct selection.';
      } else {
        earned = safeNeg > 0 ? -Math.round(pts * safeNeg * 10) / 10 : 0;
        feedback = q.explanation || 'Incorrect selection; review reference explanation.';
      }
    } else if (q.type === 'multi_select') {
      const expected = Array.from(
        new Set(
          Array.isArray(q.correctIndices) && q.correctIndices.length > 0
            ? q.correctIndices
            : q.correctIndex >= 0
              ? [q.correctIndex]
              : []
        )
      ).sort((a, b) => a - b);
      const selected = Array.from(
        new Set(Array.isArray(current.selectedIndices) ? current.selectedIndices : [])
      ).sort((a, b) => a - b);

      if (selected.length === 0) {
        earned = 0;
        feedback = 'No options selected.';
      } else if (expected.length === 0) {
        earned = 0;
        feedback = 'Reference key missing.';
      } else {
        const correctHits = selected.filter((idx) => expected.includes(idx)).length;
        const wrongHits = selected.filter((idx) => !expected.includes(idx)).length;
        const netRatio = Math.max(0, (correctHits - wrongHits) / expected.length);
        if (correctHits === expected.length && wrongHits === 0) {
          earned = pts;
          feedback = 'All correct options selected.';
        } else if (netRatio > 0) {
          earned = Math.round(pts * netRatio * 10) / 10;
          feedback = `Partial match (${correctHits}/${expected.length} correct, ${wrongHits} incorrect).`;
        } else {
          earned = safeNeg > 0 ? -Math.round(pts * safeNeg * 10) / 10 : 0;
          feedback = q.explanation || 'Selected options did not match the reference set.';
        }
      }
    } else if (q.type === 'fill_blank') {
      const response = (current.textAnswer || '').trim().toLowerCase();
      const acceptedAnswers = (q.correctAnswerText || '')
        .split('|')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (!response) {
        earned = 0;
        feedback = 'Blank left unanswered.';
      } else if (acceptedAnswers.some((ans) => response === ans)) {
        earned = pts;
        feedback = 'Exact match.';
      } else {
        earned = 0;
        feedback = `Expected: ${q.correctAnswerText || 'see explanation'}.`;
      }
    } else {
      // short_answer or descriptive
      const aiGrade = shortAnswerGrades?.[q.id];
      if (current.manuallyGraded && typeof current.earnedPoints === 'number') {
        earned = Math.min(pts, Math.max(0, Math.round(current.earnedPoints * 10) / 10));
        feedback = current.feedback || 'Evaluated by faculty.';
      } else if (aiGrade) {
        earned = Math.min(pts, Math.max(0, Math.round(aiGrade.earnedPoints * 10) / 10));
        feedback = aiGrade.feedback;
        if (q.type === 'descriptive') {
          manualReviewPending = true;
        }
      } else {
        const response = (current.textAnswer || '').trim().toLowerCase();
        const reference = (q.correctAnswerText || '').trim().toLowerCase();
        if (q.type === 'descriptive' && response) {
          manualReviewPending = true;
        }
        if (!response) {
          earned = 0;
          feedback = 'No response submitted.';
        } else if (reference) {
          const refTokens = Array.from(
            new Set(
              reference
                .replace(/[^a-z0-9\s]/g, ' ')
                .split(/\s+/)
                .filter((w) => w.length >= 4)
            )
          );
          if (refTokens.length === 0) {
            earned = response.includes(reference) ? pts : 0;
          } else {
            const matched = refTokens.filter((token) => response.includes(token)).length;
            const ratio = matched / refTokens.length;
            if (ratio >= 0.7) earned = pts;
            else if (ratio >= 0.4) earned = Math.round(pts * 0.6 * 10) / 10;
            else if (ratio >= 0.2) earned = Math.round(pts * 0.25 * 10) / 10;
            else earned = 0;
          }
          feedback =
            q.type === 'descriptive'
              ? 'Provisional rubric estimate computed; queued for faculty review.'
              : earned >= pts * 0.7
                ? 'Key concepts addressed accurately.'
                : 'Partial conceptual coverage; review reference criteria.';
        }
      }
    }

    score += earned;
    topicBuckets[q.topic].earned += Math.max(0, earned);
    gradedAnswers[q.id] = {
      ...current,
      earnedPoints: earned,
      feedback,
    };
  }

  const clampedScore = Math.max(0, Math.round(score * 10) / 10);
  const percentage = maxScore > 0 ? Math.round((clampedScore / maxScore) * 1000) / 10 : 0;
  const passed = percentage >= passingScore;

  const topicScores: Record<string, TopicScoreEntry> = {};
  const weakTopics: string[] = [];
  const strongTopics: string[] = [];

  for (const [topic, bucket] of Object.entries(topicBuckets)) {
    const accuracy = bucket.possible > 0 ? Math.round((bucket.earned / bucket.possible) * 1000) / 10 : 0;
    topicScores[topic] = {
      earned: Math.round(bucket.earned * 10) / 10,
      possible: bucket.possible,
      accuracy,
      questionCount: bucket.questionCount,
    };
    if (accuracy < 65) {
      weakTopics.push(topic);
    } else if (accuracy >= 80) {
      strongTopics.push(topic);
    }
  }

  return {
    score: clampedScore,
    maxScore,
    percentage,
    passed,
    manualReviewPending,
    topicScores,
    gradedAnswers,
    weakTopics,
    strongTopics,
  };
}

/**
 * Classifies topic mastery into 5 evidence-gated diagnostic levels.
 * Prevents declaring a "Critical Gap" when question exposure is below minimum threshold (< 2 items).
 */
export function classifyKnowledgeGap(
  topic: string,
  accuracy: number,
  earned: number,
  possible: number,
  questionExposure: number,
  attemptCount: number
): KnowledgeGapDiagnostic {
  let level: KnowledgeGapLevel;
  let reasoning: string;
  let recommendedAction: string;

  if (questionExposure < 2) {
    level = 'Insufficient Evidence';
    reasoning = `Only ${questionExposure} evaluated question on "${topic}" (${accuracy}% accuracy). Complete at least 2 items before flagging a gap.`;
    recommendedAction = `Run a short adaptive practice drill on ${topic} to gather diagnostic confidence.`;
  } else if (accuracy >= 80) {
    level = 'Strong';
    reasoning = `Sustained ${accuracy}% mastery (${earned}/${possible} pts) across ${questionExposure} questions and ${attemptCount} attempt(s).`;
    recommendedAction = `Advance to higher-order Bloom (Analyze/Evaluate) items on ${topic}.`;
  } else if (accuracy >= 65) {
    level = 'Developing';
    reasoning = `Moderate ${accuracy}% performance (${earned}/${possible} pts) over ${questionExposure} questions shows emerging competency with occasional misses.`;
    recommendedAction = `Review missed explanations and practice medium-difficulty application questions on ${topic}.`;
  } else if (accuracy >= 45) {
    level = 'Needs Revision';
    reasoning = `Below-target ${accuracy}% accuracy across ${questionExposure} questions indicates conceptual confusion or procedural slips.`;
    recommendedAction = `Revisit core definitions and complete a targeted 5-item revision set on ${topic}.`;
  } else {
    level = 'Critical Gap';
    reasoning = `Low ${accuracy}% mastery (${earned}/${possible} pts) across ${questionExposure} questions signals a foundational misconception.`;
    recommendedAction = `Prioritize foundational review, study source excerpts, and retake diagnostic practice on ${topic}.`;
  }

  return {
    topic,
    accuracy,
    earned,
    possible,
    questionExposure,
    attemptCount,
    level,
    reasoning,
    recommendedAction,
  };
}

/**
 * Computes real psychometric & adaptive learning analytics strictly from persisted attempts.
 * Never fabricates data: returns explicit zeroes and empty arrays when no attempts exist.
 */
export function computeAnalyticsSummary(attempts: ExamAttempt[]): AnalyticsSummary {
  const totalAttempts = attempts.length;
  const completed = attempts.filter((a) => a.status === 'submitted' || a.status === 'graded');
  const completedAttempts = completed.length;

  const buckets = [
    { range: '0-49%', min: 0, max: 49.99, count: 0 },
    { range: '50-69%', min: 50, max: 69.99, count: 0 },
    { range: '70-84%', min: 70, max: 84.99, count: 0 },
    { range: '85-100%', min: 85, max: 100, count: 0 },
  ];

  if (completedAttempts === 0) {
    return {
      totalAttempts,
      completedAttempts: 0,
      averageScore: 0,
      passRate: 0,
      averageTimeSeconds: 0,
      integrityAlertRate: 0,
      scoreDistribution: buckets.map(({ range, count }) => ({ range, count })),
      topicMastery: [],
      knowledgeGaps: [],
      learningRecovery: [],
      recentTrend: [],
      recommendedDifficulty: 'foundational',
    };
  }

  let scoreSum = 0;
  let passedCount = 0;
  let timeSum = 0;
  let flaggedSessions = 0;
  const topicAgg: Record<
    string,
    { earned: number; possible: number; attempts: number; questionExposure: number }
  > = {};
  const examGroups: Record<string, { examTitle: string; scores: number[] }> = {};

  for (const att of completed) {
    const pct = Number(att.percentage) || 0;
    scoreSum += pct;
    if (att.passed) passedCount += 1;
    timeSum += Number(att.timeSpentSeconds) || 0;
    if ((Number(att.integrityEventsCount) || 0) > 0 || (Number(att.tabSwitches) || 0) > 0) {
      flaggedSessions += 1;
    }

    const bucket = buckets.find((b) => pct >= b.min && pct <= b.max) || buckets[buckets.length - 1];
    bucket.count += 1;

    if (!examGroups[att.examId]) {
      examGroups[att.examId] = { examTitle: att.examTitle, scores: [] };
    }
    examGroups[att.examId].scores.push(Math.round(pct * 10) / 10);

    if (att.topicScores && typeof att.topicScores === 'object') {
      for (const [topic, entry] of Object.entries(att.topicScores)) {
        if (!topicAgg[topic]) {
          topicAgg[topic] = { earned: 0, possible: 0, attempts: 0, questionExposure: 0 };
        }
        topicAgg[topic].earned += Number(entry.earned) || 0;
        topicAgg[topic].possible += Number(entry.possible) || 0;
        topicAgg[topic].attempts += 1;
        topicAgg[topic].questionExposure += Math.max(1, Number(entry.questionCount) || 1);
      }
    }
  }

  const averageScore = Math.round((scoreSum / completedAttempts) * 10) / 10;
  const passRate = Math.round((passedCount / completedAttempts) * 1000) / 10;
  const averageTimeSeconds = Math.round(timeSum / completedAttempts);
  const integrityAlertRate = Math.round((flaggedSessions / completedAttempts) * 1000) / 10;

  const topicMastery = Object.entries(topicAgg)
    .map(([topic, data]) => ({
      topic,
      earned: Math.round(data.earned * 10) / 10,
      possible: Math.round(data.possible * 10) / 10,
      attempts: data.attempts,
      questionExposure: data.questionExposure,
      accuracy: data.possible > 0 ? Math.round((data.earned / data.possible) * 1000) / 10 : 0,
    }))
    .sort((a, b) => a.accuracy - b.accuracy);

  const knowledgeGaps = topicMastery.map((item) =>
    classifyKnowledgeGap(
      item.topic,
      item.accuracy,
      item.earned,
      item.possible,
      item.questionExposure,
      item.attempts
    )
  );

  const learningRecovery: LearningRecoveryComparison[] = Object.entries(examGroups)
    .filter(([, group]) => group.scores.length >= 2)
    .map(([examId, group]) => {
      const firstScore = group.scores[0];
      const latestScore = group.scores[group.scores.length - 1];
      return {
        examId,
        examTitle: group.examTitle,
        firstScore,
        latestScore,
        delta: Math.round((latestScore - firstScore) * 10) / 10,
        attemptCount: group.scores.length,
      };
    });

  const recentTrend = completed.slice(-10).map((att, idx) => ({
    label: `#${idx + 1}`,
    score: Math.round((Number(att.percentage) || 0) * 10) / 10,
    examTitle: att.examTitle,
  }));

  let recommendedDifficulty: ExamDifficulty = 'intermediate';
  if (averageScore < 60) {
    recommendedDifficulty = 'foundational';
  } else if (averageScore >= 82) {
    recommendedDifficulty = 'advanced';
  }

  return {
    totalAttempts,
    completedAttempts,
    averageScore,
    passRate,
    averageTimeSeconds,
    integrityAlertRate,
    scoreDistribution: buckets.map(({ range, count }) => ({ range, count })),
    topicMastery,
    knowledgeGaps,
    learningRecovery,
    recentTrend,
    recommendedDifficulty,
  };
}

/**
 * Validates an examination blueprint before publishing: checks item count,
 * topic coverage, difficulty balance, and duplicate prompt similarity.
 */
export function validateExamBlueprint(questions: Question[]): BlueprintValidationReport {
  const totalQuestions = questions.length;
  const totalPoints = questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
  const topicCounts: Record<string, number> = {};
  const difficultyDistribution: Record<QuestionDifficulty, number> = {
    easy: 0,
    medium: 0,
    hard: 0,
  };
  const typeDistribution: Record<string, number> = {};

  for (const q of questions) {
    topicCounts[q.topic] = (topicCounts[q.topic] || 0) + 1;
    difficultyDistribution[q.difficulty] = (difficultyDistribution[q.difficulty] || 0) + 1;
    typeDistribution[q.type] = (typeDistribution[q.type] || 0) + 1;
  }

  const topicDistribution = Object.entries(topicCounts)
    .map(([topic, count]) => ({
      topic,
      count,
      share: totalQuestions > 0 ? Math.round((count / totalQuestions) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const duplicateWarnings: BlueprintValidationReport['duplicateWarnings'] = [];
  for (let i = 0; i < questions.length; i += 1) {
    for (let j = i + 1; j < questions.length; j += 1) {
      const sim = computeTextSimilarity(questions[i].prompt, questions[j].prompt);
      if (sim >= 0.65) {
        duplicateWarnings.push({
          indexA: i + 1,
          indexB: j + 1,
          similarity: Math.round(sim * 100),
          promptPreview: questions[i].prompt.slice(0, 90),
        });
      }
    }
  }

  const warnings: string[] = [];
  if (totalQuestions < 3) {
    warnings.push('Add at least 3 questions for reliable diagnostic scoring.');
  }
  if (topicDistribution.length === 1 && totalQuestions >= 4) {
    warnings.push('All questions belong to a single topic; consider covering multiple syllabus units.');
  }
  if (totalQuestions >= 4 && difficultyDistribution.hard === 0 && difficultyDistribution.medium === 0) {
    warnings.push('Exam contains only easy questions; add medium or hard items for discrimination.');
  }
  if (duplicateWarnings.length > 0) {
    warnings.push(`${duplicateWarnings.length} potential duplicate question pair(s) detected.`);
  }

  return {
    readyToPublish: totalQuestions >= 1 && duplicateWarnings.length === 0,
    totalQuestions,
    totalPoints,
    topicDistribution,
    difficultyDistribution,
    typeDistribution,
    duplicateWarnings,
    warnings,
  };
}

/**
 * Computes item-level Question Quality Intelligence from real graded attempts.
 * Never fabricates item metrics when attempts are insufficient.
 */
export function computeQuestionQualityMetrics(
  questions: Question[],
  attempts: ExamAttempt[]
): QuestionQualityMetric[] {
  const graded = attempts.filter((a) => a.status === 'submitted' || a.status === 'graded');
  const sortedByScore = [...graded].sort((a, b) => b.percentage - a.percentage);
  const splitSize = Math.max(1, Math.floor(sortedByScore.length / 2));
  const topHalf = sortedByScore.slice(0, splitSize);
  const bottomHalf = sortedByScore.slice(-splitSize);

  return questions.map((q) => {
    const pts = Math.max(1, Number(q.points) || 1);
    let responsesCount = 0;
    let earnedRatioSum = 0;

    for (const att of graded) {
      const ans = att.answers?.[q.id];
      if (!ans) continue;
      responsesCount += 1;
      earnedRatioSum += Math.max(0, Number(ans.earnedPoints) || 0) / pts;
    }

    const successRate =
      responsesCount > 0 ? Math.round((earnedRatioSum / responsesCount) * 1000) / 10 : 0;

    let discriminationIndex = 0;
    if (graded.length >= 2) {
      const topRate =
        topHalf.reduce((sum, a) => sum + Math.max(0, Number(a.answers?.[q.id]?.earnedPoints) || 0) / pts, 0) /
        topHalf.length;
      const bottomRate =
        bottomHalf.reduce(
          (sum, a) => sum + Math.max(0, Number(a.answers?.[q.id]?.earnedPoints) || 0) / pts,
          0
        ) / bottomHalf.length;
      discriminationIndex = Math.round((topRate - bottomRate) * 100) / 100;
    }

    let qualityFlag: QuestionQualityMetric['qualityFlag'] = 'Calibrated';
    if (responsesCount < 2) {
      qualityFlag = 'Insufficient Data';
    } else if (discriminationIndex < 0) {
      qualityFlag = 'Review Distractors';
    } else if (successRate >= 92) {
      qualityFlag = 'Too Easy';
    } else if (successRate <= 25) {
      qualityFlag = 'Too Hard';
    }

    return {
      questionId: q.id,
      prompt: q.prompt,
      topic: q.topic,
      difficulty: q.difficulty,
      type: q.type,
      responsesCount,
      successRate,
      discriminationIndex,
      qualityFlag,
    };
  });
}

/**
 * Selects practice questions dynamically prioritizing weak/critical knowledge-gap topics.
 */
export function selectAdaptivePracticeQuestions(
  pool: Question[],
  knowledgeGaps: KnowledgeGapDiagnostic[],
  focusTopic?: string,
  maxItems = 8
): Question[] {
  if (pool.length === 0) return [];
  const gapPriority = new Map<string, number>();
  for (const g of knowledgeGaps) {
    const weight =
      g.level === 'Critical Gap'
        ? 4
        : g.level === 'Needs Revision'
          ? 3
          : g.level === 'Developing'
            ? 2
            : g.level === 'Insufficient Evidence'
              ? 2
              : 1;
    gapPriority.set(g.topic.toLowerCase(), weight);
  }

  const filtered =
    focusTopic && focusTopic !== 'ALL'
      ? pool.filter((q) => q.topic.toLowerCase() === focusTopic.toLowerCase())
      : pool;
  const working = filtered.length > 0 ? [...filtered] : [...pool];

  working.sort((a, b) => {
    const pA = gapPriority.get(a.topic.toLowerCase()) ?? 2;
    const pB = gapPriority.get(b.topic.toLowerCase()) ?? 2;
    if (pB !== pA) return pB - pA;
    const diffRank = { easy: 1, medium: 2, hard: 3 };
    return diffRank[a.difficulty] - diffRank[b.difficulty];
  });

  return working.slice(0, maxItems);
}

/**
 * Formats seconds cleanly as MM:SS for exam timers and analytics tables.
 */
export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
