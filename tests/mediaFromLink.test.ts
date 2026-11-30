import { describe, expect, it } from 'vitest';
import { mediaFromLink } from '../src/client/app/mediaFromLink';

const VK_BASE = 'https://vkvideo.ru/video_ext.php';
const VK_RU_BASE = 'https://vk.ru/video_ext.php';
const YT_ID = 'dQw4w9WgXcQ';
const YT_ORIGIN = 'https://localhost:5173';
const YT_PARAMS = 'enablejsapi=1&playsinline=1&controls=0&disablekb=1&fs=0&rel=0&iv_load_policy=3';
const ytEmbed = (origin?: string): string =>
  `https://www.youtube.com/embed/${YT_ID}?${YT_PARAMS}${origin ? `&origin=${encodeURIComponent(origin)}` : ''}`;
const ytMedia = (origin?: string) => ({
  id: `yt:${YT_ID}`,
  kind: 'youtube',
  title: `YouTube ${YT_ID}`,
  duration: 0,
  poster: `https://i.ytimg.com/vi/${YT_ID}/hqdefault.jpg`,
  source: { kind: 'youtube', videoId: YT_ID, embedUrl: ytEmbed(origin) },
});

describe('mediaFromLink — VK (§20.2, §9.5)', () => {
  it('bare embed URL with hash → canonical VK media, hash preserved', () => {
    expect(mediaFromLink(`${VK_BASE}?oid=-1&id=2&hash=abc`)).toEqual({
      id: 'vk:-1_2',
      kind: 'vk',
      title: 'VK 2',
      duration: 0,
      source: {
        kind: 'vk',
        oid: '-1',
        videoId: '2',
        hash: 'abc',
        embedUrl: `${VK_BASE}?oid=-1&id=2&hash=abc&hd=2&js_api=1&t=0`,
      },
    });
  });

  it('no hash → source has no hash field at all', () => {
    const media = mediaFromLink(`${VK_BASE}?oid=42&id=7&hd=2&js_api=1&t=47.9`);
    expect(media).toEqual({
      id: 'vk:42_7',
      kind: 'vk',
      title: 'VK 7',
      duration: 0,
      source: {
        kind: 'vk',
        oid: '42',
        videoId: '7',
        embedUrl: `${VK_BASE}?oid=42&id=7&hd=2&js_api=1&t=0`,
      },
    });
    expect(media !== null && media.source.kind === 'vk' && 'hash' in media.source).toBe(false);
  });

  it('pasted iframe snippet with &amp; and t=47.9 → same canonical media', () => {
    const snippet = `<iframe src="${VK_BASE}?oid=12345&amp;id=67890&amp;hash=AbC_123-x&amp;hd=0&amp;js_api=0&amp;t=47.9" width="640" height="360"></iframe>`;
    expect(mediaFromLink(snippet)).toEqual({
      id: 'vk:12345_67890',
      kind: 'vk',
      title: 'VK 67890',
      duration: 0,
      source: {
        kind: 'vk',
        oid: '12345',
        videoId: '67890',
        hash: 'AbC_123-x',
        embedUrl: `${VK_BASE}?oid=12345&id=67890&hash=AbC_123-x&hd=2&js_api=1&t=0`,
      },
    });
  });

  it('exact vk.ru export iframe from user report → vk media with vk.ru embedUrl', () => {
    const snippet = '<iframe src="https://vk.ru/video_ext.php?oid=-202376773&id=456241421&hash=9ceabc5b0c7515a5&hd=4" width="1920" height="1080" allow="autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock;" frameborder="0" allowfullscreen></iframe>';
    expect(mediaFromLink(snippet)).toEqual({
      id: 'vk:-202376773_456241421',
      kind: 'vk',
      title: 'VK 456241421',
      duration: 0,
      source: {
        kind: 'vk',
        oid: '-202376773',
        videoId: '456241421',
        hash: '9ceabc5b0c7515a5',
        embedUrl: `${VK_RU_BASE}?oid=-202376773&id=456241421&hash=9ceabc5b0c7515a5&hd=2&js_api=1&t=0`,
      },
    });
  });

  it.each([
    [
      'vkvideo.ru/video-123456_789012',
      'https://vkvideo.ru/video-123456_789012',
      { oid: '-123456', videoId: '789012' },
    ],
    [
      'vkvideo.ru/video123_789',
      'https://vkvideo.ru/video123_789',
      { oid: '123', videoId: '789' },
    ],
    [
      'vk.com/video-1_2',
      'https://vk.com/video-1_2',
      { oid: '-1', videoId: '2' },
    ],
    [
      'm.vkvideo.ru/video1_2',
      'https://m.vkvideo.ru/video1_2',
      { oid: '1', videoId: '2' },
    ],
  ])('user-reported VK page URL %s → parsed vk media', (_name, url, ids) => {
    expect(mediaFromLink(url)).toEqual({
      id: `vk:${ids.oid}_${ids.videoId}`,
      kind: 'vk',
      title: `VK ${ids.videoId}`,
      duration: 0,
      source: {
        kind: 'vk',
        oid: ids.oid,
        videoId: ids.videoId,
        embedUrl: `${VK_BASE}?oid=${ids.oid}&id=${ids.videoId}&hd=2&js_api=1&t=0`,
      },
    });
  });

  it('t= in VK URL is rebuilt to 0, never trusted (§20 №2)', () => {
    const withTime = mediaFromLink(`${VK_BASE}?oid=9&id=8&t=90`);
    const withoutTime = mediaFromLink(`${VK_BASE}?oid=9&id=8&t=0`);
    expect(withTime).toEqual(withoutTime);
    expect(withTime).toMatchObject({
      source: { embedUrl: `${VK_BASE}?oid=9&id=8&hd=2&js_api=1&t=0` },
    });
  });
});

describe('mediaFromLink — YouTube (§20.2, §10.1–10.2)', () => {
  it('watch URL with t=90 and origin → full media with encoded origin', () => {
    expect(mediaFromLink(`https://www.youtube.com/watch?v=${YT_ID}&t=90`, YT_ORIGIN))
      .toEqual(ytMedia(YT_ORIGIN));
  });

  it('t= and start= are ignored: no startSec, no time param in embedUrl', () => {
    const withTime = mediaFromLink(`https://www.youtube.com/watch?v=${YT_ID}&t=90&start=123`, YT_ORIGIN);
    expect(withTime).toEqual(ytMedia(YT_ORIGIN));
    expect(withTime).toEqual(mediaFromLink(`https://www.youtube.com/watch?v=${YT_ID}`, YT_ORIGIN));
    const embedUrl = withTime !== null && withTime.source.kind === 'youtube' ? withTime.source.embedUrl : '';
    expect(embedUrl).not.toContain('t=90');
    expect(embedUrl).not.toContain('start=');
    expect(withTime !== null && 'startSec' in withTime).toBe(false);
  });

  it.each([
    ['youtu.be', `https://youtu.be/${YT_ID}`],
    ['shorts', `https://www.youtube.com/shorts/${YT_ID}`],
    ['live', `https://m.youtube.com/live/${YT_ID}`],
    ['embed', `https://music.youtube.com/embed/${YT_ID}`],
  ])('%s URL → same yt media', (_name, url) => {
    expect(mediaFromLink(url)).toEqual(ytMedia());
  });

  it('origin absent → no origin param; invalid non-https origin → no origin param', () => {
    expect(mediaFromLink(`https://youtu.be/${YT_ID}`)).toEqual(ytMedia());
    expect(mediaFromLink(`https://youtu.be/${YT_ID}`, 'http://localhost:5173')).toEqual(ytMedia());
    expect(mediaFromLink(`https://youtu.be/${YT_ID}`, YT_ORIGIN)).toEqual(ytMedia(YT_ORIGIN));
  });

  it('origin is percent-encoded as a whole in embedUrl', () => {
    const media = mediaFromLink(`https://youtu.be/${YT_ID}`, YT_ORIGIN);
    const embedUrl = media !== null && media.source.kind === 'youtube' ? media.source.embedUrl : '';
    expect(embedUrl).toContain(`origin=${encodeURIComponent(YT_ORIGIN)}`);
    expect(embedUrl).toContain('origin=https%3A%2F%2Flocalhost%3A5173');
    expect(embedUrl).not.toContain('origin=https://');
  });

  it.each([
    ['protocol-relative watch', `//www.youtube.com/watch?v=${YT_ID}`],
    ['host spoof', `https://youtube.com.evil.test/watch?v=${YT_ID}`],
    ['bad id', 'https://www.youtube.com/watch?v=short'],
  ])('%s → null', (_name, url) => {
    expect(mediaFromLink(url, YT_ORIGIN)).toBeNull();
  });

  it.each([
    ['watch http', `http://www.youtube.com/watch?v=${YT_ID}`],
    ['youtu.be http', `http://youtu.be/${YT_ID}`],
    ['shorts', `https://www.youtube.com/shorts/${YT_ID}`],
    ['watch with t=90', `https://www.youtube.com/watch?v=${YT_ID}&t=90`],
  ])('user-reported YouTube form %s → parsed yt media', (_name, url) => {
    expect(mediaFromLink(url, YT_ORIGIN)).toEqual(ytMedia(YT_ORIGIN));
  });
});

describe('mediaFromLink — direct URL (§20.2, §11)', () => {
  it('https .mp4 with ?token=... → url media, title from pathname', () => {
    const url = 'https://cdn.example.test/films/Movie.MP4?token=abc';
    expect(mediaFromLink(url)).toEqual({
      id: url,
      kind: 'url',
      title: 'Movie.MP4',
      duration: 0,
      source: { kind: 'url', url },
    });
  });

  it.each([
    ['uppercase .M3U8', 'https://cdn.example.test/live/Playlist.M3U8'],
    ['http .mp4 with fragment', 'http://cdn.example.test/video.mp4#t=10'],
    ['encoded pathname', 'https://cdn.example.test/media/My%20Film.mp4'],
  ])('%s → url media with decoded last segment as title', (_name, input) => {
    const media = mediaFromLink(input);
    const expectedTitle = decodeURIComponent(new URL(input).pathname).split('/').pop();
    expect(media).toEqual({
      id: input,
      kind: 'url',
      title: expectedTitle,
      duration: 0,
      source: { kind: 'url', url: input },
    });
    expect(media !== null && 'poster' in media).toBe(false);
  });
});

describe('mediaFromLink — rejection (§20.2)', () => {
  it.each([
    ['empty', ''],
    ['whitespace', '   \n\t '],
    ['garbage', 'not a link at all'],
    ['relative url', '/films/movie.mp4'],
    ['ftp', 'ftp://cdn.example.test/movie.mp4'],
    ['data url', 'data:video/mp4;base64,AAAA'],
    ['javascript', 'javascript:alert(1)'],
    ['wrong extension', 'https://cdn.example.test/movie.mp4.txt'],
    ['no extension', 'https://cdn.example.test/movie'],
    ['extension not at end', 'https://cdn.example.test/movie.mp4/part'],
  ])('%s → null', (_name, input) => {
    expect(mediaFromLink(input)).toBeNull();
  });

  it('pure: repeated calls produce equal but distinct results', () => {
    const input = `${VK_BASE}?oid=1&id=2`;
    const first = mediaFromLink(input);
    const second = mediaFromLink(input);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(input).toBe(`${VK_BASE}?oid=1&id=2`);
  });
});
