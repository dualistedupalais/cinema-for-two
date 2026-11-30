import { describe, expect, it } from 'vitest';
import {
  isVkMessage,
  parseVkMessage,
  VK_ORIGIN,
  VK_PROFILE,
  vkCommand,
  vkEmbedUrl,
  vkPlayerOrigin,
} from '../src/client/player/vkProtocol';

describe('vkProtocol', () => {
  it('exports VK profile and origin per §9.1/§9.4', () => {
    expect(VK_ORIGIN).toBe('https://vkvideo.ru');
    expect(VK_PROFILE).toMatchObject({
      fineRate: false,
      preciseSeek: true,
      reportsBuffering: false,
      hasVolume: false,
      supportsPiP: false,
      canHideControls: false,
      canDetectAds: false,
      timeResolutionMs: 265,
      latencyMs: 60,
    });
  });

  describe('parseVkMessage', () => {
    it('parses known event envelope with full numeric snapshot fields', () => {
      const snap = parseVkMessage(
        { event: 'timeupdate', time: 12.5, duration: 541.52, state: 'playing', videoId: '-1_2', muted: false },
        1000,
      );
      expect(snap).toEqual({
        event: 'timeupdate',
        time: 12.5,
        duration: 541.52,
        state: 'playing',
        videoId: '-1_2',
        muted: false,
        receivedAt: 1000,
      });
    });

    it('accepts LOADED_IN_IFRAME only as {topic:"LOADED_IN_IFRAME", data:null}', () => {
      expect(parseVkMessage({ topic: 'LOADED_IN_IFRAME', data: null }, 7)).toEqual({
        event: 'LOADED_IN_IFRAME',
        time: null,
        duration: null,
        state: null,
        videoId: null,
        muted: null,
        receivedAt: 7,
      });
      expect(parseVkMessage({ topic: 'LOADED_IN_IFRAME', data: {} }, 7)).toBeNull();
      expect(parseVkMessage({ topic: 'LOADED_IN_IFRAME' }, 7)).toBeNull();
    });

    it('ignores unknown envelopes/events and non-object data', () => {
      const bad: unknown[] = [
        null,
        undefined,
        1,
        'x',
        [],
        {},
        { event: 'ended' },
        { event: 'buffering' },
        { method: 'play' },
        { topic: 'OTHER', data: null },
      ];
      for (const data of bad) {
        expect(parseVkMessage(data, 1)).toBeNull();
      }
    });

    it('accepts only known states and keeps invalid typed fields as null', () => {
      const snap = parseVkMessage(
        { event: 'inited', state: 'buffering', time: '10', duration: NaN, videoId: 123, muted: 'false' },
        5,
      );
      expect(snap).toEqual({
        event: 'inited',
        time: null,
        duration: null,
        state: null,
        videoId: null,
        muted: null,
        receivedAt: 5,
      });
      // known event with non-numeric time should not be rejected wholesale; numeric fields become null
      expect(parseVkMessage({ event: 'timeupdate', time: '1', duration: '2' }, 1)).toMatchObject({
        event: 'timeupdate',
        time: null,
        duration: null,
      });
    });

    it('accepts unstarted|playing|paused states and boolean muted', () => {
      expect(parseVkMessage({ event: 'started', state: 'unstarted', muted: true }, 0)?.state).toBe('unstarted');
      expect(parseVkMessage({ event: 'resumed', state: 'playing', muted: false }, 0)?.state).toBe('playing');
      expect(parseVkMessage({ event: 'paused', state: 'paused' }, 0)?.state).toBe('paused');
    });

    it('accepts finite numeric time/duration only', () => {
      expect(parseVkMessage({ event: 'timeupdate', time: 0, duration: 0 }, 0)).toMatchObject({ time: 0, duration: 0 });
      expect(parseVkMessage({ event: 'timeupdate', time: Infinity, duration: -Infinity }, 0)).toMatchObject({ time: null, duration: null });
    });
  });

  describe('isVkMessage', () => {
    it('requires BOTH origin === VK_ORIGIN AND source === frame.contentWindow', () => {
      const cw = { postMessage() {} };
      const frame = { contentWindow: cw };
      expect(isVkMessage({ origin: VK_ORIGIN, source: cw }, frame)).toBe(true);
      expect(isVkMessage({ origin: 'https://evil.test', source: cw }, frame)).toBe(false);
      expect(isVkMessage({ origin: VK_ORIGIN, source: { postMessage() {} } }, frame)).toBe(false);
      expect(isVkMessage({ origin: 'https://evil.test', source: { postMessage() {} } }, frame)).toBe(false);
    });

    it('rejects when frame.contentWindow is null', () => {
      const cw = { postMessage() {} };
      expect(isVkMessage({ origin: VK_ORIGIN, source: cw }, { contentWindow: null })).toBe(false);
    });

    it('accepts vk.ru only for a vk.ru frame: other VK origin and foreign source are rejected', () => {
      const cw = { postMessage() {} };
      const frame = {
        contentWindow: cw,
        src: 'https://vk.ru/video_ext.php?oid=-202376773&id=456241421&hash=9ceabc5b0c7515a5&hd=2&js_api=1&t=0',
      };
      expect(isVkMessage({ origin: 'https://vk.ru', source: cw }, frame)).toBe(true);
      expect(isVkMessage({ origin: VK_ORIGIN, source: cw }, frame)).toBe(false);
      expect(isVkMessage({ origin: 'https://vk.ru.evil.test', source: cw }, frame)).toBe(false);
      expect(isVkMessage({ origin: 'https://vk.ru', source: { postMessage() {} } }, frame)).toBe(false);
    });
  });

  describe('vkPlayerOrigin / vkEmbedUrl — vk.ru alias', () => {
    const VK_RU_EMBED = 'https://vk.ru/video_ext.php?oid=-202376773&id=456241421&hash=9ceabc5b0c7515a5&hd=2&js_api=1&t=0';

    it('vkPlayerOrigin takes https://vk.ru from the export URL', () => {
      expect(vkPlayerOrigin(VK_RU_EMBED)).toBe('https://vk.ru');
      expect(vkPlayerOrigin(`${VK_ORIGIN}/video_ext.php?oid=-1&id=2`)).toBe(VK_ORIGIN);
    });

    it('vkEmbedUrl keeps the explicit vk.ru origin with mandatory t', () => {
      expect(vkEmbedUrl('-202376773', '456241421', '9ceabc5b0c7515a5', 0, 'https://vk.ru')).toBe(VK_RU_EMBED);
      expect(vkEmbedUrl('-1', '2', undefined, 12.3, 'https://vk.ru')).toBe(
        'https://vk.ru/video_ext.php?oid=-1&id=2&hd=2&js_api=1&t=12.3',
      );
    });
  });

  describe('vkCommand', () => {
    it('uses flat {method:"seek", time} for seek, never nested params', () => {
      expect(vkCommand('seek', 12.34)).toEqual({ method: 'seek', time: 12.34 });
      expect(vkCommand('seek', 0)).toEqual({ method: 'seek', time: 0 });
    });

    it('uses {method, params:{}} for non-seek commands', () => {
      expect(vkCommand('play')).toEqual({ method: 'play', params: {} });
      expect(vkCommand('pause')).toEqual({ method: 'pause', params: {} });
      expect(vkCommand('mute')).toEqual({ method: 'mute', params: {} });
      expect(vkCommand('unmute')).toEqual({ method: 'unmute', params: {} });
    });
  });

  describe('vkEmbedUrl', () => {
    it('builds canonical URL with mandatory t, including 0', () => {
      expect(vkEmbedUrl('-1', '2', undefined, 0)).toBe(
        'https://vkvideo.ru/video_ext.php?oid=-1&id=2&hd=2&js_api=1&t=0',
      );
      expect(vkEmbedUrl('-1', '2', 'AbC_123-x', 47.9)).toBe(
        'https://vkvideo.ru/video_ext.php?oid=-1&id=2&hash=AbC_123-x&hd=2&js_api=1&t=47.9',
      );
    });

    it('always includes t even when start is non-finite/negative by contract fallback', () => {
      const url = vkEmbedUrl('1', '2', undefined, Number.NaN);
      expect(url).toContain('js_api=1');
      expect(url).toMatch(/[?&]t=0(?:&|$)/);
    });
  });
});
