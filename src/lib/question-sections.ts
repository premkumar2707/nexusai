import type { QuestionType } from '../types/examnexus.ts';

export type QuestionSectionKey = 'section_mcq' | 'section_objective' | 'section_short' | 'section_long';

export interface CanonicalSectionMeta {
  key: QuestionSectionKey;
  title: string;
  shortLabel: string;
  order: number;
}

const SECTION_META: Record<QuestionSectionKey, CanonicalSectionMeta> = {
  section_mcq: {
    key: 'section_mcq',
    title: 'Section A: Multiple Choice (MCQ)',
    shortLabel: 'Section A · MCQ',
    order: 0,
  },
  section_objective: {
    key: 'section_objective',
    title: 'Section B: Multi-Select & True/False',
    shortLabel: 'Section B · Multi / T-F',
    order: 1,
  },
  section_short: {
    key: 'section_short',
    title: 'Section C: Short Answer & Fill-in-Blank',
    shortLabel: 'Section C · Short Answer',
    order: 2,
  },
  section_long: {
    key: 'section_long',
    title: 'Section D: Brief & Long Descriptive',
    shortLabel: 'Section D · Brief / Long',
    order: 3,
  },
};

export function getSectionKeyForType(type: QuestionType): QuestionSectionKey {
  switch (type) {
    case 'mcq':
      return 'section_mcq';
    case 'multi_select':
    case 'true_false':
      return 'section_objective';
    case 'fill_blank':
    case 'short_answer':
      return 'section_short';
    case 'descriptive':
    default:
      return 'section_long';
  }
}

export function getCanonicalSectionTitle(type: QuestionType): string {
  return SECTION_META[getSectionKeyForType(type)].title;
}

export function getCanonicalSectionShortLabel(type: QuestionType): string {
  return SECTION_META[getSectionKeyForType(type)].shortLabel;
}

export function getSectionBucketRank(type: QuestionType): number {
  switch (type) {
    case 'mcq':
      return 0;
    case 'multi_select':
      return 1;
    case 'true_false':
      return 2;
    case 'fill_blank':
      return 3;
    case 'short_answer':
      return 4;
    case 'descriptive':
    default:
      return 5;
  }
}

export interface GroupedQuestionSection<T> {
  key: QuestionSectionKey;
  title: string;
  shortLabel: string;
  indices: number[];
  items: T[];
}

/**
 * Organizes questions strictly into separate format sections (MCQ -> Multi/T-F -> Short/Blank -> Brief/Long)
 * so formats are NEVER mixed or interleaved. Even if `shuffleWithinSections` is enabled, shuffling
 * occurs strictly inside each format section so MCQ, Short, and Descriptive sections remain intact.
 */
export function groupQuestionsBySection<
  T extends { type: QuestionType; section?: string; orderIndex?: number },
>(
  items: T[],
  shuffleWithinSections = false
): {
  ordered: T[];
  sections: GroupedQuestionSection<T>[];
} {
  const buckets = new Map<QuestionSectionKey, T[]>();

  items.forEach((item) => {
    const key = getSectionKeyForType(item.type);
    const arr = buckets.get(key) || [];
    arr.push({
      ...item,
      section: SECTION_META[key].title,
    });
    buckets.set(key, arr);
  });

  const orderedKeys = (Object.keys(SECTION_META) as QuestionSectionKey[]).sort(
    (a, b) => SECTION_META[a].order - SECTION_META[b].order
  );

  const ordered: T[] = [];
  const sections: GroupedQuestionSection<T>[] = [];

  for (const key of orderedKeys) {
    const groupItems = buckets.get(key);
    if (!groupItems || groupItems.length === 0) continue;

    // Sort by type sub-rank first, then preserve orderIndex if provided, or shuffle within section
    const arranged = [...groupItems].sort((a, b) => {
      const rankDiff = getSectionBucketRank(a.type) - getSectionBucketRank(b.type);
      if (rankDiff !== 0) return rankDiff;
      return (a.orderIndex ?? 0) - (b.orderIndex ?? 0);
    });

    if (shuffleWithinSections && arranged.length > 1) {
      for (let i = arranged.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [arranged[i], arranged[j]] = [arranged[j], arranged[i]];
      }
    }

    const indices: number[] = [];
    for (const q of arranged) {
      indices.push(ordered.length);
      ordered.push(q);
    }

    sections.push({
      key,
      title: SECTION_META[key].title,
      shortLabel: SECTION_META[key].shortLabel,
      indices,
      items: arranged,
    });
  }

  return { ordered, sections };
}
