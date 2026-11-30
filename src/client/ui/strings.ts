import type { MediaKind, SeatId } from '../../shared/protocol';

/** §20 №18: одна десятичная с запятой — «3.2» читается как «3,2». */
function seconds(sec: number): string {
  return sec.toFixed(1).replace('.', ',');
}

/** §20 №18 [ASSUMPTION]: падежи по окончанию; редкие имена оставляем как есть. */
const consonantEnd = /[бвгдзжйклмнпрстфхцчшщъ]$/;

function genitive(name: string): string {
  if (name.endsWith('ия')) return `${name.slice(0, -1)}и`;
  if (name.endsWith('а')) return `${name.slice(0, -1)}${'шжчщцкгх'.includes(name.at(-2) ?? '') ? 'и' : 'ы'}`;
  if (/[яь]$/.test(name)) return `${name.slice(0, -1)}и`;
  if (name.endsWith('й')) return `${name.slice(0, -1)}я`;
  return consonantEnd.test(name) ? `${name}а` : name;
}

function instrumental(name: string): string {
  if (name.endsWith('ия')) return `${name.slice(0, -1)}ей`;
  if (name.endsWith('а')) {
    return `${name.slice(0, -1)}${'шжчщц'.includes(name.at(-2) ?? '') ? 'ей' : 'ой'}`;
  }
  if (name.endsWith('я')) return `${name.slice(0, -1)}ей`;
  if (name.endsWith('ь')) return `${name}ю`;
  if (name.endsWith('й')) return `${name.slice(0, -1)}ем`;
  return consonantEnd.test(name) ? `${name}ом` : name;
}

/** §20 №11: русские формы для счётчиков сводки. */
function plural(n: number, one: string, few: string, many: string): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  const mod10 = n % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export const strings = {
  appName: 'Cinema for Two',
  createRoom: 'Создать комнату',
  joinRoom: 'Войти 💞',
  haveLink: 'У меня есть ссылка',
  pasteLink: 'Вставь ссылку',
  copyLink: 'Скопировать ссылку',
  rotateLink: 'Обновить ссылку',
  copied: 'Ссылка скопирована',
  yourName: 'Как тебя зовут?',
  yourColor: 'Твой цвет',
  waiting: 'Подключаемся…',
  connected: 'Вы вместе',
  reconnecting: 'Связь пропала, догоняем…',
  closed: 'Соединение закрыто',
  debug: 'Debug',
  seat: 'Место',
  roomSettings: 'Настройки комнаты',
  status: 'Статус',
  clock: 'Часы',
  fresh: 'свежие',
  stale: 'не свежие',
  serverTime: 'Время сервера',
  state: 'Состояние',
  events: 'События',
  debugEvents: 'Все события',
  debugSamples: 'Пробы',
  debugAdapter: 'Адаптер',
  debugSession: 'Сеанс начался',
  debugCancels: 'Отмены старта',
  debugStalled: 'задержка',
  debugRunning: 'идёт',
  debugNone: '—',
  debugConnection: 'Соединение',
  debugRoom: 'Комната',
  debugPlayer: 'Плеер',
  debugScenario: 'Сценарий',
  debugError: 'Ошибка',
  debugRoomId: 'Номер комнаты',
  debugTitle: 'Фильм',
  debugSource: 'Источник',
  debugDuration: 'Длительность',
  debugMediaId: 'ID фильма',
  debugPlayback: 'Воспроизведение',
  debugIntent: 'Намерение',
  debugPos: 'Позиция',
  debugAnchorAt: 'Привязка',
  debugRate: 'Скорость',
  debugEpoch: 'Эпоха',
  debugSeq: 'Порядок',
  debugUserSeq: 'Мой порядок',
  debugStartAt: 'Старт',
  debugEnded: 'Конец',
  debugHold: 'Удержание',
  debugSeats: 'Места',
  debugName: 'Имя',
  debugOnline: 'В сети',
  debugVisible: 'Виден',
  debugPip: 'PiP',
  debugTyping: 'Печатает',
  debugTz: 'Часовой пояс',
  debugOffset: 'Сдвиг',
  debugSamplesInWindow: 'Проб в окне',
  debugSelected: 'В выборке',
  debugLastSampleAt: 'Последняя проба',
  debugLocalPos: 'У меня',
  debugBuffered: 'Буфер вперёд',
  debugStatusText: 'Подпись',
  debugBlocked: 'Заблокирован',
  debugManual: 'Ручной режим',
  debugVkGate: 'Ворота VK',
  debugVkNotice: 'Плашка VK',
  debugTakeover: 'Захват места',
  debugEvicted: 'Вытеснен',
  debugIdlePrompt: 'Зовём обратно',
  debugCountdown: 'Отсчёт',
  debugResume: 'Возврат к',
  debugReaction: 'Реакция',
  debugProposal: 'Предложение',
  debugHint: 'Подсказка',
  debugLightsOut: 'Свет погас',
  debugRoute: 'Экран',
  debugColor: 'Цвет',
  debugWindow: 'Окно',
  debugTenMinutes: '10 мин',
  debugProbeWord: 'проб',
  debugNoSamples: 'За 10 мин проб не было — всё спокойно',
  debugYes: 'да',
  debugNo: 'нет',
  debugMs: 'мс',
  debugSec: 'с',
  noEvents: 'Пока тихо',
  badLink: 'Ссылка не похожа на приглашение',
  createFailed: 'Не получилось создать комнату',
  clipboardFailed: 'Не получилось скопировать — выдели ссылку вручную',
  reportCopyFailed: 'Не получилось скопировать — выдели отчёт вручную',
  reportTitle: 'Отчёт вечера',
  reportButton: 'Отчёт',
  reportCopy: 'Скопировать отчёт',
  reportHealth: 'Здоровье вечера',
  healthGreen: 'Спокойно',
  healthYellow: 'Были неровности',
  healthRed: 'Было тяжело',
  logoShort: 'cft',
  linkHint: 'Отправь ссылку второй половинке',
  homeHint: 'Один фильм, два устройства, вечер вдвоём',
  idleQuestion: 'Ты ещё здесь?',
  idleAnswer: 'Я здесь',
  stage: 'Фильм',
  controls: 'Управление',
  play: 'Воспроизвести',
  pause: 'Пауза',
  seek: 'Позиция в фильме',
  syncNow: 'Синхронизировать сейчас',
  syncShort: 'Синхро',
  /** §20 №12: вернуться на 15 с назад. */
  watchAgain: () => '↺ Ещё раз',
  ytAd: 'У меня реклама',
  pip: 'Картинка в картинке',
  manualMode: 'Ручной режим',
  /** Паузу и перемотку задаёт один зритель; второй следует автоматически. */
  followHost: (name: string) => `Паузу ставит ${name}. Вы синхронизируетесь автоматически`,
  unblock: 'Нажми ▶, чтобы продолжить',
  seatTakenHint: 'Кажется, это ты — просто с другого устройства',
  takeMine: 'Это я, забрать место',
  seatsFullHint: 'Оба места заняты. Выбери, какое забрать',
  takeSeatA: 'Забрать место A',
  takeSeatB: 'Забрать место B',
  evictedAt: (time: string) => `Место забрали в ${time}`,
  returnSeat: 'Вернуть',
  vkAdTitle: 'Похоже, реклама',
  vkAdHint: 'Фильм остановился, хотя ты не нажимал паузу. Подскажи, что видишь, — подождём вместе.',
  vkAdYes: 'У меня реклама',
  vkAdNo: 'Это не реклама, я сам',
  vkUnavailableError: 'Видео недоступно.',
  vkOpen: 'Открыть в VK',
  chat: 'Чат',
  chatOpen: 'Открыть чат',
  chatClose: 'Свернуть чат',
  chatEmpty: 'Сообщений нет',
  chatEmptyHint: 'Напишите первое сообщение в комнате.',
  chatPlaceholder: 'Напиши паре…',
  chatSend: 'Отправить',
  chatSealed: 'Сейчас не получится написать — попробуй чуть позже',
  chatDown: 'К последним ↓',
  reactions: 'Реакции',
  reactionLaugh: '😂',
  reactionHeart: '❤️',
  reactionHeartEyes: '😍',
  reactLaughLabel: 'Посмеяться',
  reactPulseLabel: 'Сердце',
  reactLoveLabel: 'Очень нравится',
  reactionFrom: (emoji: string) => `Реакция ${emoji}`,
  holdQuestion: 'Ой, секунду…',
  holdCoffee: '☕',
  holdToilet: '🚽',
  holdCall: '📞',
  holdPopcorn: '🍿',
  holdAction: (emoji: string) => `Пауза: ${emoji}`,
  holdPlate: (emoji: string) => `⏳ ${emoji} — пауза`,
  /** §20 №9: общая реакция пары; таймкод — маленькой подписью. */
  togetherLabel: (emoji: string, pos: string) => ({
    title: `Вы оба ${emoji}`,
    time: `на ${pos}`,
  }),
  countdownLabel: 'Отсчёт',
  proposalAsk: (pos: string) => `Вернуться на ${pos}?`,
  proposalYes: 'Да',
  proposalNo: 'Нет',
  resumeAsk: (pos: string) => `Остановились на ${pos} — продолжить или сначала?`,
  /** §2.2: почти досмотренное видео — предлагаем начать заново. */
  resumeWatched: (date?: string) =>
    date
      ? `Вы уже смотрели ${date} — смотреть заново?`
      : 'Вы уже смотрели это — смотреть заново?',
  resumeContinue: 'Продолжить',
  resumeRestart: 'Сначала',
  /** §20 №11: только счётчики и таймкоды — без текстов чата. */
  recapLine: (common: string | null, self: string | null, other: string | null, name: string) =>
    [
      common === null ? null : `Вы вместе были на ${common}`,
      self === null ? null : `ты на ${self}`,
      other === null ? null : `${name} на ${other}`,
    ]
      .filter((part): part is string => part !== null)
      .join(', '),
  recapMissed: (chatCount: number, reactCount: number) =>
    `Пропустила: ${chatCount} ${plural(chatCount, 'сообщение', 'сообщения', 'сообщений')}, ${reactCount} ${plural(reactCount, 'реакция', 'реакции', 'реакций')}`,
  recapHot: (emoji: string, count: number, pos: string) => `${emoji} ${count} на ${pos}`,
  recapToPartner: (name: string) => `К ${name}`,
  recapBringPartner: (name: string) => `Вернуть ${name} к общему`,
  /** §20 №10: финал на двоих — оценки раскрываются одновременно. */
  finaleTitle: 'Финал на двоих',
  finaleRateLabel: (emoji: '😍' | '🙂' | '😐') =>
    ({ '😍': 'Очень понравилось', '🙂': 'Понравилось', '😐': 'Так себе' })[emoji],
  finaleSkip: 'Пропустить',
  finaleSent: 'Оценка отправлена, ждём партнёра',
  finaleYou: 'Ты',
  finaleSkipped: (name: string) => `${name} пропустил`,
  finaleWaiting: (name: string) => `Ждём ${name}…`,
  statusOffline: 'не в сети',
  statusTelegram: 'в Telegram',
  statusTyping: 'печатает',
  statusBuffering: 'буферизация',
  statusAd: 'реклама',
  statusAway: 'отошла',
  statusOnline: 'онлайн',
  /** §20 №15: время партнёра рядом с его статусом. */
  partnerTime: (name: string, time: string) => `у ${name} ${time}`,
  /** §20 №3: очередь на вечер. */
  queue: 'Очередь на вечер',
  queueToggle: (count: number) => `Очередь · ${count}`,
  queueClose: 'Готово',
  queuePlaceholder: 'Вставь ссылку на фильм…',
  queueWatch: 'Смотреть',
  queueAdd: 'В очередь',
  queueUp: 'Поднять',
  queueDown: 'Опустить',
  queueItemLabel: (title: string, mine: boolean) => `${title} — ${mine ? 'ты' : 'партнёр'}`,
  queueEnded: 'Фильм окончен',
  /** §20 №6: «Свет погас» — подписи для одной кнопки-переключателя. */
  lightsOff: 'Погасить свет',
  lightsOn: 'Включить свет',
  /** §20 №13: подсказки называют партнёра, без кодов и чисел. */
  hintSignal: (name: string) => `У ${name} слабый сигнал`,
  hintAd: (name: string) => `Часики рекламы у ${name}. Продолжить без ${name}?`,
  hintContinue: (name: string) => `Продолжить без ${name}`,
  hintSettings: 'Настройки плеера',
  hintDismiss: 'Не показывать',
  /** §20 №17: moments-капсула — имя, эмодзи и таймкод в одной тихой фразе. */
  capsuleLabel: (name: string, emoji: string, pos: string) => `${name} оставила ${emoji} на ${pos}`,
  /** §20 №18: тихие объяснения в строке статуса, вместо кодов ошибок. */
  explainAd: (name: string) => `${name} на рекламе`,
  explainBuffer: (name: string, sec: number) => `У ${genitive(name)} буфер ${seconds(sec)} с`,
  explainAway: (name: string) => `${name} свернула приложение`,
  explainLink: (name: string) => `Связь с ${instrumental(name)} нестабильна`,
  explainSelf: () => 'У тебя слабый сигнал',
  driftMark: (name: string, sec: number) => `${name} впереди на ${seconds(sec)} с`,
  /** Первый пакет шторок: комната и источник видео. */
  roomSheetTitle: 'Новая комната',
  roomSheetClose: 'Закрыть',
  roomSheetCloseIcon: '×',
  roomSheetSettings: 'Параметры комнаты',
  roomSheetNamePlaceholder: 'Аня',
  roomUseLink: 'Войти по ссылке',
  videoSheetTitle: 'Что смотрим?',
  sourcePickerLabel: 'Откуда видео?',
  sourceVkTitle: 'VK Видео',
  sourceVkSubtitle: 'VK Видео и клипы',
  sourceVkIcon: 'VK',
  sourceLocalTitle: 'Локальный файл',
  sourceLocalSubtitle: 'Видео с устройства',
  sourceLocalIcon: '▤',
  videoLinkLabel: 'Ссылка на видео',
  videoLinkPlaceholder: 'https://...',
  videoSubmit: 'Показать видео',
  videoSubmitIcon: '→',
  videoLinkHint: 'VK, YouTube или прямая ссылка на видео',
  videoPreviewHint: 'Вставь ссылку — покажем, что нашлось',
  videoPreviewIcon: '▶',
  videoChoose: 'Выбрать это видео',
  videoFileLabel: 'Видео с устройства',
  videoSourceLabel: (kind: MediaKind): string =>
    ({ vk: 'VK Видео', youtube: 'YouTube', url: 'Ссылка на видео', local: 'Локальный файл' })[kind],
  /** Второй пакет редизайна: шапка комнаты, настройки, полоса фильма. */
  roomTopBack: 'Назад',
  roomTopBackIcon: '←',
  roomTopSeats: 'Участники',
  roomTopSeatsIcon: '◍',
  roomTopSettingsIcon: '⚙',
  roomTopDebugIcon: 'ⓘ',
  roomTopSeparator: '•',
  roomTopSynced: 'Синх',
  roomTopSyncing: 'догоняем…',
  roomSettingsTitle: 'Настройки комнаты',
  roomSettingsInvite: 'Ссылка-приглашение',
  roomSettingsCopy: 'Скопировать',
  roomSettingsRotate: 'Обновить',
  roomSettingsSeat: 'Твоё место',
  roomSettingsSeatLabel: (id: SeatId) => `Место ${id}`,
  roomSettingsManualOn: 'Включено',
  roomSettingsManualOff: 'Выключено',
  roomSettingsPickVideo: 'Выбрать видео',
  infoStripOpen: 'Сменить видео',
  infoStripRoom: (id: string) => `# ${id}`,
  infoStripSource: (label: string) => `▶ ${label}`,
  infoStripQueue: 'Очередь',
  infoStripPlaceholder: '▤',
  stageLoading: 'Подготавливаем видео...',
  stageFullscreen: 'На весь экран',
  stageFullscreenIcon: '⛶',
  stagePipIcon: '▣',
  /** Встроенный браузер VK: навигация по своим адресам, без фейкового прогресса. */
  vkBrowserBack: 'Назад',
  vkBrowserForward: 'Вперёд',
  vkBrowserReload: 'Обновить',
  vkBrowserBackIcon: '←',
  vkBrowserForwardIcon: '→',
  vkBrowserReloadIcon: '⟳',
  vkBrowserAddress: 'Ссылка на видео VK',
  vkBrowserFrame: 'Плеер VK Видео',
  vkBrowserHint: 'Вставь ссылку на видео VK — откроем плеер здесь',
  vkBrowserBadLink: 'Не понял ссылку: нужно vkvideo.ru/video-… или код «Поделиться»',
  vkBrowserTimeout: 'VK не ответил — попробуй обновить',
  vkBrowserNote: 'Назад и вперёд — по адресам, открытым здесь.',
  vkBrowserLoading: 'Загружаем…',
} as const;

/** §20 №1: живые статусы у аватарки. */
export type StatusKind =
  | 'offline'
  | 'telegram'
  | 'buffering'
  | 'ad'
  | 'typing'
  | 'away'
  | 'online';

const statusLabels: Record<StatusKind, string> = {
  offline: strings.statusOffline,
  telegram: strings.statusTelegram,
  typing: strings.statusTyping,
  buffering: strings.statusBuffering,
  ad: strings.statusAd,
  away: strings.statusAway,
  online: strings.statusOnline,
};

export function statusLabel(status: StatusKind): string {
  return statusLabels[status];
}
