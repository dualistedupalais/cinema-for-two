import { describe, expect, it } from 'vitest';
import { parseYouTubeLink } from '../src/resolve/youtubeMeta';

const ID = 'dQw4w9WgXcQ';
const EMBED_PARAMS = 'enablejsapi=1&playsinline=1&controls=0&disablekb=1&fs=0&rel=0&iv_load_policy=3';
const embed = (id = ID, extra = ''): string =>
  `https://www.youtube.com/embed/${id}?${EMBED_PARAMS}${extra}`;
const thumb = (id = ID): string => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

describe('parseYouTubeLink — supported forms (§10.2)', () => {
  it('youtu.be/ID', () => {
    expect(parseYouTubeLink(`https://youtu.be/${ID}`)).toEqual({
      videoId: ID,
      startSec: null,
      embedUrl: embed(),
      thumbnailUrl: thumb(),
    });
  });

  it('youtube.com/watch?v=ID', () => {
    expect(parseYouTubeLink(`https://youtube.com/watch?v=${ID}`)).toEqual({
      videoId: ID,
      startSec: null,
      embedUrl: embed(),
      thumbnailUrl: thumb(),
    });
  });

  it('www.youtube.com/watch?v=ID', () => {
    expect(parseYouTubeLink(`https://www.youtube.com/watch?v=${ID}`)?.videoId).toBe(ID);
  });

  it('/shorts/ID', () => {
    expect(parseYouTubeLink(`https://youtube.com/shorts/${ID}`)).toEqual({
      videoId: ID,
      startSec: null,
      embedUrl: embed(),
      thumbnailUrl: thumb(),
    });
  });

  it('/live/ID', () => {
    expect(parseYouTubeLink(`https://youtube.com/live/${ID}`)).toEqual({
      videoId: ID,
      startSec: null,
      embedUrl: embed(),
      thumbnailUrl: thumb(),
    });
  });

  it('/embed/ID', () => {
    expect(parseYouTubeLink(`https://youtube.com/embed/${ID}`)).toEqual({
      videoId: ID,
      startSec: null,
      embedUrl: embed(),
      thumbnailUrl: thumb(),
    });
  });

  it('m.youtube.com host variant', () => {
    expect(parseYouTubeLink(`https://m.youtube.com/watch?v=${ID}`)?.videoId).toBe(ID);
    expect(parseYouTubeLink(`https://m.youtube.com/shorts/${ID}`)?.videoId).toBe(ID);
  });

  it('music.youtube.com host variant', () => {
    expect(parseYouTubeLink(`https://music.youtube.com/watch?v=${ID}`)?.videoId).toBe(ID);
  });

  it.each([
    ['watch with t=90', `https://www.youtube.com/watch?v=${ID}&t=90`],
    ['shorts', `https://www.youtube.com/shorts/${ID}`],
  ])('user-reported supported form: %s', (_name, input) => {
    const parsed = parseYouTubeLink(input);
    expect(parsed?.videoId).toBe(ID);
    expect(parsed?.embedUrl).toBe(embed());
  });
});

describe('parseYouTubeLink — ID validation (§10.2: 11 chars [A-Za-z0-9_-])', () => {
  it('accepts valid 11-char ID with letters, digits, _ and -', () => {
    const id = 'aZ0_9-bC8xY';
    const parsed = parseYouTubeLink(`https://youtu.be/${id}`);
    expect(parsed?.videoId).toBe(id);
    expect(parsed?.thumbnailUrl).toBe(thumb(id));
  });

  it.each([
    ['too short', 'https://youtu.be/short'],
    ['too long', `https://youtu.be/${ID}X`],
    ['space', 'https://youtu.be/dQw4w9WgX Q'],
    ['cyrillic', 'https://youtu.be/абвгдежзикл'],
    ['dot', 'https://youtu.be/dQw4w9WgX.Q'],
    ['empty', 'https://youtu.be/'],
  ])('rejects invalid ID: %s', (_name, input) => {
    expect(parseYouTubeLink(input)).toBeNull();
  });
});

describe('parseYouTubeLink — time parsing (t=/start=)', () => {
  it('t=90 → startSec 90', () => {
    expect(parseYouTubeLink(`https://youtu.be/${ID}?t=90`)?.startSec).toBe(90);
  });

  it('t=12m30s → startSec 750 [ASSUMPTION: NmSs form]', () => {
    expect(parseYouTubeLink(`https://youtu.be/${ID}?t=12m30s`)?.startSec).toBe(750);
  });

  it('start=45 → startSec 45', () => {
    expect(parseYouTubeLink(`https://youtube.com/watch?v=${ID}&start=45`)?.startSec).toBe(45);
  });

  it('missing time → startSec null', () => {
    expect(parseYouTubeLink(`https://youtu.be/${ID}`)?.startSec).toBeNull();
  });

  it.each([
    ['t empty', `https://youtu.be/${ID}?t=`],
    ['t garbage', `https://youtu.be/${ID}?t=abc`],
    ['t negative-like', `https://youtu.be/${ID}?t=-5`],
    ['start garbage', `https://youtu.be/${ID}?start=later`],
    ['t malformed NmSs', `https://youtu.be/${ID}?t=12m`],
  ])('invalid time → startSec null: %s', (_name, input) => {
    expect(parseYouTubeLink(input)?.startSec).toBeNull();
  });

  it('t has priority over start', () => {
    const parsed = parseYouTubeLink(`https://youtube.com/watch?v=${ID}&start=10&t=20`);
    expect(parsed?.startSec).toBe(20);
  });
});

describe('parseYouTubeLink — playlist ignored (§10.2)', () => {
  it('list= does not change videoId and is not added to embedUrl', () => {
    const parsed = parseYouTubeLink(
      `https://youtube.com/watch?v=${ID}&list=PLabc123&index=4`,
    );
    expect(parsed?.videoId).toBe(ID);
    expect(parsed?.embedUrl).toBe(embed());
    expect(parsed?.embedUrl).not.toContain('list=');
  });
});

describe('parseYouTubeLink — embedUrl/thumbnail contract (§10.1)', () => {
  it('embedUrl contains exactly documented params in order', () => {
    const parsed = parseYouTubeLink(`https://youtu.be/${ID}`);
    expect(parsed?.embedUrl).toBe(
      `https://www.youtube.com/embed/${ID}?enablejsapi=1&playsinline=1&controls=0&disablekb=1&fs=0&rel=0&iv_load_policy=3`,
    );
  });

  it('thumbnailUrl is i.ytimg.com hqdefault', () => {
    expect(parseYouTubeLink(`https://youtu.be/${ID}`)?.thumbnailUrl).toBe(
      `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`,
    );
  });

  it('adds origin only when valid https origin is passed', () => {
    const origin = 'https://example.com';
    const parsed = parseYouTubeLink(`https://youtu.be/${ID}`, origin);
    expect(parsed?.embedUrl).toBe(embed(ID, `&origin=${encodeURIComponent(origin)}`));
  });

  it('encodes origin value', () => {
    const origin = 'https://example.com';
    expect(parseYouTubeLink(`https://youtu.be/${ID}`, origin)?.embedUrl).toContain(
      'origin=https%3A%2F%2Fexample.com',
    );
  });

  it.each([
    ['no origin arg', undefined],
    ['empty', ''],
    ['http origin', 'http://example.com'],
    ['origin with path', 'https://example.com/path'],
    ['origin with query', 'https://example.com?q=1'],
    ['origin with fragment', 'https://example.com#x'],
    ['origin with space', 'https://example .com'],
    ['javascript', 'javascript:alert(1)'],
  ])('does not add invalid origin: %s', (_name, origin) => {
    const parsed = parseYouTubeLink(`https://youtu.be/${ID}`, origin);
    expect(parsed?.embedUrl).toBe(embed());
    expect(parsed?.embedUrl).not.toContain('origin=');
  });
});

describe('parseYouTubeLink — rejection / safety', () => {
  it.each([
    ['other host', `https://vimeo.com/${ID}`],
    ['host spoof', `https://youtube.com.evil.test/watch?v=${ID}`],
    ['javascript scheme', 'javascript:alert(1)'],
    ['data scheme', `data:text/html,${ID}`],
    ['empty string', ''],
    ['whitespace only', '   \n\t  '],
    ['garbage', 'not a url at all'],
    ['watch without v', 'https://youtube.com/watch?list=PLabc'],
    ['unknown path', `https://youtube.com/channel/${ID}`],
  ])('rejects %s', (_name, input) => {
    expect(parseYouTubeLink(input)).toBeNull();
  });

  it.each([
    ['http watch', `http://www.youtube.com/watch?v=${ID}`],
    ['http youtu.be', `http://youtu.be/${ID}`],
  ])('user-reported http form currently rejected: %s', (_name, input) => {
    expect(parseYouTubeLink(input)).toEqual({
      videoId: ID,
      startSec: null,
      embedUrl: embed(),
      thumbnailUrl: thumb(),
    });
  });

  it('never throws on hostile or malformed input', () => {
    const hostile = [
      '\u0000',
      '\ud800',
      '%',
      `https://youtu.be/${ID}%`,
      'https://',
      'https://youtube.com/watch?v=',
      'https://youtube.com/watch?v=' + 'A'.repeat(5000),
      '😺'.repeat(200),
    ];
    for (const input of hostile) {
      expect(() => parseYouTubeLink(input)).not.toThrow();
      expect(() => parseYouTubeLink(input, 'https://example.com')).not.toThrow();
    }
  });

  it('does not mutate input and returns fresh objects', () => {
    const input = `https://youtu.be/${ID}?t=90`;
    const first = parseYouTubeLink(input);
    const second = parseYouTubeLink(input);
    expect(first).toEqual(second);
    expect(second).not.toBe(first);
    if (first) {
      (first as { videoId: string }).videoId = 'mutated';
    }
    expect(parseYouTubeLink(input)?.videoId).toBe(ID);
  });
});
