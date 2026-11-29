import type { ErrorCode } from '../../shared/protocol';

/** §3.4: quota always explains the cause and the UTC reset time, not an empty error. */
export const QUOTA_HUMAN = 'Лимит Cloudflare на сегодня исчерпан, сброс в 00:00 UTC';
/** §20.2: omnibox rejected a paste; no hidden retry and no invented API. */
export const BAD_MEDIA_LINK = 'Не понял ссылку — вставь VK, YouTube или прямое видео';

/** §3.4/§5.3: server text is kept for other codes; quota text is fixed by spec. */
export function humanError(code: ErrorCode, human: string): string {
  return code === 'quota' ? QUOTA_HUMAN : human;
}
