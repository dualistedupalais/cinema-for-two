import { describe, expect, it } from 'vitest';
import { parseVkEmbed } from '../src/shared/vkEmbed';

const BASE = 'https://vkvideo.ru/video_ext.php';
const VK_RU_BASE = 'https://vk.ru/video_ext.php';
const PRIVATE_SRC = `${BASE}?oid=12345&id=67890&hash=AbC_123-x&hd=2&js_api=1&t=47.9`;
const PRIVATE_EXPECTED = {
  oid: '12345',
  videoId: '67890',
  hash: 'AbC_123-x',
  embedUrl: `${BASE}?oid=12345&id=67890&hash=AbC_123-x&hd=2&js_api=1&t=0`,
};
const escaped = (url: string): string => url.replace(/&/g, '&amp;');

describe('parseVkEmbed — valid pasted embeds (§9.5)', () => {
  it('iframe with &amp; in double-quoted src → fields + canonical URL', () => {
    const snippet = '<iframe src="https://vkvideo.ru/video_ext.php?oid=12345&amp;id=67890&amp;hash=AbC_123-x&amp;hd=2&amp;js_api=1&amp;t=47.9" width="640" height="360" frameborder="0" allowfullscreen></iframe>';
    expect(parseVkEmbed(snippet)).toEqual(PRIVATE_EXPECTED);
  });

  it('single-quoted src → same canonical result', () => {
    expect(parseVkEmbed(`<iframe src='${escaped(PRIVATE_SRC)}' width=640></iframe>`))
      .toEqual(PRIVATE_EXPECTED);
  });

  it('unquoted src → same canonical result', () => {
    expect(parseVkEmbed(`<iframe src=${escaped(PRIVATE_SRC)} frameborder=0></iframe>`))
      .toEqual(PRIVATE_EXPECTED);
  });

  it('protocol-relative src, both bare and inside iframe → https canonical URL', () => {
    const relative = PRIVATE_SRC.replace('https://', '//');
    expect(parseVkEmbed(escaped(relative))).toEqual(PRIVATE_EXPECTED);
    expect(parseVkEmbed(`<iframe src='${escaped(relative)}'></iframe>`)).toEqual(PRIVATE_EXPECTED);
  });

  it('bare URL without hash → hash field absent', () => {
    const parsed = parseVkEmbed(`${BASE}?oid=42&id=7&hd=2&js_api=1&t=0`);
    expect(parsed).toEqual({
      oid: '42',
      videoId: '7',
      embedUrl: `${BASE}?oid=42&id=7&hd=2&js_api=1&t=0`,
    });
    expect(parsed && 'hash' in parsed).toBe(false);
  });

  it('negative oid (community) → sign preserved in fields and URL', () => {
    expect(parseVkEmbed(`${BASE}?oid=-123456&id=7&hash=abc`)).toEqual({
      oid: '-123456',
      videoId: '7',
      hash: 'abc',
      embedUrl: `${BASE}?oid=-123456&id=7&hash=abc&hd=2&js_api=1&t=0`,
    });
  });

  it('pasted t/hd/js_api and extra params are ignored, not trusted', () => {
    expect(parseVkEmbed(`${BASE}?oid=9&id=8&t=47.9&hd=0&js_api=0&autoplay=1&foo=bar`)).toEqual({
      oid: '9',
      videoId: '8',
      embedUrl: `${BASE}?oid=9&id=8&hd=2&js_api=1&t=0`,
    });
  });

  it('exact export iframe from user report is parsed', () => {
    const snippet = '<iframe src="https://vkvideo.ru/video_ext.php?oid=-1&id=2&hash=abc&hd=2&js_api=1" width="853" height="480" allow="autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock;" frameborder="0" allowfullscreen></iframe>';
    expect(parseVkEmbed(snippet)).toEqual({
      oid: '-1',
      videoId: '2',
      hash: 'abc',
      embedUrl: `${BASE}?oid=-1&id=2&hash=abc&hd=2&js_api=1&t=0`,
    });
  });

  it('exact vk.ru export iframe from user report keeps host and hash, rebuilds t=0', () => {
    const snippet = '<iframe src="https://vk.ru/video_ext.php?oid=-202376773&id=456241421&hash=9ceabc5b0c7515a5&hd=4" width="1920" height="1080" allow="autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock;" frameborder="0" allowfullscreen></iframe>';
    expect(parseVkEmbed(snippet)).toEqual({
      oid: '-202376773',
      videoId: '456241421',
      hash: '9ceabc5b0c7515a5',
      embedUrl: `${VK_RU_BASE}?oid=-202376773&id=456241421&hash=9ceabc5b0c7515a5&hd=2&js_api=1&t=0`,
    });
  });
});

describe('parseVkEmbed — VK page/share URLs reported by users', () => {
  it.each([
    [
      'vkvideo.ru/video-oid_id',
      'https://vkvideo.ru/video-123456_789012',
      { oid: '-123456', videoId: '789012', embedUrl: `${BASE}?oid=-123456&id=789012&hd=2&js_api=1&t=0` },
    ],
    [
      'vkvideo.ru/video oid_id (positive)',
      'https://vkvideo.ru/video123_789',
      { oid: '123', videoId: '789', embedUrl: `${BASE}?oid=123&id=789&hd=2&js_api=1&t=0` },
    ],
    [
      'vk.com/video-1_2',
      'https://vk.com/video-1_2',
      { oid: '-1', videoId: '2', embedUrl: `${BASE}?oid=-1&id=2&hd=2&js_api=1&t=0` },
    ],
    [
      'm.vkvideo.ru/video1_2',
      'https://m.vkvideo.ru/video1_2',
      { oid: '1', videoId: '2', embedUrl: `${BASE}?oid=1&id=2&hd=2&js_api=1&t=0` },
    ],
    [
      'vk.ru/video-202376773_456241421',
      'https://vk.ru/video-202376773_456241421',
      { oid: '-202376773', videoId: '456241421', embedUrl: `${VK_RU_BASE}?oid=-202376773&id=456241421&hd=2&js_api=1&t=0` },
    ],
  ])('parses %s', (_name, input, expected) => {
    expect(parseVkEmbed(input)).toEqual(expected);
  });
});

describe('parseVkEmbed — rejection (§0.8, §9.5)', () => {
  it.each([
    ['host vk.com', `https://vk.com/video_ext.php?oid=1&id=2`],
    ['host spoof', `https://vkvideo.ru.evil.test/video_ext.php?oid=1&id=2`],
    ['http scheme', `http://vkvideo.ru/video_ext.php?oid=1&id=2`],
    ['javascript scheme', `javascript:alert(1)`],
    ['javascript src in iframe', `<iframe src="javascript:alert(1)"></iframe>`],
    ['absolute relative path', `/video_ext.php?oid=1&id=2`],
    ['relative path', `video_ext.php?oid=1&id=2`],
    ['protocol-relative other host', `//example.com/video_ext.php?oid=1&id=2`],
    ['wrong path', `${BASE.replace('/video_ext.php', '/video')}?oid=1&id=2`],
    ['missing oid', `${BASE}?id=2`],
    ['missing id', `${BASE}?oid=1`],
    ['empty oid', `${BASE}?oid=&id=2`],
    ['empty id', `${BASE}?oid=1&id=`],
    ['non-numeric oid', `${BASE}?oid=abc&id=2`],
    ['non-numeric id', `${BASE}?oid=1&id=abc`],
    ['fractional id', `${BASE}?oid=1&id=2.5`],
    ['plus-signed oid', `${BASE}?oid=+1&id=2`],
    ['hex oid', `${BASE}?oid=0x10&id=2`],
    ['exponent oid', `${BASE}?oid=1e3&id=2`],
    ['empty string', ''],
    ['whitespace only', '   \n\t  '],
    ['plain garbage', 'not a url at all'],
    ['iframe without src', '<iframe width="640" height="360"></iframe>'],
    ['iframe with empty src', '<iframe src=""></iframe>'],
    ['iframe with foreign host', '<iframe src="https://vk.com/video_ext.php?oid=1&id=2"></iframe>'],
    ['hash with raw space', `${BASE}?oid=1&id=2&hash=abc def`],
    ['hash with encoded space', `${BASE}?oid=1&id=2&hash=abc%20def`],
    ['hash with raw double quote', `${BASE}?oid=1&id=2&hash=abc"def`],
    ['hash with encoded quote', `${BASE}?oid=1&id=2&hash=abc%22def`],
    ['hash with single quote', `${BASE}?oid=1&id=2&hash=abc'def`],
    ['hash with markup', `${BASE}?oid=1&id=2&hash=<script>alert(1)</script>`],
    ['hash with parameter injection', `${BASE}?oid=1&id=2&hash=ok%26id%3D999`],
  ])('rejects %s', (_name, input) => {
    expect(parseVkEmbed(input)).toBeNull();
  });
});

describe('parseVkEmbed — safety and purity', () => {
  it('never throws on hostile or malformed input', () => {
    const hostile = [
      '\u0000', '\ud800', '%', `${BASE}?oid=%&id=2`, '<iframe', '<iframe src="',
      '<iframe src="https://vkvideo.ru/video_ext.php?oid=1&id=2', '😺'.repeat(500),
      `${BASE}?oid=1&id=2&hash=%E0%A4%A`, `${BASE}?oid=1&id=2&hash=x%0d%0aSubject: x`,
    ];
    for (const input of hostile) {
      expect(() => parseVkEmbed(input)).not.toThrow();
    }
  });

  it('does not mutate input or reuse a previously returned object', () => {
    const input = Object.freeze(`<iframe src="${escaped(PRIVATE_SRC)}"></iframe>`);
    const first = parseVkEmbed(input);
    const second = parseVkEmbed(input);
    expect(first).toEqual(PRIVATE_EXPECTED);
    expect(second).toEqual(PRIVATE_EXPECTED);
    expect(second).not.toBe(first);
    if (first !== null) {
      first.oid = 'mutated';
      first.embedUrl = 'mutated';
    }
    expect(input).toBe(`<iframe src="${escaped(PRIVATE_SRC)}"></iframe>`);
    expect(parseVkEmbed(input)).toEqual(PRIVATE_EXPECTED);
  });
});
