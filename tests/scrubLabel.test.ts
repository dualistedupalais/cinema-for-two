import { describe, expect, it } from 'vitest';
import { scrubLabel } from '../src/client/app/scrubLabel';

describe('scrub label (WatchParty UX idea)', () => {
  it('formats mm:ss', () => {
    expect(scrubLabel(65.8, 100)).toBe('1:05');
  });

  it('clamps to the timeline and handles unknown duration', () => {
    expect(scrubLabel(-3, 100)).toBe('0:00');
    expect(scrubLabel(1_000, 100)).toBe('1:40');
    expect(scrubLabel(25, 0)).toBe('0:00');
    expect(scrubLabel(Number.NaN, 100)).toBe('0:00');
  });
});
