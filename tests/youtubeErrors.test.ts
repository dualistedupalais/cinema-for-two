import { describe, expect, it } from 'vitest';
import { youtubeError } from '../src/client/player/youtubeErrors';

/** §10.3: exact user-facing phrases; no guessing for undocumented codes. */
describe('youtubeError (§10.3)', () => {
  it.each([
    [100, 'Видео удалено или приватное'],
    [101, 'Автор запретил встраивание (возможно, возрастное)'],
    [150, 'Автор запретил встраивание (возможно, возрастное)'],
    [153, 'YouTube не принимает Referer — сообщите разработчику'],
    [5, 'YouTube споткнулся — попробуйте ещё раз'],
  ])('code %s → documented phrase', (code, phrase) => {
    expect(youtubeError(code)).toBe(phrase);
  });

  it.each([-1, 0, 2, 4, 6, 42, 1000, Number.NaN, Number.POSITIVE_INFINITY])(
    'undocumented code %s → null (no invented message)',
    (code) => {
      expect(youtubeError(code)).toBeNull();
    },
  );

  it('101 and 150 share the same embed-blocked phrase', () => {
    expect(youtubeError(101)).toBe(youtubeError(150));
  });

  it('is deterministic: repeated calls return the same value', () => {
    expect(youtubeError(153)).toBe(youtubeError(153));
    expect(youtubeError(999)).toBe(youtubeError(999));
  });
});
