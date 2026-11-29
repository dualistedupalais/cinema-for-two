/**
 * Clean navigation stack for the in-app VK browser: the cross-origin iframe
 * hides its own URL and history, so we only track addresses we opened ourselves.
 * Pure: no DOM, no clock, no mutation of the input state.
 */

export interface VkEntry {
  /** Frameable `video_ext.php` URL. */
  url: string;
  /** Address shown to the human (the link they pasted). */
  label: string;
}

export interface VkNavState {
  readonly entries: readonly VkEntry[];
  readonly index: number;
}

export function emptyVkNav(): VkNavState {
  return { entries: [], index: -1 };
}

export function currentVkNav(state: VkNavState): VkEntry | null {
  return state.entries[state.index] ?? null;
}

export function canBackVkNav(state: VkNavState): boolean {
  return state.index > 0 && state.index < state.entries.length;
}

export function canForwardVkNav(state: VkNavState): boolean {
  return state.index >= 0 && state.index < state.entries.length - 1;
}

export function pushVkNav(state: VkNavState, entry: VkEntry): VkNavState {
  const entries = [...state.entries.slice(0, state.index + 1), entry];
  return { entries, index: entries.length - 1 };
}

export function backVkNav(state: VkNavState): VkNavState {
  return canBackVkNav(state) ? { ...state, index: state.index - 1 } : state;
}

export function forwardVkNav(state: VkNavState): VkNavState {
  return canForwardVkNav(state) ? { ...state, index: state.index + 1 } : state;
}
