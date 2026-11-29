import { describe, expect, it } from 'vitest';
import { shouldAutoscroll } from '../src/client/app/chatScroll';

describe('chat autoscroll guard (WatchParty UX idea)', () => {
  it('scrolls when already at the bottom', () => {
    expect(shouldAutoscroll(950, 100, 1000)).toBe(true);
  });

  it('keeps the view when the reader scrolled up to read history', () => {
    expect(shouldAutoscroll(600, 100, 1000)).toBe(false);
  });

  it('includes the 50px near-bottom slack', () => {
    expect(shouldAutoscroll(850, 100, 1000)).toBe(true);
    expect(shouldAutoscroll(849, 100, 1000)).toBe(false);
  });
});
