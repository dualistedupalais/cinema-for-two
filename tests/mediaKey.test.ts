import { describe, expect, it } from 'vitest';
import { mediaKey } from '../src/shared/mediaKey';
import type { Media, MediaSource } from '../src/shared/protocol';

function media(source: MediaSource, id = 'm1', kind?: Media['kind']): Media {
  return { id, kind: kind ?? source.kind, title: 't', duration: 1, source };
}

const urlKey = (url: string): string => mediaKey(media({ kind: 'url', url }));

describe('mediaKey kinds (§13)', () => {
  it('vk → vk:<oid>_<videoId>, uses only MediaSource fields', () => {
    const m = media({ kind: 'vk', oid: '-12345', videoId: '67890', hash: 'abc', embedUrl: 'https://x/e' });
    expect(mediaKey(m)).toBe('vk:-12345_67890');
    expect(mediaKey({ ...m, id: 'other', kind: 'vk', title: 'z' })).toBe('vk:-12345_67890');
  });

  it('vk positive oid, id order oid_videoId', () => {
    expect(mediaKey(media({ kind: 'vk', oid: '42', videoId: '7', embedUrl: '' }))).toBe('vk:42_7');
  });

  it('youtube → yt:<videoId>', () => {
    const m = media({ kind: 'youtube', videoId: 'dQw4w9WgXcQ', embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ' });
    expect(mediaKey(m)).toBe('yt:dQw4w9WgXcQ');
  });

  it('youtube id case preserved, embedUrl ignored', () => {
    expect(mediaKey(media({ kind: 'youtube', videoId: 'AbC', embedUrl: 'x' }))).toBe('yt:AbC');
  });

  it('local → local:<fingerprint> (§11.5), url ignored', () => {
    const m = media({ kind: 'local', url: 'blob:http://x/1', fingerprint: 'size:name:dur:sha' });
    expect(mediaKey(m)).toBe('local:size:name:dur:sha');
    expect(mediaKey(media({ kind: 'local', url: 'blob:other', fingerprint: 'size:name:dur:sha' })))
      .toBe('local:size:name:dur:sha');
  });

  it('url → url:<hash>, deterministic across calls', () => {
    const m = media({ kind: 'url', url: 'https://example.com/video.mp4' });
    expect(mediaKey(m)).toBe(mediaKey(m));
    expect(mediaKey(m).startsWith('url:')).toBe(true);
    expect(mediaKey(m)).toMatch(/^url:[0-9a-f]{8}$/);
  });
});

describe('url normalization', () => {
  it('trim surrounding whitespace', () => {
    expect(urlKey('  https://example.com/a  ')).toBe(urlKey('https://example.com/a'));
    expect(urlKey('\thttps://example.com/a\n')).toBe(urlKey('https://example.com/a'));
  });

  it('empty URL → deterministic FNV-1a offset basis', () => {
    expect(urlKey('')).toBe('url:811c9dc5');
    expect(urlKey('   ')).toBe('url:811c9dc5');
    expect(urlKey('#frag')).toBe('url:811c9dc5');
  });

  it('lowercase host, not path', () => {
    expect(urlKey('https://EXAMPLE.com/A')).toBe(urlKey('https://example.com/A'));
    expect(urlKey('HTTPS://Example.COM/a')).not.toBe(urlKey('https://example.com/a')); // scheme untouched, host lowered
    expect(urlKey('https://EXAMPLE.com/a')).not.toBe(urlKey('https://example.com/A'));
    expect(urlKey('https://example.com/a')).toBe(urlKey('https://example.com/a'));
  });

  it('userinfo excluded from host lowercasing; port preserved', () => {
    expect(urlKey('https://User@EXAMPLE.com/a')).toBe(urlKey('https://User@example.com/a'));
    expect(urlKey('https://example.com:8443/a')).not.toBe(urlKey('https://example.com/a'));
  });

  it('fragment removed', () => {
    expect(urlKey('https://example.com/a#frag')).toBe(urlKey('https://example.com/a'));
    expect(urlKey('https://example.com/a#')).toBe(urlKey('https://example.com/a'));
    expect(urlKey('https://example.com/a#frag?x=1')).toBe(urlKey('https://example.com/a'));
    expect(urlKey('https://example.com/a?x=1#frag')).toBe(urlKey('https://example.com/a?x=1'));
    expect(urlKey('https://example.com/a?x=1#')).toBe(urlKey('https://example.com/a?x=1'));
  });

  it('trailing slash removed (path end, incl. before query); root slash collapses', () => {
    expect(urlKey('https://example.com/a/')).toBe(urlKey('https://example.com/a'));
    expect(urlKey('https://example.com/a//')).toBe(urlKey('https://example.com/a'));
    expect(urlKey('https://example.com/a/?x=1')).toBe(urlKey('https://example.com/a?x=1'));
    expect(urlKey('https://example.com/')).toBe(urlKey('https://example.com'));
    expect(urlKey('https://example.com/a/b/')).toBe(urlKey('https://example.com/a/b'));
    expect(urlKey('https://example.com/a/b')).not.toBe(urlKey('https://example.com/a'));
  });

  it('query kept verbatim (not sorted, not lowercased, not dropped)', () => {
    expect(urlKey('https://example.com/a?x=1')).not.toBe(urlKey('https://example.com/a'));
    expect(urlKey('https://example.com/a?x=1&y=2')).not.toBe(urlKey('https://example.com/a?y=2&x=1'));
    expect(urlKey('https://example.com/a?X=1')).not.toBe(urlKey('https://example.com/a?x=1'));
    expect(urlKey('https://example.com/a?x=1&y=2')).toBe(urlKey('https://example.com/a?x=1&y=2'));
    expect(urlKey('https://example.com/a?')).not.toBe(urlKey('https://example.com/a'));
    expect(urlKey('https://example.com/a/?x=1#f')).toBe(urlKey('https://example.com/a?x=1'));
  });

  it('query keeps case in value; slash inside query untouched', () => {
    expect(urlKey('https://example.com/a?x=A/')).toBe(urlKey('https://example.com/a?x=A/'));
    expect(urlKey('https://example.com/a?x=A/')).not.toBe(urlKey('https://example.com/a?x=A'));
  });

  it('known FNV-1a 32-bit vectors on already-normalized input', () => {
    // canonical FNV-1a32: ''→811c9dc5, 'a'→e40c292c, 'foobar'→bf9cf968
    expect(urlKey('')).toBe('url:811c9dc5');
    expect(urlKey('a')).toBe('url:e40c292c');
    expect(urlKey('foobar')).toBe('url:bf9cf968');
  });
});

describe('purity', () => {
  it('does not mutate input', () => {
    const source: MediaSource = { kind: 'vk', oid: '-1', videoId: '2', hash: 'h', embedUrl: 'e' };
    const m = media(source);
    const before = JSON.stringify(m);
    mediaKey(m);
    mediaKey(m);
    expect(JSON.stringify(m)).toBe(before);
    expect(Object.isFrozen(m)).toBe(false);
  });

  it('works on deeply frozen input', () => {
    const m = Object.freeze(media(Object.freeze({ kind: 'url', url: 'https://EXAMPLE.com/a/#f' } as MediaSource)));
    expect(mediaKey(m)).toBe(urlKey('https://example.com/a'));
  });

  it('media.id does not affect key', () => {
    const s: MediaSource = { kind: 'url', url: 'https://example.com/a' };
    expect(mediaKey(media(s, 'a'))).toBe(mediaKey(media(s, 'b')));
    expect(mediaKey(media({ kind: 'local', url: 'u', fingerprint: 'f' }, 'a')))
      .toBe(mediaKey(media({ kind: 'local', url: 'u', fingerprint: 'f' }, 'b')));
  });

  it('stable for repeated identical calls', () => {
    const m = media({ kind: 'url', url: 'https://example.com/a?x=1' });
    const keys = new Set(Array.from({ length: 5 }, () => mediaKey(m)));
    expect(keys.size).toBe(1);
  });
});
