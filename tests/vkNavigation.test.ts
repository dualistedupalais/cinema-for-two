import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  backVkNav,
  canBackVkNav,
  canForwardVkNav,
  currentVkNav,
  emptyVkNav,
  forwardVkNav,
  pushVkNav,
  type VkEntry,
  type VkNavState,
} from '../src/client/app/vkNavigation';

const entry = (id: number): VkEntry => ({
  url: `https://vkvideo.ru/video_ext.php?oid=-1&id=${id}&hd=2&js_api=1&t=0`,
  label: `https://vk.com/video-1_${id}`,
});
const a = Object.freeze(entry(1));
const b = Object.freeze(entry(2));
const c = Object.freeze(entry(3));
const d = Object.freeze(entry(4));

function navigation(entries: readonly VkEntry[], index: number): VkNavState {
  return Object.freeze({ entries: Object.freeze([...entries]), index });
}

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

describe('vkNavigation — чистый стек встроенного браузера VK', () => {
  it('1: emptyVkNav() → пустой entries и index -1', () => {
    expect(emptyVkNav()).toEqual({ entries: [], index: -1 });
  });

  it('2: emptyVkNav() возвращает свежий state и массив', () => {
    const one = emptyVkNav();
    const two = emptyVkNav();
    expect(one).not.toBe(two);
    expect(one.entries).not.toBe(two.entries);
  });

  it('3: currentVkNav() пустого стека → null', () => {
    expect(currentVkNav(emptyVkNav())).toBeNull();
  });

  it('4: currentVkNav() возвращает сам entry по индексу', () => {
    expect(currentVkNav(navigation([a, b, c], 1))).toBe(b);
  });

  it('5: currentVkNav() вне границ → null', () => {
    expect(currentVkNav(navigation([a, b], -1))).toBeNull();
    expect(currentVkNav(navigation([a, b], -2))).toBeNull();
    expect(currentVkNav(navigation([a, b], 2))).toBeNull();
    expect(currentVkNav(navigation([a, b], 9))).toBeNull();
  });

  it('6: canBack — только index > 0', () => {
    expect(canBackVkNav(emptyVkNav())).toBe(false);
    expect(canBackVkNav(navigation([a], 0))).toBe(false);
    expect(canBackVkNav(navigation([a, b], 1))).toBe(true);
  });

  it('7: canForward — только 0 <= index < length-1', () => {
    expect(canForwardVkNav(emptyVkNav())).toBe(false);
    expect(canForwardVkNav(navigation([a], 0))).toBe(false);
    expect(canForwardVkNav(navigation([a, b], 0))).toBe(true);
    expect(canForwardVkNav(navigation([a, b], 1))).toBe(false);
  });

  it('8: push в пустой стек → один entry, index 0', () => {
    const next = pushVkNav(emptyVkNav(), a);
    expect(next).toEqual({ entries: [a], index: 0 });
    expect(currentVkNav(next)).toBe(a);
  });

  it('9: push в конец добавляет entry, не обрезая историю', () => {
    const next = pushVkNav(navigation([a, b], 1), c);
    expect(next).toEqual({ entries: [a, b, c], index: 2 });
    expect(currentVkNav(next)).toBe(c);
  });

  it('10: push из середины обрезает forward', () => {
    const next = pushVkNav(navigation([a, b, c], 1), d);
    expect(next).toEqual({ entries: [a, b, d], index: 2 });
    expect(currentVkNav(next)).toBe(d);
  });

  it('11: push не мутирует замороженный state, entries и entry', () => {
    const state = navigation([a, b, c], 1);
    const before = JSON.stringify(state);
    const next = pushVkNav(state, d);
    expect(JSON.stringify(state)).toBe(before);
    expect(state.index).toBe(1);
    expect(next).not.toBe(state);
    expect(next.entries).not.toBe(state.entries);
  });

  it('12: back из середины → index-1, массив entries тот же', () => {
    const state = navigation([a, b, c], 2);
    const next = backVkNav(state);
    expect(next).toEqual({ entries: [a, b, c], index: 1 });
    expect(next.entries).toBe(state.entries);
    expect(currentVkNav(next)).toBe(b);
  });

  it('13: back на index 0 возвращает тот же state', () => {
    const state = navigation([a, b], 0);
    expect(backVkNav(state)).toBe(state);
  });

  it('14: back на пустом стеке возвращает тот же state', () => {
    const state = emptyVkNav();
    expect(backVkNav(state)).toBe(state);
  });

  it('15: forward из начала → index+1, массив entries тот же', () => {
    const state = navigation([a, b, c], 0);
    const next = forwardVkNav(state);
    expect(next).toEqual({ entries: [a, b, c], index: 1 });
    expect(next.entries).toBe(state.entries);
    expect(currentVkNav(next)).toBe(b);
  });

  it('16: forward на последнем entry возвращает тот же state', () => {
    const state = navigation([a, b], 1);
    expect(forwardVkNav(state)).toBe(state);
  });

  it('17: forward на пустом стеке возвращает тот же state', () => {
    const state = emptyVkNav();
    expect(forwardVkNav(state)).toBe(state);
  });

  it('18: отрицательный index вне границ — переходы возвращают тот же state', () => {
    for (const index of [-2, -9]) {
      const state = navigation([a, b], index);
      expect(canBackVkNav(state)).toBe(false);
      expect(canForwardVkNav(state)).toBe(false);
      expect(backVkNav(state)).toBe(state);
      expect(forwardVkNav(state)).toBe(state);
    }
  });

  it('19: index >= entries.length — переходы возвращают тот же state', () => {
    for (const index of [2, 3]) {
      const state = navigation([a, b], index);
      expect(canBackVkNav(state)).toBe(false);
      expect(canForwardVkNav(state)).toBe(false);
      expect(backVkNav(state)).toBe(state);
      expect(forwardVkNav(state)).toBe(state);
    }
  });

  it('20: детерминизм и чистота — без Date.now/fetch/DOM', () => {
    const now = vi.spyOn(Date, 'now');
    forbidImpureApis();
    const start = navigation([a, b], 0);
    const expected = { entries: [a, b], index: 1 };
    for (let i = 0; i < 50; i += 1) {
      expect(forwardVkNav(start)).toEqual(expected);
      expect(backVkNav(start)).toBe(start);
      expect(pushVkNav(start, c)).toEqual({ entries: [a, c], index: 1 });
    }
    expect(start.index).toBe(0);
    expect(now).not.toHaveBeenCalled();
  });
});
