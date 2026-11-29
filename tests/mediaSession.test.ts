import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  browserMediaSession,
  installMediaSession,
  type MediaMeta,
  type MediaSessionHost,
} from '../src/platform/mediaSession';

type Action = 'play' | 'pause' | 'seekto';
type Handler = ((seekTime: number | null) => void) | null;

function makeHost() {
  const handlers = new Map<Action, Handler>();
  const setHandler = vi.fn<(action: Action, handler: Handler) => void>((action, handler) => {
    handlers.set(action, handler);
  });
  const setMetadata = vi.fn<(meta: MediaMeta | null) => void>();
  const setPlaybackState = vi.fn<(state: 'playing' | 'paused' | 'none') => void>();
  const host: MediaSessionHost = { supported: true, setMetadata, setPlaybackState, setHandler };
  const fire = (action: Action, seekTime: number | null = null): void => {
    const handler = handlers.get(action);
    if (!handler) throw new Error(`no handler for ${action}`);
    handler(seekTime);
  };
  return { host, handlers, setHandler, setMetadata, fire };
}

function makeActions() {
  return {
    onPlay: vi.fn<(arg?: number | null) => void>(),
    onPause: vi.fn<(arg?: number | null) => void>(),
    onSeek: vi.fn<(sec: number) => void>(),
  };
}

describe('installMediaSession (§12.7)', () => {
  it('регистрирует обработчики play/pause/seekto', () => {
    const { host, setHandler } = makeHost();
    const actions = makeActions();

    installMediaSession(host, actions, vi.fn());

    expect(setHandler.mock.calls.map((call) => call[0])).toEqual(['play', 'pause', 'seekto']);
  });

  it('без щита: play/pause/seekto вызывают обычные actions', () => {
    const { host, fire } = makeHost();
    const actions = makeActions();

    installMediaSession(host, actions, vi.fn());
    fire('play');
    fire('pause');
    fire('seekto', 12.5);

    expect(actions.onPlay).toHaveBeenCalledTimes(1);
    expect(actions.onPause).toHaveBeenCalledTimes(1);
    expect(actions.onSeek).toHaveBeenCalledWith(12.5);
  });

  it('seekto с null/NaN/Infinity не вызывает onSeek', () => {
    const { host, fire } = makeHost();
    const actions = makeActions();

    installMediaSession(host, actions, vi.fn());
    fire('seekto', null);
    fire('seekto', Number.NaN);
    fire('seekto', Number.POSITIVE_INFINITY);

    expect(actions.onSeek).not.toHaveBeenCalled();
  });

  it('щит: метаданные рекламы, actions не зовутся, debug фиксирует ignored-by-shield', () => {
    const { host, fire, setMetadata } = makeHost();
    const actions = makeActions();
    const debug = vi.fn<(text: string) => void>();
    const meta: MediaMeta = { title: 'Фильм', artist: 'Канал', artwork: 'cover.jpg' };

    const controls = installMediaSession(host, actions, debug);
    controls.setMeta(meta);
    controls.setShielded(true);
    expect(setMetadata).toHaveBeenLastCalledWith({ title: '⏳ Реклама — подождите' });

    fire('play');
    fire('pause');
    fire('seekto', 5);

    expect(actions.onPlay).not.toHaveBeenCalled();
    expect(actions.onPause).not.toHaveBeenCalled();
    expect(actions.onSeek).not.toHaveBeenCalled();
    expect(debug.mock.calls.map((call) => call[0])).toEqual([
      'ignored-by-shield: play',
      'ignored-by-shield: pause',
      'ignored-by-shield: seekto',
    ]);

    controls.setShielded(false);
    expect(setMetadata).toHaveBeenLastCalledWith(meta);
    fire('play');
    expect(actions.onPlay).toHaveBeenCalledTimes(1);
  });

  it('setMeta под щитом сохраняет метаданные, но не перезаписывает заголовок рекламы', () => {
    const { host, setMetadata } = makeHost();
    const controls = installMediaSession(host, makeActions(), vi.fn());
    const next: MediaMeta = { title: 'Следующий фильм' };

    controls.setShielded(true);
    controls.setMeta(next);
    expect(setMetadata).toHaveBeenCalledTimes(1);

    controls.setShielded(false);
    expect(setMetadata).toHaveBeenLastCalledWith(next);

    controls.setMeta(null);
    expect(setMetadata).toHaveBeenLastCalledWith(null);
    controls.setShielded(true);
    controls.setShielded(false);
    expect(setMetadata).toHaveBeenLastCalledWith(null);
  });
});

describe('browserMediaSession feature detection (§12.7)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('нет navigator.mediaSession: supported=false и вызовы безопасны', () => {
    vi.stubGlobal('navigator', {});
    const host = browserMediaSession();

    expect(host.supported).toBe(false);
    expect(() => {
      host.setMetadata({ title: 'Фильм' });
      host.setPlaybackState('playing');
      host.setHandler('play', () => undefined);
    }).not.toThrow();
  });

  it('mediaSession есть: метаданные, состояние и обёртки обработчиков', () => {
    class FakeMediaMetadata {
      constructor(readonly init: MediaMetadataInit) {}
    }
    const session = {
      metadata: null as MediaMetadata | null,
      playbackState: 'none' as 'none' | 'paused' | 'playing',
      setActionHandler: vi.fn<
        (action: string, handler: ((details: MediaSessionActionDetails) => void) | null) => void
      >(),
    };
    vi.stubGlobal('MediaMetadata', FakeMediaMetadata);
    vi.stubGlobal('navigator', { mediaSession: session });

    const host = browserMediaSession();
    expect(host.supported).toBe(true);

    host.setMetadata({ title: 'Фильм', artist: 'Канал', artwork: 'cover.jpg' });
    expect((session.metadata as unknown as FakeMediaMetadata).init).toEqual({
      title: 'Фильм',
      artist: 'Канал',
      artwork: [{ src: 'cover.jpg' }],
    });

    host.setPlaybackState('playing');
    expect(session.playbackState).toBe('playing');

    const play = vi.fn<(arg?: number | null) => void>();
    const seek = vi.fn<(sec: number | null) => void>();
    host.setHandler('play', play);
    host.setHandler('seekto', seek);
    host.setHandler('pause', null);

    const calls = session.setActionHandler.mock.calls;
    expect(calls.map((call) => call[0])).toEqual(['play', 'seekto', 'pause']);
    expect(calls[2]?.[1]).toBeNull();

    calls[0]?.[1]?.({ action: 'play' } as MediaSessionActionDetails);
    expect(play).toHaveBeenCalledWith(null);

    calls[1]?.[1]?.({ action: 'seekto', seekTime: 42 } as MediaSessionActionDetails);
    expect(seek).toHaveBeenCalledWith(42);
    calls[1]?.[1]?.({ action: 'seekto' } as MediaSessionActionDetails);
    expect(seek).toHaveBeenLastCalledWith(null);
  });
});
