/**
 * Endless 33-Photograph Infinite Zoom Ring Dataset
 *
 * Picture k contains picture k+1 at exactly half scale in its exact center,
 * and picture 33 wraps seamlessly back into picture 1.
 */

export type RingImageSize = 512 | 1024 | 2048 | 4096;

export const RING_QUALITY_BY_SIZE: Record<RingImageSize, number> = {
  512: 72,
  1024: 80,
  2048: 78,
  4096: 74,
};

export interface WaterRegionSpec {
  /** Top edge as fraction of picture height (0 = top, 1 = bottom) */
  top: number;
  /** Half-width at top edge as fraction of picture width */
  halfWidth: number;
  /** Additional half-width widening toward bottom edge */
  widening: number;
}

export interface RingPicture {
  index: number; // 0..32
  number: number; // 1..33
  title: string;
  cardLine: string;
  heightMeters: number;
  chapterIndex: number; // 0..7
  masterUrl: string;
  water?: WaterRegionSpec;
}

export interface RingChapter {
  index: number;
  label: string;
  line1: string;
  line2: string;
  startPicture: number; // 1-indexed inclusive
  endPicture: number; // 1-indexed inclusive
  /** Subtle normalized RGB atmospheric lift for the WebGL sky shader */
  atmosphereTint: readonly [number, number, number];
}

export const RING_CHAPTERS: readonly RingChapter[] = [
  {
    index: 0,
    label: '01 · Study Nexus',
    line1: 'Learn Without',
    line2: 'Limits',
    startPicture: 1,
    endPicture: 5,
    atmosphereTint: [1.02, 1.03, 1.08],
  },
  {
    index: 1,
    label: '02 · Smart Notes',
    line1: 'Turn PDFs Into',
    line2: 'Real Mastery',
    startPicture: 6,
    endPicture: 9,
    atmosphereTint: [1.05, 1.04, 1.01],
  },
  {
    index: 2,
    label: '03 · Sectioned Drills',
    line1: 'MCQ, Short &',
    line2: 'Long Practice',
    startPicture: 10,
    endPicture: 13,
    atmosphereTint: [1.06, 1.02, 0.98],
  },
  {
    index: 3,
    label: '04 · Page Citations',
    line1: 'Every Answer',
    line2: 'Page-Cited',
    startPicture: 14,
    endPicture: 17,
    atmosphereTint: [1.03, 1.05, 1.04],
  },
  {
    index: 4,
    label: '05 · Fast Synthesis',
    line1: 'Instant Questions',
    line2: 'From Notes',
    startPicture: 18,
    endPicture: 21,
    atmosphereTint: [1.07, 1.05, 0.96],
  },
  {
    index: 5,
    label: '06 · Focused Exams',
    line1: 'Timed Integrity',
    line2: 'Assessments',
    startPicture: 22,
    endPicture: 25,
    atmosphereTint: [1.02, 1.06, 1.03],
  },
  {
    index: 6,
    label: '07 · Adaptive Growth',
    line1: 'Close Gaps',
    line2: 'Before Finals',
    startPicture: 26,
    endPicture: 29,
    atmosphereTint: [1.04, 1.06, 1.0],
  },
  {
    index: 7,
    label: '08 · Academic Excellence',
    line1: 'Walk In Ready',
    line2: 'to Excel',
    startPicture: 30,
    endPicture: 33,
    atmosphereTint: [1.0, 1.05, 1.1],
  },
] as const;

interface RawPictureSeed {
  title: string;
  cardLine: string;
  heightMeters: number;
  encodedSource: string;
  water?: WaterRegionSpec;
}

const RAW_PICTURES: readonly RawPictureSeed[] = [
  {
    title: 'Knowledge Horizon',
    cardLine: 'Open curriculum foundation',
    heightMeters: 3,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103446_39e5a1bc-2fa3-48d5-aca2-a97e1a815f3c.c4e94cc146d2bd7587499732b90e3a48c6e6bf4eda81f4b94c1fbc11d1091133.png',
    water: { top: 0.59, halfWidth: 1.0, widening: 0.0 },
  },
  {
    title: 'Concept Atlas',
    cardLine: 'Visual syllabus roadmap',
    heightMeters: 14,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103440_b28d0ac0-0910-4f65-b668-d4bead225635.ae3366e27f4bd0f5691e803b2db940b2de607c9ef66debcc00a132d3439c68eb.png',
    water: { top: 0.675, halfWidth: 1.0, widening: 0.0 },
  },
  {
    title: 'Focus Stream',
    cardLine: 'Deep reading comprehension',
    heightMeters: 46,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103431_99a9afa1-01cb-4840-aad7-826a42cbdca4.8d2575e36404ef67ab4c740df8fab43a4ab592e17fa60c5f0c61754a92151584.png',
    water: { top: 0.835, halfWidth: 1.0, widening: 0.0 },
  },
  {
    title: 'Campus Spire',
    cardLine: 'Student, Faculty & Admin hub',
    heightMeters: 150,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103423_26f27d31-ec6d-43d8-9693-74718fc3dc21.c0e8028a5e1a7932c7d5716afd6e325b214bf37e613ee9d7f902fdcbb1804e27.png',
  },
  {
    title: 'Scholar Observatory',
    cardLine: 'Structured learning analytics',
    heightMeters: 234,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103415_609887b7-dde0-4583-a14b-ba58b7be63c7.449711641320bf42bdb79b0f42f47568b22911a3dcf154028de8af86e34eb3ae.png',
  },
  {
    title: 'PDF Study Pool',
    cardLine: 'Drop lecture slides & notes',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103409_1673393f-ca7b-43a8-9cc5-d94b67b36524.f72ce73207e157336b216f5620f437129ee5502d0bc4f8f82c28ac20f49ba471.png',
    water: { top: 0.735, halfWidth: 0.24, widening: 1.05 },
  },
  {
    title: 'Notes Synthesizer',
    cardLine: 'Instant multi-format Q&A',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_102504_9eb4d1f7-b5ce-4c86-b953-9b9d9f4c1b26.0bdd8a1a3b8a34791211c38c9187ba9813ba6709dd31009cb92053db315871e8.png',
  },
  {
    title: 'Page Index Studio',
    cardLine: 'Every prompt tied to pages',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103401_c60a4fd1-b56c-4e70-b4ec-8f8d10eb5e78.6ba8af55c6b59d1142294bddb1b26efc7ab3b08b08db4339f8a65038553bf88e.png',
  },
  {
    title: 'Section A · MCQ',
    cardLine: 'Focused objective precision',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103353_3d928954-7c51-4e5b-b69c-53a088732844.9291bd559803c3f14e9454d749180306ef620f1a8ecdb260d2c3c201a1647d3f.png',
  },
  {
    title: 'Section B · Multi',
    cardLine: 'Multi-select & True/False',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103346_2f9425fe-8f9f-4fcc-92c8-ff52e32a0fc5.b2d601c7813d50e33abe2983722ed2d3db7855a5495cd29c62c7b30975826580.png',
  },
  {
    title: 'Section C · Short',
    cardLine: 'Fill-blank & short recall',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103341_d3c9bbae-afb7-4858-9d45-0d2966f5a494.77e889da7fa02ef020ce490799f7c168d77b41a7539742dfbf83355dbeee3329.png',
  },
  {
    title: 'Section D · Essay',
    cardLine: 'Brief & long structured work',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103334_00750ec4-99ed-4b5e-a538-550060a67502.041b258acf4a373dfbe53c5ac44a654dcd80383d29c7939abf345519b40901ad.png',
  },
  {
    title: 'Rubric Gate',
    cardLine: 'Clear partial-credit criteria',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103328_5a5f7ff9-f244-4e6d-9875-728ec5388c05.0cb20612a8c336cb197200088b1c3589f7fb6b522fa6355201a35a5516983d1f.png',
  },
  {
    title: 'Course Library',
    cardLine: 'Page-indexed lecture archive',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103321_c14b5a5c-82b6-48a0-89d6-7f84708e7e04.aa8d0acc27b9dae373c13c542bed30a5aaaa5b69332244d10208d0fc60c47c49.png',
  },
  {
    title: 'Answer Key Vault',
    cardLine: 'Solutions with exact pages',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103315_e3640c3e-4a2e-4e6f-8254-16efdc1ff463.8716d8af271b7f31ae7de1345b2a7df5c90defc08410746e44b3bab85ce1bab1.png',
  },
  {
    title: 'AI Learning Tutor',
    cardLine: 'Concept Q&A with history',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103307_a41621af-980c-4180-9232-e2fd9e3119e0.ed3c1bda28948abd99586c0602520bb8ad8cb91ae00aa2bba1f0ee631ba086dd.png',
  },
  {
    title: 'Revision Overlook',
    cardLine: 'Track mastery by subject',
    heightMeters: 212,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103302_3256e3b1-c800-4a6c-95ad-eacaedc5b44b.6156a6d7066f14ce859f11559ab80dda1ee8d3b7ddbda19f96d7a60076e9e765.png',
  },
  {
    title: 'Practice Panorama',
    cardLine: 'Interactive adaptive drills',
    heightMeters: 204,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103255_4a21f703-5572-4505-aaba-5ab6333c00d9.27ef53e9b4199e349b17d9325b049ee646599e1fd6fa536185a6e09107a7c32a.png',
  },
  {
    title: 'Bloom Hierarchy',
    cardLine: 'Remember to evaluate levels',
    heightMeters: 168,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103249_5386266d-8f7e-4c97-94fc-b062cefcfa59.8faffc69f496e4debdd710671edc619532e9d0ffcf0af30af5cb6d4527b1ad4f.png',
  },
  {
    title: 'Faculty Authoring',
    cardLine: 'Draft exams from lecture PDFs',
    heightMeters: 96,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103243_ad090375-a654-4851-83b4-b26b90eb27a9.c20bc1fa80f64f1ad336ecccdf5310128a82e4bb437c0e94f17d511bcc4e274f.png',
  },
  {
    title: 'Approval Gateway',
    cardLine: 'Admin review before release',
    heightMeters: 44,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103236_99475e3a-d4ab-47ca-9945-f4b21aafe62e.065f0039bffc1ab74730bf462418842af5a34e2fbae61f527a125293107a4569.png',
  },
  {
    title: 'Exam Hall Portal',
    cardLine: 'Distraction-free test room',
    heightMeters: 42,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103223_6002d5b4-d51c-450c-87c1-44d5090bc5d4.9bc66429a612d621eb0c41221100b8027d8db0231bfbf6056d632f6ca8e9207c.png',
  },
  {
    title: 'SRN QR Identity',
    cardLine: 'Verified student & faculty pass',
    heightMeters: 42,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103216_3b404b5b-581b-417d-a05a-26545aa2f8bb.563cae22dc1bdb146848414e5136f84b815a9878b2091c7c6bc916b8740cb5e0.png',
  },
  {
    title: 'Proctor Console',
    cardLine: 'Real-time integrity heartbeats',
    heightMeters: 42,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103209_4170fd84-8e5c-47c9-b789-1f2d154d103a.f2e0f08b4230f4dbc7b8fc250295c9d88495baaddfd53a725369554cf5bc02b4.png',
  },
  {
    title: 'Section Directory',
    cardLine: 'Organized cohorts & faculty',
    heightMeters: 42,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103203_50a076f1-d8f7-40e4-ab36-0eb82f5fdbc9.116cbbde90a17ede5704100456896343237b0cda7696310feb04d9e04f9975c5.png',
  },
  {
    title: 'Study Planner',
    cardLine: 'Interactive weekly checklists',
    heightMeters: 42,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103155_bc51a92b-9f5f-4af0-9fc6-84abfc30e1ca.24a7e1cea248c88bd56419b7619ce1db324349720799128b47a9a1898e0b1fa9.png',
  },
  {
    title: 'Knowledge Gaps',
    cardLine: 'Spot weak topics immediately',
    heightMeters: 42,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103149_9c415bc5-709e-42e1-9ad3-5266a1a14cc6.cec9755c9e7b73f9212092dbbc0716c591380b7ea6d1a1d7aed4cff9d0ad6225.png',
  },
  {
    title: 'Scorecard Review',
    cardLine: 'Instant rubric feedback',
    heightMeters: 42,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103140_fce451c0-31d1-43c6-899f-b186b84224e3.b6b486a4dd3f5e09b0985d77506799e516b8871ada3a991c752678b0677158b7.png',
  },
  {
    title: 'Mastery Steps',
    cardLine: 'From recall to evaluation',
    heightMeters: 30,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103134_58cdac9d-4ee1-404d-9d77-da1eec44a0b5.cfa4454e6b5afeddc7d0ca0f7b2fd783ac703d8846c7531c5803181ab0788e46.png',
  },
  {
    title: 'Peer Benchmark',
    cardLine: 'Track progress over time',
    heightMeters: 4,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103127_bb602cee-b9e9-4d89-9923-d93125f25a0b.75fd6e7123b61ba4f43dd4548837cf87a5461c4262b8e910d0c0fc5a32b55060.png',
  },
  {
    title: 'Clarity Deck',
    cardLine: 'Printable PDF & CSV reports',
    heightMeters: 3,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103116_5b7a60c4-e3a1-4f13-82fc-37c5a6da17fd.afd28714cdcf654ce94fcc08e1f121975f0492bdcc64ee5e22f49a1d8c8ed594.png',
  },
  {
    title: 'Summit Readiness',
    cardLine: 'Prepared for every exam',
    heightMeters: 3,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103107_57e9046f-b610-4bb7-9c04-b3913e47664c.b7fd69581b6795aa6e08d328111a4aa018e06a529704855abd447603fa5b6a41.png',
  },
  {
    title: 'Next Horizon',
    cardLine: 'Continue to Campus Portal',
    heightMeters: 3,
    encodedSource:
      'https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261127_103100_88dafdaa-1c9d-4ecd-a103-c126598e53c1.64513799efced4d90c8377d5a497ba892f84b488a6851ee64127e6a07b6501ae.png',
  },
] as const;

export function chapterIndexForPictureNumber(picNumber: number): number {
  for (const ch of RING_CHAPTERS) {
    if (picNumber >= ch.startPicture && picNumber <= ch.endPicture) {
      return ch.index;
    }
  }
  return 0;
}

export const RING_PICTURES: readonly RingPicture[] = RAW_PICTURES.map((raw, index) => ({
  index,
  number: index + 1,
  title: raw.title,
  cardLine: raw.cardLine,
  heightMeters: raw.heightMeters,
  chapterIndex: chapterIndexForPictureNumber(index + 1),
  masterUrl: raw.encodedSource,
  water: raw.water,
}));

export const RING_COUNT = RING_PICTURES.length; // 33

export function wrapRingIndex(i: number): number {
  return ((i % RING_COUNT) + RING_COUNT) % RING_COUNT;
}

export function ringDistance(a: number, b: number): number {
  const diff = Math.abs(wrapRingIndex(a) - wrapRingIndex(b));
  return Math.min(diff, RING_COUNT - diff);
}

/**
 * Signed shortest distance from `from` to `to` along the 33-picture ring (-16..+16).
 */
export function signedRingOffset(from: number, to: number): number {
  let d = wrapRingIndex(to) - wrapRingIndex(from);
  if (d > RING_COUNT / 2) d -= RING_COUNT;
  if (d < -RING_COUNT / 2) d += RING_COUNT;
  return d;
}

export function getRingImageUrl(index: number, size: RingImageSize): string {
  const pic = RING_PICTURES[wrapRingIndex(index)];
  const q = RING_QUALITY_BY_SIZE[size];
  return `https://images.higgs.ai/?default=1&output=webp&url=${pic.masterUrl}&w=${size}&q=${q}`;
}

/**
 * Smooth cubic-ease interpolated altitude (metres above sea level) at continuous position T.
 */
export function getInterpolatedHeightMeters(t: number): number {
  const k = Math.floor(t);
  const f = t - k;
  const smooth = f * f * (3 - 2 * f);
  const h0 = RING_PICTURES[wrapRingIndex(k)].heightMeters;
  const h1 = RING_PICTURES[wrapRingIndex(k + 1)].heightMeters;
  return h0 + (h1 - h0) * smooth;
}

/**
 * Returns the picture index that currently fills most of the screen at T.
 * For f >= 0.5, picture k+1 dominates the center half and is taking over.
 */
export function getDominantPictureIndex(t: number): number {
  return wrapRingIndex(Math.round(t));
}
