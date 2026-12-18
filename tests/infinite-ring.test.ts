import { describe, expect, it } from 'vitest';
import {
  getDominantPictureIndex,
  getInterpolatedHeightMeters,
  getRingImageUrl,
  RING_CHAPTERS,
  RING_COUNT,
  RING_PICTURES,
  ringDistance,
  signedRingOffset,
  wrapRingIndex,
} from '../src/lib/infinite-ring-data.ts';

describe('Endless 33-Photograph Infinite Zoom Ring Dataset & Math', () => {
  it('defines all 33 golden-hour pictures, 8 scroll world chapters, and exact water regions', () => {
    expect(RING_COUNT).toBe(33);
    expect(RING_PICTURES.length).toBe(33);
    expect(RING_CHAPTERS.length).toBe(8);

    // Exact chapter mapping across the 8 scroll worlds
    expect(RING_PICTURES[0].chapterIndex).toBe(0);  // #1 Open Water -> 01 Sky Ascent ("Fall Into the Sky")
    expect(RING_PICTURES[4].chapterIndex).toBe(0);  // #5 The Crown -> 01 Sky Ascent
    expect(RING_PICTURES[5].chapterIndex).toBe(1);  // #6 Infinity Pool -> 02 Cloud Terrace ("Rise Above the Noise")
    expect(RING_PICTURES[9].chapterIndex).toBe(2);  // #10 Dining Room -> 03 Glass Atrium ("Think Beyond the Page")
    expect(RING_PICTURES[13].chapterIndex).toBe(3); // #14 The Library -> 04 Study Sanctum ("Turn Notes Into Mastery")
    expect(RING_PICTURES[17].chapterIndex).toBe(4); // #18 The Valley -> 05 Sunlit Valley ("See Further Every Scroll")
    expect(RING_PICTURES[21].chapterIndex).toBe(5); // #22 Front Door -> 06 Courtyard Light ("Question With Precision")
    expect(RING_PICTURES[25].chapterIndex).toBe(6); // #26 The Loggia -> 07 Garden Passage ("Build Ideas That Last")
    expect(RING_PICTURES[32].chapterIndex).toBe(7); // #33 Sea Window -> 08 Coastal Dawn ("Arrive Ready to Lead")

    // Exact 4 water regions
    const waterPics = RING_PICTURES.filter((p) => p.water);
    expect(waterPics.map((p) => p.title)).toEqual([
      'Knowledge Horizon',
      'Concept Atlas',
      'Focus Stream',
      'PDF Study Pool',
    ]);
    expect(RING_PICTURES[5].water).toEqual({ top: 0.735, halfWidth: 0.24, widening: 1.05 });
  });

  it('builds valid multi-resolution WebP proxy URLs for 512, 1024, 2048, and 4096 px', () => {
    expect(getRingImageUrl(0, 512)).toContain('output=webp');
    expect(getRingImageUrl(0, 512)).toContain('&w=512&q=72');
    expect(getRingImageUrl(0, 1024)).toContain('&w=1024&q=80');
    expect(getRingImageUrl(0, 2048)).toContain('&w=2048&q=78');
    expect(getRingImageUrl(0, 4096)).toContain('&w=4096&q=74');
  });

  it('wraps indices seamlessly across ring boundaries and eases altitude smoothly', () => {
    expect(wrapRingIndex(-1)).toBe(32);
    expect(wrapRingIndex(33)).toBe(0);
    expect(ringDistance(0, 32)).toBe(1);
    expect(signedRingOffset(32, 0)).toBe(1);
    expect(signedRingOffset(0, 32)).toBe(-1);

    // At T = 4.0 (#5 The Crown = 234m) and T = 5.0 (#6 Infinity Pool = 212m)
    expect(getInterpolatedHeightMeters(4.0)).toBeCloseTo(234, 4);
    expect(getInterpolatedHeightMeters(5.0)).toBeCloseTo(212, 4);
    expect(getInterpolatedHeightMeters(4.5)).toBeCloseTo(223, 4);
    expect(getDominantPictureIndex(4.1)).toBe(4);
    expect(getDominantPictureIndex(4.6)).toBe(5);
  });
});
