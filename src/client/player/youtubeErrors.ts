/** §10.3: documented error codes → human phrases; no guessing. */
const MESSAGES: Record<number, string> = {
  100: 'Видео удалено или приватное',
  101: 'Автор запретил встраивание (возможно, возрастное)',
  150: 'Автор запретил встраивание (возможно, возрастное)',
  153: 'YouTube не принимает Referer — сообщите разработчику',
  5: 'YouTube споткнулся — попробуйте ещё раз',
};

/** Unknown codes stay silent in UI but are returned for the debug log. */
export function youtubeError(code: number): string | null {
  return MESSAGES[code] ?? null;
}
