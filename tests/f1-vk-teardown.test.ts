import { afterEach, describe, expect, it, vi } from 'vitest';
import { VkAdapter, type VkFrame, type VkHost } from '../src/client/player/vk';
import { VK_ORIGIN } from '../src/client/player/vkProtocol';
import type { Media } from '../src/shared/protocol';

type MsgHandler = (event: { origin: string; source: unknown; data: unknown }) => void;

class FakeFrame implements VkFrame {
  contentWindow = { postMessage: vi.fn<(message: unknown, targetOrigin: string) => void>() };
  src = '';
  removed = false;
  onLoad(): () => void { return () => {}; }
  remove(): void { this.removed = true; }
}

function makeHost(): { host: VkHost; frame: FakeFrame; emit: (data: unknown) => void } {
  let handler: MsgHandler | null = null;
  const frame = new FakeFrame();
  const host: VkHost = {
    create: () => frame,
    listen: (h) => { handler = h; return () => { handler = null; }; },
    now: () => 0,
  };
  return { host, frame, emit: (data) => handler?.({ origin: VK_ORIGIN, source: frame.contentWindow, data }) };
}

const vkMedia: Media = {
  id: 'm-vk', kind: 'vk', title: 'vk', duration: 10,
  source: { kind: 'vk', oid: '-1', videoId: '2', embedUrl: 'https://vkvideo.ru/video_ext.php?oid=-1&id=2' },
};

const INITED = { event: 'inited', time: 0, duration: 10, state: 'unstarted', videoId: '-1_2' };
const PAUSED = { event: 'paused', time: 3, duration: 10, state: 'paused', videoId: '-1_2' };

afterEach(() => vi.useRealTimers());

describe('F1 VkAdapter teardownFrame (event pipe survives reload)', () => {
  it('message after await load() reaches a handler registered BEFORE load', async () => {
    vi.useFakeTimers();
    const { host, emit } = makeHost();
    const adapter = new VkAdapter(host);
    const events: string[] = [];
    adapter.onEvent((e) => events.push(e.type)); // playerBridge registers once, then load() runs
    const p = adapter.load(vkMedia, 0, new AbortController().signal);
    emit(INITED);
    await p;
    emit(PAUSED);
    expect(events).toContain('pause');
  });

  it('reload via load() keeps the registered handler alive', async () => {
    vi.useFakeTimers();
    const { host, emit } = makeHost();
    const adapter = new VkAdapter(host);
    const events: string[] = [];
    adapter.onEvent((e) => events.push(e.type));
    const p1 = adapter.load(vkMedia, 0, new AbortController().signal);
    emit(INITED);
    await p1;
    const p2 = adapter.load(vkMedia, 0, new AbortController().signal);
    emit(INITED);
    await p2;
    emit(PAUSED);
    expect(events).toContain('pause');
  });

  it('after destroy() the handler is reset', async () => {
    vi.useFakeTimers();
    const { host, emit } = makeHost();
    const adapter = new VkAdapter(host);
    const events: string[] = [];
    adapter.onEvent((e) => events.push(e.type));
    const p = adapter.load(vkMedia, 0, new AbortController().signal);
    emit(INITED);
    await p;
    adapter.destroy();
    emit(PAUSED);
    expect(events).not.toContain('pause');
  });
});
