import type { VkFrame, VkHost } from './vk';

/** §9.1: real DOM transport; no sandbox, allow-list exactly as documented. */
export function browserVkHost(parent: HTMLElement): VkHost {
  let current: HTMLIFrameElement | null = null;
  return {
    create(): VkFrame {
      current = document.createElement('iframe');
      current.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; picture-in-picture');
      parent.appendChild(current);
      return {
        get contentWindow() {
          return current?.contentWindow ?? null;
        },
        get src() {
          return current?.src ?? '';
        },
        set src(value: string) {
          if (current) current.src = value;
        },
        remove() {
          current?.remove();
          current = null;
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
