import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseVkVideoPage, vkPageUrl, vkPlayerUrl, type VkVideoRef } from '../src/shared/vkVideoPage';

const PLAYER = 'https://vkvideo.ru/video_ext.php';
const VK_RU_PLAYER = 'https://vk.ru/video_ext.php';
const canonical = (oid: string, id: string, hash?: string): string =>
  `${PLAYER}?oid=${oid}&id=${id}${hash ? `&hash=${hash}` : ''}&hd=2&js_api=1&t=0`;
const canonicalRu = (oid: string, id: string, hash?: string): string =>
  `${VK_RU_PLAYER}?oid=${oid}&id=${id}${hash ? `&hash=${hash}` : ''}&hd=2&js_api=1&t=0`;

function forbidImpureApis(): void {
  vi.spyOn(Date, 'now');
  vi.stubGlobal('fetch', () => {
    throw new Error('network access');
  });
  vi.stubGlobal('document', new Proxy({}, { get: () => { throw new Error('DOM access'); } }));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('parseVkVideoPage — страницы VK (§9.5)', () => {
  it('1: https://vkvideo.ru/video-123_456 → oid/videoId, hash отсутствует', () => {
    expect(parseVkVideoPage('https://vkvideo.ru/video-123_456')).toEqual({
      oid: '-123',
      videoId: '456',
    });
  });

  it('2: положительный oid без минуса → сохраняется как строка', () => {
    expect(parseVkVideoPage('https://vkvideo.ru/video123_456')).toEqual({
      oid: '123',
      videoId: '456',
    });
  });

  it('3: www., trailing slash и vk.com → тот же ref', () => {
    const expected = { oid: '-1', videoId: '2' };
    for (const url of [
      'https://www.vkvideo.ru/video-1_2/',
      'https://vk.com/video-1_2',
      'https://www.vk.com/video-1_2',
    ]) {
      expect(parseVkVideoPage(url)).toEqual(expected);
    }
  });

  it('4: /video?z=video-oid_id → ref', () => {
    expect(parseVkVideoPage('https://vkvideo.ru/video?z=video-123_456')).toEqual({
      oid: '-123',
      videoId: '456',
    });
  });

  it('5: пробелы по краям и лишние query-параметры не мешают', () => {
    expect(parseVkVideoPage('  https://vkvideo.ru/video-7_8/?foo=bar  ')).toEqual({
      oid: '-7',
      videoId: '8',
    });
    expect(parseVkVideoPage('https://vkvideo.ru/video?foo=bar&z=video-7_8')).toEqual({
      oid: '-7',
      videoId: '8',
    });
  });

  it('6: мусорный z в page-ссылке → null', () => {
    expect(parseVkVideoPage('https://vkvideo.ru/video?z=video-7_8%20')).toBeNull();
    expect(parseVkVideoPage('https://vkvideo.ru/video?z=video-7_x')).toBeNull();
  });

  it('7: bare video_ext.php с hash и t=47.9 → ref, t не попадает в ref', () => {
    expect(parseVkVideoPage(`${PLAYER}?oid=-1&id=2&hash=AbC_123-x&hd=0&js_api=0&t=47.9`)).toEqual({
      oid: '-1',
      videoId: '2',
      hash: 'AbC_123-x',
    });
  });

  it('8: iframe-код с &amp; → ref (без DOM)', () => {
    const snippet =
      `<iframe src="${PLAYER}?oid=12345&amp;id=67890&amp;hash=abc&amp;t=9" width="640"></iframe>`;
    expect(parseVkVideoPage(snippet)).toEqual({ oid: '12345', videoId: '67890', hash: 'abc' });
  });

  it('9: embed без hash → поле hash вообще отсутствует', () => {
    const ref = parseVkVideoPage(`${PLAYER}?oid=42&id=7&hd=2&js_api=1&t=0`);
    expect(ref).toEqual({ oid: '42', videoId: '7' });
    expect(ref !== null && 'hash' in ref).toBe(false);
  });

  it('10: отрицательный videoId и нецифры → null', () => {
    for (const url of [
      `${PLAYER}?oid=1&id=-2`,
      `${PLAYER}?oid=1&id=2x`,
      'https://vkvideo.ru/video-1_-2',
      'https://vkvideo.ru/video-1a_2',
      'https://vkvideo.ru/video-1_2.3',
    ]) {
      expect(parseVkVideoPage(url)).toBeNull();
    }
  });

  it('11: hash вне алфавита [A-Za-z0-9_-] → null', () => {
    for (const hash of ['a b', 'a/b', 'a+b', 'a.b', '%20', 'a#b']) {
      expect(parseVkVideoPage(`${PLAYER}?oid=1&id=2&hash=${encodeURIComponent(hash)}`)).toBeNull();
    }
  });

  it('12: http, чужие хосты, порт, логин, мусор → null', () => {
    for (const input of [
      'http://vkvideo.ru/video-1_2',
      'https://vk.com.evil.test/video-1_2',
      'https://evil.test/?next=https://vkvideo.ru/video-1_2',
      'https://vkvideo.ru:8443/video-1_2',
      'https://user:pass@vkvideo.ru/video-1_2',
      'https://vkvideo.ru/video-1_2/extra',
      'https://vkvideo.ru/',
      '',
      '   ',
      'video-1_2',
      'https://vkvideo.ru/video/',
    ]) {
      expect(parseVkVideoPage(input)).toBeNull();
    }
  });

  it('13: детерминизм — 50 вызовов дают одинаковый результат', () => {
    const input = 'https://vkvideo.ru/video-42_7';
    const first = parseVkVideoPage(input);
    for (let i = 0; i < 50; i += 1) expect(parseVkVideoPage(input)).toEqual(first);
    expect(input).toBe('https://vkvideo.ru/video-42_7');
  });

  it('14: чистота — без Date.now/fetch/DOM', () => {
    const now = vi.spyOn(Date, 'now');
    forbidImpureApis();
    expect(parseVkVideoPage('https://vk.com/video-1_2')).toEqual({ oid: '-1', videoId: '2' });
    expect(parseVkVideoPage(`${PLAYER}?oid=1&id=2&hash=abc`)).toEqual({
      oid: '1',
      videoId: '2',
      hash: 'abc',
    });
    expect(now).not.toHaveBeenCalled();
  });

  it('21: m.vkvideo.ru — мобильная страница и z-ссылка дают тот же ref', () => {
    expect(parseVkVideoPage('https://m.vkvideo.ru/video1_2')).toEqual({ oid: '1', videoId: '2' });
    expect(parseVkVideoPage('https://m.vkvideo.ru/video-1_2')).toEqual({ oid: '-1', videoId: '2' });
    expect(parseVkVideoPage('https://m.vkvideo.ru/video?z=video-7_8')).toEqual({
      oid: '-7',
      videoId: '8',
    });
  });

  it('22: m.vkvideo.ru.evil.test — подменный хост не принимается', () => {
    for (const url of [
      'https://m.vkvideo.ru.evil.test/video-1_2',
      'https://m.vkvideo.ru.evil.test/video?z=video-1_2',
    ]) {
      expect(parseVkVideoPage(url)).toBeNull();
    }
  });
});

describe('vkPlayerUrl — канонический iframe URL (§9.1)', () => {
  it('15: без hash → точный порядок параметров и t=0', () => {
    expect(vkPlayerUrl({ oid: '-123', videoId: '456' })).toBe(canonical('-123', '456'));
  });

  it('16: с hash → hash между id и hd', () => {
    expect(vkPlayerUrl({ oid: '-1', videoId: '2', hash: 'AbC_123-x' })).toBe(
      canonical('-1', '2', 'AbC_123-x'),
    );
  });

  it('17: пустой hash опускается', () => {
    expect(vkPlayerUrl({ oid: '1', videoId: '2', hash: '' })).toBe(canonical('1', '2'));
  });

  it('18: roundtrip — parse(page/embed) → vkPlayerUrl === embedUrl из parseVkEmbed', () => {
    const ref = parseVkVideoPage('https://vkvideo.ru/video-9_8');
    expect(ref).not.toBeNull();
    if (ref) expect(vkPlayerUrl(ref)).toBe(canonical('-9', '8'));

    const snippet = `<iframe src="${PLAYER}?oid=5&amp;id=6&amp;hash=h1&amp;t=90"></iframe>`;
    const embedRef = parseVkVideoPage(snippet);
    expect(embedRef).not.toBeNull();
    if (embedRef) expect(vkPlayerUrl(embedRef)).toBe(canonical('5', '6', 'h1'));
  });

  it('19: замороженный ref не мутирует, результат детерминирован', () => {
    const ref: VkVideoRef = Object.freeze({ oid: '-1', videoId: '2', hash: 'abc' });
    const before = JSON.stringify(ref);
    const first = vkPlayerUrl(ref);
    for (let i = 0; i < 50; i += 1) expect(vkPlayerUrl(ref)).toBe(first);
    expect(JSON.stringify(ref)).toBe(before);
  });

  it('20: чистота — без Date.now/fetch/DOM', () => {
    const now = vi.spyOn(Date, 'now');
    forbidImpureApis();
    expect(vkPlayerUrl({ oid: '1', videoId: '2' })).toBe(canonical('1', '2'));
    expect(now).not.toHaveBeenCalled();
  });

  it('23: мобильная страница → канонический iframe URL', () => {
    const ref = parseVkVideoPage('https://m.vkvideo.ru/video1_2');
    expect(ref).not.toBeNull();
    if (ref) expect(vkPlayerUrl(ref)).toBe(canonical('1', '2'));
  });

  it('24: vkPageUrl ведёт на страницу VK, где можно выбрать другое видео (§9.5)', () => {
    expect(vkPageUrl('-1', '2')).toBe('https://vkvideo.ru/video-1_2');
    expect(vkPageUrl('1', '2')).toBe('https://vkvideo.ru/video1_2');
  });

  it('25: страница https://vk.ru/video-202376773_456241421 сохраняет vk.ru в ref и плеере', () => {
    const ref = parseVkVideoPage('https://vk.ru/video-202376773_456241421');
    expect(ref).toEqual({ oid: '-202376773', videoId: '456241421', origin: 'https://vk.ru' });
    if (ref) expect(vkPlayerUrl(ref)).toBe(canonicalRu('-202376773', '456241421'));
  });

  it('26: iframe-код с vk.ru и hash сохраняет origin и hash', () => {
    const snippet = '<iframe src="https://vk.ru/video_ext.php?oid=-202376773&id=456241421&hash=9ceabc5b0c7515a5&hd=4" width="1920" height="1080" allow="autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock;" frameborder="0" allowfullscreen></iframe>';
    const ref = parseVkVideoPage(snippet);
    expect(ref).toEqual({
      oid: '-202376773',
      videoId: '456241421',
      hash: '9ceabc5b0c7515a5',
      origin: 'https://vk.ru',
    });
    if (ref) expect(vkPlayerUrl(ref)).toBe(canonicalRu('-202376773', '456241421', '9ceabc5b0c7515a5'));
  });

  it('27: m.vkvideo.ru и www.vkvideo.ru по-прежнему каноникализуются в https://vkvideo.ru', () => {
    for (const url of [
      'https://m.vkvideo.ru/video1_2',
      'https://www.vkvideo.ru/video-1_2',
      'https://m.vkvideo.ru/video_ext.php?oid=1&id=2&hash=h',
    ]) {
      const ref = parseVkVideoPage(url);
      expect(ref).not.toHaveProperty('origin');
      if (ref) expect(vkPlayerUrl(ref)).toBe(canonical(ref.oid, ref.videoId, ref.hash));
    }
  });
});
