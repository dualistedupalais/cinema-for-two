/**
 * §9.2(6)/vk-protocol §4.5: `ended` does not exist; VK starts the next video
 * itself. A foreign `videoId` means AUTO_NEXT, except during the 500 ms grace
 * after our own `cmd.load` (the expected id may not be set yet). Pure.
 */
export const AUTO_NEXT_GRACE_MS = 500;

export interface VkExpectedVideo {
  videoId: string | null;
  /** Client-local ms when our iframe was loaded; null = no load issued yet. */
  loadAt: number | null;
}

export const NO_EXPECTED_VIDEO: VkExpectedVideo = Object.freeze({ videoId: null, loadAt: null });

export function expectVideo(videoId: string, now: number): VkExpectedVideo {
  return { videoId, loadAt: now };
}

export function isAutoNext(expected: VkExpectedVideo, incoming: string | null, now: number): boolean {
  if (!incoming || !expected.videoId || incoming === expected.videoId) return false;
  if (expected.loadAt === null) return true;
  return now - expected.loadAt >= AUTO_NEXT_GRACE_MS;
}
