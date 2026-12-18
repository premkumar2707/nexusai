/**
 * ExamNexus AI — Deterministic Local NLP & Rubric Fallback Engine
 *
 * Keeps every AI-assisted workflow fully operational when GEMINI_API_KEY
 * is not yet configured (zero paid API lock-in). Automatically yields to
 * Gemini (`gemini-4-hydrogen`) as soon as GEMINI_API_KEY is supplied.
 */

import { computeTextSimilarity } from './analytics.ts';
import { getCanonicalSectionTitle, groupQuestionsBySection } from './question-sections.ts';
import type { BloomLevel, QuestionDifficulty, QuestionType } from '../types/examnexus.ts';

export interface LocalQuestionGenInput {
  subject: string;
  topic: string;
  difficulty: QuestionDifficulty;
  count: number;
  questionType: QuestionType | 'mixed';
  bloomFocus: BloomLevel;
  syllabusContext?: string;
  sourceDocument?: string;
  sectionCounts?: Partial<Record<QuestionType, number>>;
}

export interface LocalGeneratedQuestion {
  prompt: string;
  type: QuestionType;
  options: string[];
  correctIndex: number;
  correctIndices?: number[];
  correctAnswerText: string;
  explanation: string;
  topic: string;
  section: string;
  difficulty: QuestionDifficulty;
  bloomLevel: BloomLevel;
  points: number;
  sourceDocument?: string;
  sourcePage?: string;
}

const STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'between', 'could', 'during',
  'every', 'first', 'found', 'great', 'however', 'including', 'large', 'might',
  'must', 'never', 'other', 'should', 'since', 'small', 'still', 'study',
  'system', 'systems', 'their', 'there', 'these', 'thing', 'think', 'those',
  'through', 'under', 'using', 'where', 'which', 'while', 'within', 'without',
  'would', 'because', 'before', 'being', 'below', 'under', 'chapter', 'section',
]);

function extractSentences(text: string): string[] {
  return text
    .replace(/\[Page\s+\d+\]/gi, ' ')
    .split(/(?<=[.!?])\s+|\n+|[•▪‣]\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 22 && s.length <= 420);
}

interface PageTaggedSentence {
  page: string;
  sentence: string;
}

function extractPageTaggedSentences(text: string): PageTaggedSentence[] {
  const pageHeaderRegex = /\[Page\s+(\d+)\]/gi;
  const matches = Array.from(text.matchAll(pageHeaderRegex));

  if (matches.length > 0) {
    const tagged: PageTaggedSentence[] = [];
    for (let idx = 0; idx < matches.length; idx += 1) {
      const m = matches[idx];
      const pageNum = m[1];
      const start = (m.index ?? 0) + m[0].length;
      const end = idx + 1 < matches.length ? (matches[idx + 1].index ?? text.length) : text.length;
      const slice = text.slice(start, end);
      const sents = extractSentences(slice);
      for (const s of sents) {
        tagged.push({ page: `Page ${pageNum}`, sentence: s });
      }
    }
    if (tagged.length > 0) return tagged;
  }

  const flat = extractSentences(text);
  return flat.map((sentence, idx) => ({
    page: `Page ${Math.floor(idx / 3) + 1}`,
    sentence,
  }));
}

function extractKeyTerms(text: string, limit = 16): string[] {
  const counts = new Map<string, number>();
  const words = text.replace(/\[Page\s+\d+\]/gi, ' ').match(/\b[A-Za-z][A-Za-z0-9-]{4,28}\b/g) || [];
  for (const raw of words) {
    const lower = raw.toLowerCase();
    if (STOPWORDS.has(lower)) continue;
    counts.set(raw, (counts.get(raw) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([term]) => term);
}

export function generateQuestionsLocally(
  input: LocalQuestionGenInput
): LocalGeneratedQuestion[] {
  const {
    subject,
    topic,
    difficulty,
    count,
    questionType,
    bloomFocus,
    syllabusContext = '',
    sourceDocument = '',
    sectionCounts,
  } = input;

  const cleanSource = syllabusContext.trim();
  const taggedSentences = cleanSource ? extractPageTaggedSentences(cleanSource) : [];
  const keyTerms = cleanSource ? extractKeyTerms(cleanSource, 28) : [];

  const canonicalTypeOrder: QuestionType[] = [
    'mcq',
    'multi_select',
    'true_false',
    'fill_blank',
    'short_answer',
    'descriptive',
  ];

  // Build ordered type plan WITHOUT interleaving formats together
  const plannedTypes: QuestionType[] = [];
  if (sectionCounts && Object.values(sectionCounts).some((n) => (n || 0) > 0)) {
    for (const t of canonicalTypeOrder) {
      const requested = Math.max(0, Math.min(50, Math.round(Number(sectionCounts[t]) || 0)));
      for (let k = 0; k < requested && plannedTypes.length < 50; k += 1) {
        plannedTypes.push(t);
      }
    }
  } else if (questionType === 'mixed') {
    const countsByType: Record<QuestionType, number> = {
      mcq: 0,
      multi_select: 0,
      true_false: 0,
      fill_blank: 0,
      short_answer: 0,
      descriptive: 0,
    };
    // Deterministic balanced allocation, emitted grouped by Section A -> B -> C -> D
    const allocationOrder: QuestionType[] = [
      'mcq',
      'multi_select',
      'true_false',
      'fill_blank',
      'short_answer',
      'descriptive',
    ];
    for (let i = 0; i < count; i += 1) {
      const t = allocationOrder[i % allocationOrder.length];
      countsByType[t] += 1;
    }
    for (const t of canonicalTypeOrder) {
      for (let k = 0; k < countsByType[t]; k += 1) {
        plannedTypes.push(t);
      }
    }
  } else {
    for (let i = 0; i < count; i += 1) {
      plannedTypes.push(questionType);
    }
  }

  const effectiveCount = plannedTypes.length > 0 ? plannedTypes.length : count;
  const basePoints = difficulty === 'hard' ? 15 : difficulty === 'medium' ? 10 : 5;
  const results: LocalGeneratedQuestion[] = [];

  const angles = [
    'conceptual definition',
    'real-world edge case',
    'architectural trade-off',
    'fault tolerance impact',
    'operational constraint',
    'verification strategy',
  ];

  const docName = sourceDocument || (cleanSource ? 'Uploaded Notes' : '');

  for (let i = 0; i < effectiveCount; i += 1) {
    const qType: QuestionType = plannedTypes[i] || 'mcq';
    const canonicalSection = getCanonicalSectionTitle(qType);
    const angle = angles[Math.floor(i / Math.max(1, taggedSentences.length)) % angles.length];
    const qNum = i + 1;
    const picked =
      taggedSentences.length > 0
        ? taggedSentences[i % taggedSentences.length]
        : {
            page: sourceDocument ? `Page ${Math.min(20, Math.floor(i / 2) + 1)}` : '',
            sentence: `Core ${subject} principles in ${topic} (${angle}) require verifiable rigor, deterministic trade-off analysis, and structured implementation.`,
          };
    const sentence = picked.sentence;
    const sentenceTerms = extractKeyTerms(sentence, 6);
    const primaryTerm =
      sentenceTerms[0] || keyTerms[i % Math.max(1, keyTerms.length)] || topic;
    const altTerm1 =
      sentenceTerms[1] || keyTerms[(i + 1) % Math.max(1, keyTerms.length)] || `${topic} reliability`;
    const altTerm2 =
      sentenceTerms[2] || keyTerms[(i + 2) % Math.max(1, keyTerms.length)] || `${subject} architecture`;
    const pageRef = picked.page || undefined;
    const citationTag = pageRef ? ` (${docName ? `${docName}, ` : ''}${pageRef})` : '';
    const pageSuffix = pageRef ? ` [${pageRef}]` : '';

    if (qType === 'true_false') {
      results.push({
        prompt: `Q${qNum} (True or False — ${angle}): According to the ${topic} notes${pageRef ? ` (${pageRef})` : ''}, "${sentence}"`,
        type: 'true_false',
        options: ['True', 'False'],
        correctIndex: 0,
        correctAnswerText: pageRef ? `True (${pageRef})` : 'True',
        explanation: `Directly supported by your notes${citationTag}: "${sentence}"`,
        topic,
        section: canonicalSection,
        difficulty,
        bloomLevel: bloomFocus,
        points: Math.max(5, Math.round(basePoints * 0.6)),
        ...(sourceDocument ? { sourceDocument } : {}),
        ...(pageRef ? { sourcePage: pageRef } : {}),
      });
      continue;
    }

    if (qType === 'fill_blank') {
      const escapedTerm = primaryTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\b${escapedTerm}\\b`, 'i');
      const blanked = regex.test(sentence)
        ? sentence.replace(regex, '________')
        : `In ${topic} (${subject}), the core concept described as "${sentence.slice(0, 120)}..." centers on ________.`;
      results.push({
        prompt: `Fill in the blank: ${blanked}`,
        type: 'fill_blank',
        options: [],
        correctIndex: -1,
        correctAnswerText: primaryTerm,
        explanation: `The exact term from your notes${citationTag} is "${primaryTerm}": "${sentence}"`,
        topic,
        section: canonicalSection,
        difficulty,
        bloomLevel: bloomFocus,
        points: Math.max(5, Math.round(basePoints * 0.6)),
        ...(sourceDocument ? { sourceDocument } : {}),
        ...(pageRef ? { sourcePage: pageRef } : {}),
      });
      continue;
    }

    if (qType === 'multi_select') {
      const options = [
        `Directly applies ${primaryTerm} within ${topic} design`,
        `Evaluates ${altTerm1} trade-offs as outlined in the notes`,
        `Eliminates all verification, testing, and fault handling requirements`,
        `Connects ${altTerm2} principles to measurable outcomes`,
      ];
      results.push({
        prompt: `Select ALL statements that accurately reflect ${topic} in ${subject} based on your study notes${pageRef ? ` (${pageRef})` : ''}.`,
        type: 'multi_select',
        options,
        correctIndex: -1,
        correctIndices: [0, 1, 3],
        correctAnswerText: `${options[0]}; ${options[1]}; ${options[3]}${pageSuffix}`,
        explanation: `Grounded in your notes${citationTag}: "${sentence}". Skipping verification and fault handling contradicts the text.`,
        topic,
        section: canonicalSection,
        difficulty,
        bloomLevel: bloomFocus,
        points: basePoints + 5,
        ...(sourceDocument ? { sourceDocument } : {}),
        ...(pageRef ? { sourcePage: pageRef } : {}),
      });
      continue;
    }

    if (qType === 'short_answer') {
      results.push({
        prompt: `Based on your ${topic} notes${pageRef ? ` (${pageRef})` : ''}, explain the role of ${primaryTerm} in ${subject} and why it matters in practice.`,
        type: 'short_answer',
        options: [],
        correctIndex: -1,
        correctAnswerText: `${sentence} Key concepts: ${primaryTerm}, ${altTerm1}${pageRef ? ` (${pageRef})` : ''}.`,
        explanation: `Reference answer from${citationTag || ' study notes'}: define ${primaryTerm} and connect it to ${altTerm1} as explained in "${sentence.slice(0, 160)}".`,
        topic,
        section: canonicalSection,
        difficulty,
        bloomLevel: bloomFocus,
        points: basePoints,
        ...(sourceDocument ? { sourceDocument } : {}),
        ...(pageRef ? { sourcePage: pageRef } : {}),
      });
      continue;
    }

    if (qType === 'descriptive') {
      results.push({
        prompt: `Using the uploaded ${topic} material${pageRef ? ` (${pageRef})` : ''}, write a brief/long structured analysis involving ${primaryTerm} and ${altTerm1}. Address constraints, trade-offs, and verification.`,
        type: 'descriptive',
        options: [],
        correctIndex: -1,
        correctAnswerText: `Model Answer (${pageRef || 'Notes'}): (1) Foundation referencing ${primaryTerm}; (2) Trade-off analysis involving ${altTerm1}; (3) Failure/edge-case handling; (4) Verification strategy. Source anchor: ${sentence}`,
        explanation: `Award marks across conceptual accuracy, trade-offs, and verification grounded in${citationTag || ' the study notes'}.`,
        topic,
        section: canonicalSection,
        difficulty,
        bloomLevel: bloomFocus,
        points: Math.min(100, basePoints + 10),
        ...(sourceDocument ? { sourceDocument } : {}),
        ...(pageRef ? { sourcePage: pageRef } : {}),
      });
      continue;
    }

    // Default: MCQ
    const correctOption = sentence.length > 160 ? `${sentence.slice(0, 157)}...` : sentence;
    const options = [
      correctOption,
      `${primaryTerm} is strictly deprecated in ${subject} and should never be used in ${topic}.`,
      `${altTerm1} guarantees zero overhead and eliminates all architectural trade-offs.`,
      `${topic} operates independently of ${subject} specifications and requires no validation.`,
    ];
    const rotate = i % 4;
    const rotated = options.map((_, idx) => options[(idx + rotate) % 4]);
    const correctIndex = rotated.indexOf(correctOption);

    results.push({
      prompt: `Q${qNum} (${angle}): Which statement accurately matches your notes on ${primaryTerm} in ${topic}?`,
      type: 'mcq',
      options: rotated,
      correctIndex,
      correctAnswerText: `${correctOption}${pageSuffix}`,
      explanation: `Answer stated in your notes${citationTag}: "${sentence}"`,
      topic,
      section: canonicalSection,
      difficulty,
      bloomLevel: bloomFocus,
      points: basePoints,
      ...(sourceDocument ? { sourceDocument } : {}),
      ...(pageRef ? { sourcePage: pageRef } : {}),
    });
  }

  return groupQuestionsBySection(results).ordered;
}

export function gradeShortAnswerLocally(input: {
  referenceAnswer: string;
  studentAnswer: string;
  maxPoints: number;
}): { earnedPoints: number; feedback: string } {
  const { referenceAnswer, studentAnswer, maxPoints } = input;
  const trimmed = studentAnswer.trim();
  if (!trimmed) {
    return { earnedPoints: 0, feedback: 'No answer provided.' };
  }

  const refTerms = extractKeyTerms(referenceAnswer, 12);
  const lowerStudent = trimmed.toLowerCase();
  const matchedTerms = refTerms.filter((t) => lowerStudent.includes(t.toLowerCase()));
  const termCoverage = refTerms.length > 0 ? matchedTerms.length / refTerms.length : 0;
  const jaccard = computeTextSimilarity(trimmed, referenceAnswer);
  const combined = Math.min(1, termCoverage * 0.65 + jaccard * 0.65);

  const earnedPoints = Math.min(
    maxPoints,
    Math.max(0, Math.round(combined * maxPoints * 10) / 10)
  );

  const missingTerms = refTerms.filter((t) => !lowerStudent.includes(t.toLowerCase())).slice(0, 3);
  const feedback =
    earnedPoints >= maxPoints * 0.8
      ? `Strong conceptual alignment (${matchedTerms.length}/${Math.max(1, refTerms.length)} key rubric concepts covered).`
      : missingTerms.length > 0
        ? `Partial rubric match via local evaluation. Strengthen coverage of: ${missingTerms.join(', ')}.`
        : 'Partial conceptual match via local evaluation. Expand reasoning with concrete definitions and examples.';

  return { earnedPoints, feedback };
}

export function buildAdaptivePlanLocally(input: {
  studentName: string;
  examTitle: string;
  percentage: number;
  weakTopics: string[];
  strongTopics: string[];
  topicScores: Record<
    string,
    { earned: number; possible: number; accuracy: number; questionCount: number }
  >;
  goalNotes?: string;
}): { summary: string; recommendations: string[]; targetScore: number } {
  const {
    studentName,
    examTitle,
    percentage,
    weakTopics,
    strongTopics,
    topicScores,
    goalNotes = '',
  } = input;
  const sortedTopics = Object.entries(topicScores).sort((a, b) => a[1].accuracy - b[1].accuracy);
  const priorityTopics =
    weakTopics.length > 0 ? weakTopics : sortedTopics.slice(0, 3).map(([t]) => t);

  const isCustomPlan = Object.keys(topicScores).length === 0 && percentage === 0;
  const targetScore = isCustomPlan
    ? 90
    : Math.min(100, Math.max(70, Math.round(percentage + (percentage < 75 ? 18 : 10))));

  const summary = isCustomPlan
    ? `${studentName} initiated a focused adaptive sprint for "${examTitle}" targeting ${targetScore}%. Prioritize active recall, timed mixed-format practice, and structured concept summaries across ${
        priorityTopics.length > 0 ? priorityTopics.join(', ') : 'core syllabus modules'
      }.${goalNotes ? ` Focus goal: ${goalNotes}` : ''}`
    : priorityTopics.length > 0
      ? `${studentName} scored ${percentage}% on "${examTitle}". Real attempt data shows the largest score recovery opportunity in ${priorityTopics.join(', ')}. ${
          strongTopics.length > 0
            ? `Maintain momentum in strong areas (${strongTopics.join(', ')}) while running targeted practice drills on priority gaps.`
            : 'Focus the next 7 days on foundational review and active-recall practice before re-testing.'
        }`
      : `${studentName} achieved ${percentage}% on "${examTitle}" with balanced mastery across assessed topics. Advance to harder Bloom-level application and synthesis drills to reach ${targetScore}%.`;

  const recommendations: string[] = [];
  const activeTopics = priorityTopics.length > 0 ? priorityTopics.slice(0, 3) : [examTitle];
  for (const topic of activeTopics) {
    const stat = topicScores[topic];
    const accLabel = stat
      ? `${stat.accuracy}% (${stat.questionCount} item${stat.questionCount === 1 ? '' : 's'})`
      : 'priority focus';
    recommendations.push(
      `Review core notes and worked examples for "${topic}" (${accLabel}), then summarize the key principles in your own words.`
    );
    recommendations.push(
      `Complete a targeted Adaptive Practice drill focused on "${topic}" until accuracy exceeds 80%.`
    );
  }
  recommendations.push(
    isCustomPlan
      ? `Take a timed mixed-format mock practice set for "${examTitle}" and log any remaining tricky edge cases.`
      : `Re-examine missed questions from "${examTitle}" and log any recurring misconceptions before your next timed attempt.`
  );
  if (strongTopics.length > 0) {
    recommendations.push(
      `Schedule one brief spaced-repetition check on "${strongTopics[0]}" to retain mastery while closing weaker topics.`
    );
  }

  return {
    summary: summary.slice(0, 1900),
    recommendations: recommendations.slice(0, 6),
    targetScore,
  };
}

export function explainQuestionLocally(input: {
  prompt: string;
  correctAnswer: string;
  studentAnswer: string;
  topic: string;
}): string {
  const { correctAnswer, studentAnswer, topic } = input;
  const isMatch =
    studentAnswer.trim().toLowerCase() === correctAnswer.trim().toLowerCase() &&
    Boolean(correctAnswer.trim());

  if (isMatch) {
    return `Correct! In ${topic}, "${correctAnswer}" holds because it directly satisfies the core rule tested in this item. Mental model: anchor "${topic}" questions by checking the primary invariant first before evaluating edge cases.`;
  }

  return `Key Concept (${topic}): The expected answer is "${correctAnswer}". ${
    studentAnswer
      ? `Your response ("${studentAnswer}") missed the core condition required by the prompt.`
      : 'This question was left unanswered.'
  } Mental model: break "${topic}" prompts into (1) the governing principle, (2) constraints or edge cases, and (3) eliminate options that violate the core definition.`;
}

export function answerStudentQueryLocally(input: {
  question: string;
  subject: string;
  weakTopics: string[];
  materialExcerpt?: string;
  materialTitle?: string;
}): { answer: string; groundedInMaterial: boolean } {
  const { question, subject, weakTopics, materialExcerpt = '', materialTitle = '' } = input;
  const queryTerms = extractKeyTerms(question, 8).map((t) => t.toLowerCase());

  if (materialExcerpt.trim()) {
    const sentences = extractSentences(materialExcerpt);
    const ranked = sentences
      .map((s) => {
        const lower = s.toLowerCase();
        const hits = queryTerms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
        return { s, score: hits + computeTextSimilarity(question, s) * 3 };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    const excerpts = ranked.map((r) => r.s).join(' ');
    const docLabel = materialTitle || `${subject} Study Material`;
    return {
      groundedInMaterial: true,
      answer: `From "${docLabel}": ${excerpts || materialExcerpt.slice(0, 360)}\n\nSelf-Check Prompts:\n1. How would you explain this principle in your own words without looking at "${docLabel}"?\n2. What concrete edge case in ${weakTopics[0] || subject} would break if this rule were ignored?`,
    };
  }

  const focusTopic = weakTopics[0] || subject;
  return {
    groundedInMaterial: false,
    answer: `Study Guide (${subject} · ${focusTopic}):
• Core Principle: Break down "${question}" into its governing invariant, preconditions, and complexity/reliability trade-offs.
• Concrete Method: Trace a small 3-step example and compare normal execution against one failure or boundary case in ${focusTopic}.

Self-Check Prompts:
1. Can you state the core invariant behind this concept in one crisp sentence?
2. Select an uploaded lecture document in the dropdown above if you want citations pulled directly from your course notes.`,
  };
}
