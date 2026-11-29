import { describe, expect, it } from 'vitest';
import {
  AUTO_NEXT_GRACE_MS,
  expectVideo,
  isAutoNext,
  NO_EXPECTED_VIDEO,
  type VkExpectedVideo,
} from '../src/client/player/vkAutoNext';

const LOAD_AT = 1_000;
const EXPECTED_ID = 'vid-expected';
const FOREIGN_ID = 'vid-foreign';

function expected(partial: Partial<VkExpectedVideo> = {}): VkExpectedVideo {
  return {
    videoId: 'videoId' in partial ? partial.videoId ?? null : EXPECTED_ID,
    loadAt: 'loadAt' in partial ? partial.loadAt ?? null : LOAD_AT,
  };
}

describe('AUTO_NEXT_GRACE_MS / NO_EXPECTED_VIDEO (§9.2(6))', () => {
  it('sets the grace period to 500 ms', () => {
    expect(AUTO_NEXT_GRACE_MS).toBe(500);
  });

  it('NO_EXPECTED_VIDEO has no id and no load', () => {
    expect(NO_EXPECTED_VIDEO).toEqual({ videoId: null, loadAt: null });
    expect(Object.isFrozen(NO_EXPECTED_VIDEO)).toBe(true);
  });

  it('NO_EXPECTED_VIDEO cannot be changed', () => {
    expect(() => {
      (NO_EXPECTED_VIDEO as { videoId: string | null }).videoId = FOREIGN_ID;
    }).toThrow();
    expect(NO_EXPECTED_VIDEO.videoId).toBeNull();

    expect(() => {
      (NO_EXPECTED_VIDEO as { loadAt: number | null }).loadAt = LOAD_AT;
    }).toThrow();
    expect(NO_EXPECTED_VIDEO.loadAt).toBeNull();
  });
});

describe('expectVideo (§9.2(6))', () => {
  it('records the expected id and the local load time', () => {
    expect(expectVideo(EXPECTED_ID, LOAD_AT)).toEqual({ videoId: EXPECTED_ID, loadAt: LOAD_AT });
    expect(expectVideo('', 0)).toEqual({ videoId: '', loadAt: 0 });
  });

  it('returns independent values and does not reuse NO_EXPECTED_VIDEO', () => {
    const first = expectVideo(EXPECTED_ID, LOAD_AT);
    first.videoId = 'mutated';
    first.loadAt = 999;
    expect(expectVideo(FOREIGN_ID, LOAD_AT + 1)).toEqual({ videoId: FOREIGN_ID, loadAt: LOAD_AT + 1 });
    expect(NO_EXPECTED_VIDEO).toEqual({ videoId: null, loadAt: null });
  });
});

describe('isAutoNext (§9.2(6))', () => {
  it('is false for the same videoId at any time', () => {
    for (const now of [LOAD_AT - 1, LOAD_AT, LOAD_AT + 499, LOAD_AT + AUTO_NEXT_GRACE_MS, LOAD_AT + 60_000]) {
      expect(isAutoNext(expected(), EXPECTED_ID, now)).toBe(false);
    }
  });

  it('is false for an empty incoming videoId', () => {
    for (const incoming of [null, '']) {
      expect(isAutoNext(expected(), incoming, LOAD_AT + AUTO_NEXT_GRACE_MS)).toBe(false);
      expect(isAutoNext(expected({ loadAt: null }), incoming, LOAD_AT)).toBe(false);
    }
  });

  it('is false when the expected videoId is unknown', () => {
    expect(isAutoNext(NO_EXPECTED_VIDEO, FOREIGN_ID, LOAD_AT + 60_000)).toBe(false);
    expect(isAutoNext(expected({ videoId: null, loadAt: null }), FOREIGN_ID, LOAD_AT + 60_000)).toBe(false);
    expect(isAutoNext(expected({ videoId: null }), FOREIGN_ID, LOAD_AT + 60_000)).toBe(false);
  });

  it('suppresses a foreign id during the first 500 ms after cmd.load', () => {
    expect(isAutoNext(expected(), FOREIGN_ID, LOAD_AT - 1)).toBe(false);
    expect(isAutoNext(expected(), FOREIGN_ID, LOAD_AT)).toBe(false);
    expect(isAutoNext(expected(), FOREIGN_ID, LOAD_AT + 1)).toBe(false);
    expect(isAutoNext(expected(), FOREIGN_ID, LOAD_AT + AUTO_NEXT_GRACE_MS - 1)).toBe(false);
  });

  it('detects a foreign id exactly at 500 ms and later', () => {
    expect(isAutoNext(expected(), FOREIGN_ID, LOAD_AT + AUTO_NEXT_GRACE_MS)).toBe(true);
    expect(isAutoNext(expected(), FOREIGN_ID, LOAD_AT + AUTO_NEXT_GRACE_MS + 1)).toBe(true);
    expect(isAutoNext(expected(), FOREIGN_ID, LOAD_AT + 60_000)).toBe(true);
  });

  it('detects a foreign id immediately when no load was issued', () => {
    for (const now of [-1, 0, LOAD_AT, LOAD_AT + AUTO_NEXT_GRACE_MS - 1, 9_000_000]) {
      expect(isAutoNext(expected({ loadAt: null }), FOREIGN_ID, now)).toBe(true);
    }
  });

  it('does not mutate the expectation, even when frozen', () => {
    const frozen = Object.freeze(expected());
    const before = { videoId: frozen.videoId, loadAt: frozen.loadAt };

    expect(isAutoNext(frozen, FOREIGN_ID, LOAD_AT + AUTO_NEXT_GRACE_MS)).toBe(true);
    expect(isAutoNext(frozen, EXPECTED_ID, LOAD_AT + AUTO_NEXT_GRACE_MS)).toBe(false);
    expect(frozen).toEqual(before);
  });

  it('is deterministic for repeated calls', () => {
    const exp = expected();
    expect(isAutoNext(exp, FOREIGN_ID, LOAD_AT + AUTO_NEXT_GRACE_MS)).toBe(
      isAutoNext(exp, FOREIGN_ID, LOAD_AT + AUTO_NEXT_GRACE_MS),
    );
  });
});
