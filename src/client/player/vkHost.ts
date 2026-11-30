import type { VkFrame, VkHost } from './vk';

/**
 * §9.1: real DOM transport; no sandbox, allow-list copied from the user's export.
 * [ASSUMPTION] no-referrer reproduces the direct-tab request, where VK accepted the same URL.
 */
export function browserVkHost(parent: HTMLElement): VkHost {
  let current: HTMLIFrameElement | null = null;
  return {
    create(): VkFrame {
      const frame = document.createElement('iframe');
      current = frame;
      frame.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock');
      frame.setAttribute('allowfullscreen', '');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      parent.appendChild(frame);
      return {
        get contentWindow() {
          return frame.contentWindow;
        },
        get src() {
          return frame.src;
        },
        set src(value: string) {
          frame.src = value;
        },
        onLoad(handler) {
          frame.addEventListener('load', handler);
          return () => frame.removeEventListener('load', handler);
        },
        remove() {
          frame.remove();
          if (current === frame) current = null;
        },
      };
    },
    listen(handler): () => void {
      const wrapped = (event: MessageEvent): void => {
        handler({ origin: event.origin, source: event.source, data: event.data });
      };
      window.addEventListener('message', wrapped);
      return () => window.removeEventListener('message', wrapped);
    },
    now: () => performance.timeOrigin + performance.now(),
  };
}
