export const ru = {
	appName: 'Watchin',
	createRoom: 'Создать комнату',
	join: 'Присоединиться',
	joinRoom: 'Присоединиться к комнате',
	home: {
		joinFieldLabel: 'Код комнаты',
		joinFieldAction: 'Войти в комнату',
		recentRooms: 'Ваши комнаты',
		recentRoom: 'Комната',
		recentLabel: 'Недавно',
		removeRecentRoom: 'Убрать комнату из списка',
		changeName: 'Сменить имя',
		roomsLoading: 'Загружаем комнаты…',
		roomsLoadError: 'Не удалось загрузить комнаты.'
	},
	room: {
		newHeading: 'Новая комната',
		close: 'Закрыть',
		back: 'Назад',
		sourceSection: 'Источник видео',
		sources: {
			youtube: { title: 'YouTube', hint: 'Видео и трансляции' },
			vk: { title: 'VK Видео', hint: 'Открыть по ссылке' },
			file: { title: 'Загрузить файл', hint: 'MP4 с вашего устройства' }
		},
		sourceNames: {
			youtube: 'YouTube',
			vk: 'VK Видео',
			localMp4: 'Локальный MP4',
			localMp4Label: 'Файл'
		},
		roomFullDetail: 'В этой комнате уже максимум участников (10).',
		fileChosen: 'Файл выбран',
		sourceIntro: 'Вставьте ссылку на ролик — он откроется в комнате.',
		linkLabel: 'Ссылка на видео',
		openInRoom: 'Открыть в комнате',
		nicknameLabel: 'Имя',
		/** Name for a creator who skipped the name field (design.md §5.02). */
		guestFallback: 'Гость',
		joinHeading: 'Присоединиться к комнате',
		joinIntro: 'Введите ник, чтобы войти в комнату. Видео начнётся с текущей позиции.',
		nicknamePlaceholder: 'Имя',
		createSubmit: 'Создать комнату',
		joinSubmit: 'Присоединиться',
		creating: 'Создаём комнату…',
		joining: 'Подключаемся…',
		roomFallbackTitle: 'Комната',
		hostBadge: 'Хост',
		participants: 'Участники',
		online: 'в сети',
		offline: 'не в сети',
		/** Offline participants: coarse relative time since the last heartbeat (D5). */
		lastSeen: {
			justNow: 'был(а) в сети только что',
			minutes: 'был(а) в сети {n} мин назад',
			hours: 'был(а) в сети {n} ч назад',
			days: 'был(а) в сети {n} дн назад'
		},
		chat: {
			heading: 'Чат',
			empty: 'Сообщений пока нет',
			inputLabel: 'Сообщение',
			placeholder: 'Сообщение',
			send: 'Отправить',
			errors: {
				empty: 'Введите сообщение.',
				tooLong: 'Сообщение длиннее 500 символов.',
				rateLimited: 'Слишком часто. Подождите пару секунд.',
				sendFailed: 'Не удалось отправить сообщение. Попробуйте ещё раз.'
			},
			/** Local notices derived from presence/host changes; never sent over the wire. */
			system: {
				joined: (nickname: string) => `${nickname} вошёл в комнату`,
				left: (nickname: string) => `${nickname} вышел из комнаты`,
				hostChanged: (nickname: string) => `Управление передано: ${nickname}`
			},
			typing: (nickname: string) => `${nickname} печатает…`,
			newMessages: (count: number) => {
				const mod10 = count % 10;
				const mod100 = count % 100;
				if (mod10 === 1 && mod100 !== 11) return `${count} новое сообщение`;
				if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14))
					return `${count} новых сообщения`;
				return `${count} новых сообщений`;
			},
			scrollToBottom: 'К новым сообщениям'
		},
		copyLink: 'Копировать ссылку',
		copiedLink: 'Ссылка скопирована',
		roomCode: 'Код комнаты',
		copyCode: 'Скопировать код',
		copiedCode: 'Код скопирован',
		copyCodeFailed: 'Не удалось скопировать код.',
		copyFailed: 'Не удалось скопировать ссылку.',
		leave: 'Выйти из комнаты',
		roomMenu: 'Меню комнаты',
		queue: 'Очередь',
		queuePanel: {
			/** Placeholder for a source whose adapter is not released yet. */
			soon: 'Скоро',
			chooseMp4: 'Выбрать MP4',
			fileStaysLocal: 'Файл остаётся на вашем устройстве',
			play: 'Включить в комнате',
			publishFailed: 'Не удалось включить видео в комнате. Попробуйте ещё раз.'
		},
		queueHeading: 'Видео и очередь',
		addVideo: 'Добавить видео',
		queueAdd: 'В очередь',
		queueNow: 'СЕЙЧАС',
		queueNext: 'СЛЕДУЮЩЕЕ',
		queueEmpty: 'Очередь пустая. Добавьте видео, чтобы смотреть дальше без паузы.',
		queueRemove: 'Удалить из очереди',
		queueMove: 'Перетащить',
		participantsHeading: 'Участники',
		inRoom: 'в комнате',
		chatOpen: 'Чат',
		homeFallbackTitle: 'На главную',
		transferHostTitle: 'Передать управление',
		transferHostConfirm: 'Передать управление комнатой этому участнику?',
		cancel: 'Отмена',
		transfer: 'Передать',
		closeRoom: 'Завершить комнату',
		closeRoomTitle: 'Завершить комнату',
		closeRoomConfirm: 'Комната закроется для обоих участников. Продолжить?',
		closeRoomFailed: 'Не удалось завершить комнату. Попробуйте ещё раз.',
		invalidLink: 'Неверный код. Введите 4 буквы кода комнаты.',
		tabLock: {
			title: 'Комната уже открыта в другой вкладке',
			detail: 'Продолжите здесь — в другой вкладке комната закроется.',
			continueHere: 'Продолжить здесь',
			transferredTitle: 'Сессия перенесена в другую вкладку',
			transferredDetail: 'Комната продолжается в другой вкладке этого браузера.'
		},
		status: {
			idle: 'Ожидание участников',
			joining: 'Вход в комнату…',
			syncing: 'Синхронизируется',
			online: 'В сети',
			reconnecting: 'Переподключение…',
			closed: 'Комната закрыта'
		},
		errors: {
			nicknameEmpty: 'Введите имя.',
			nicknameTooLong: 'Имя длиннее 32 символов.',
			nicknameInvalid: 'В имени есть недопустимые символы.',
			invalidRoomCode: 'Неверный код',
			roomNotFound: 'Комната не найдена',
			roomNotFoundDetail: 'Комната живёт 1 час после последней активности.',
			roomFull: 'В комнате уже максимум участников.',
			tooManyRooms: 'У вас уже 10 открытых комнат.',
			invalidInput: 'Проверьте поля формы.',
			connection: 'Не удалось подключиться. Проверьте сеть и попробуйте снова.',
			authRateLimited: 'Сервис перегружен. Подождите немного и попробуйте снова.',
			authDisabled: 'Вход временно недоступен. Попробуйте позже.',
			snapshot: 'Не удалось получить состояние комнаты. Пробуем ещё раз…',
			player: 'Ошибка плеера.',
			unknown: 'Что-то пошло не так. Попробуйте ещё раз.'
		},
		notices: {
			notHost: 'Управляет хост.',
			playBlocked: 'Нажмите, чтобы продолжить воспроизведение.',
			commandFailed: 'Команда не применилась. Попробуйте ещё раз.',
			versionConflict: 'Состояние комнаты изменилось. Применено последнее.',
			playerError: 'Плеер сообщил об ошибке.',
			roomClosed: 'Комната закрыта.'
		}
	},
	player: {
		unsupportedFile: 'Поддерживается только MP4 (H.264 + AAC).',
		conversionHint:
			'Сконвертируйте файл: ffmpeg -i input -c:v libx264 -c:a aac -movflags +faststart output.mp4',
		fileRequired: 'Выберите MP4-файл.',
		emptyFile: 'Файл пустой.',
		invalidMedia: 'Не удалось прочитать видеофайл. Проверьте, что это MP4 (H.264 + AAC).',
		mediaError: 'Ошибка воспроизведения видео.',
		retry: 'Повторить',
		openSource: 'Открыть источник',
		chooseAnotherSource: 'Выбрать другое видео',
		invalidSource: 'Адаптер локального MP4 принимает только source.type = local_mp4.',
		loadSuperseded: 'Загрузка видео была заменена другой.',
		autoplayBlocked: 'Нажмите, чтобы продолжить.',
		youtubeInvalidSource: 'YouTube-адаптер принимает только source.type = youtube.',
		youtubeInvalidId: 'Некорректная ссылка YouTube.',
		youtubeEmbedForbidden:
			'Автор видео запретил встраивание. Откройте видео на YouTube или выберите другое.',
		youtubeNotFound: 'Видео не найдено или оно приватное.',
		youtubeConfigError:
			'YouTube не может воспроизвести видео из-за настроек встраивания. Попробуйте позже или откройте видео на YouTube.',
		youtubePlaybackError: 'Ошибка воспроизведения YouTube.',
		youtubeLoadFailed: 'Не удалось загрузить YouTube-плеер. Проверьте подключение к сети.',
		youtubeLiveUnsupported: 'Прямые трансляции YouTube не поддерживаются.',
		vkInvalidSource: 'VK-адаптер принимает только source.type = vk.',
		vkScriptFailed: 'Не удалось загрузить VK-плеер. Проверьте подключение к сети.',
		vkInitTimeout:
			'VK-плеер не запустился. В Firefox и Safari виджет VK может блокироваться защитой от трекинга — откройте сайт в Chrome или Edge.',
		vkPlaybackError: 'Ошибка воспроизведения VK Видео.',
		vkLiveUnsupported: 'Прямые трансляции VK не поддерживаются.',
		vkFeatureDisabled: 'Источник VK Видео отключён (PUBLIC_FEATURE_VK).',
		vkEmbedTitle: 'VK Видео',
		stageLabel: 'Плеер комнаты',
		noSource: 'Источник не выбран.',
		status: {
			idle: 'Ожидание участников',
			loading: 'Загрузка видео…',
			ready: 'Готово',
			playing: 'Воспроизведение',
			paused: 'Пауза',
			buffering: 'Буферизация…',
			ad: 'Реклама',
			ended: 'Видео закончилось',
			error: 'Ошибка плеера',
			catching_up: 'Догоняет…'
		},
		play: 'Воспроизвести',
		pause: 'Пауза',
		seek: 'Позиция',
		progress: 'Прогресс просмотра',
		seekBack: 'Назад на 10 секунд',
		seekForward: 'Вперёд на 10 секунд',
		volume: 'Громкость',
		mute: 'Выключить звук',
		unmute: 'Включить звук',
		fullscreen: 'На весь экран',
		fullscreenUnavailableYoutubeIos:
			'На iPhone YouTube работает только во встроенном плеере YouTube',
		fullscreenUnavailableEmbedIos:
			'На iPhone полноэкранный режим этого встроенного плеера недоступен из приложения',
		fullscreenUnavailableVkIos: 'На iPhone полноэкранный режим VK-видео недоступен из приложения',
		pip: 'Картинка в картинке',
		pipExit: 'Выключить картинку в картинке',
		exitFullscreen: 'Выйти из полноэкранного режима',
		durationUnknown: '—:—',
		urlInvalid: 'Не удалось распознать ссылку. Поддерживаются YouTube и VK Видео.',
		chooseLocalFile: 'Выбрать MP4-файл',
		chooseLocalFileToPublish: 'Выберите MP4-файл, чтобы включить его в комнате.',
		fileStaysLocal: 'Файл не загружается на сервер — он остаётся у вас в браузере.',
		fileStatus: {
			none: 'Файл не выбран.',
			hashing: 'Считаем отпечаток файла…',
			mismatch: 'Файл не совпадает с источником комнаты.',
			loading: 'Загружаем файл в плеер…',
			ready: 'Файл загружен.',
			error: 'Не удалось открыть файл.'
		},
		fileMismatch:
			'Файл отличается от источника комнаты: позиции могут расходиться. Лучше выберите тот же файл.',
		useAnyway: 'Использовать всё равно',
		chooseAgain: 'Выбрать другой файл',
		reselectAfterReload: 'После перезагрузки страницы выберите файл заново.',
		fileReadError: 'Не удалось прочитать файл.',
		fileTooLarge: 'Файл слишком большой.',
		fileNameTooLong: 'Имя файла слишком длинное. Переименуйте файл и попробуйте снова.',
		fileHashFailed: 'Не удалось вычислить отпечаток файла.',
		publishFailed: 'Не удалось включить файл в комнате. Попробуйте ещё раз.',
		fileEmpty: 'Файл пустой.',
		fileDurationInvalid: 'Не удалось определить длительность видео.',
		fileMetadataTimeout: 'Чтение метаданных файла заняло слишком много времени.'
	},
	debug: {
		title: 'Отладка',
		clockOffset: 'Смещение часов',
		rtt: 'RTT',
		version: 'Версия',
		status: 'Статус',
		player: 'Плеер',
		position: 'Позиция',
		members: 'Участники',
		seconds: 'с',
		milliseconds: 'ms',
		recentErrors: 'Последние ошибки',
		noErrors: 'Нет ошибок'
	},
	dev: {
		playerTitle: 'Проверка адаптера MP4',
		playerHint:
			'Служебная страница доступна только в режиме разработки или E2E. Выберите MP4-файл, загрузите его в Video.js и проверьте события.',
		chooseFile: 'Выбрать файл',
		load: 'Загрузить',
		play: 'Играть',
		pause: 'Пауза',
		seek: 'Позиция, с',
		seekAction: 'Перейти',
		destroy: 'Уничтожить плеер',
		status: 'Статус',
		position: 'Позиция',
		duration: 'Длительность',
		fingerprint: 'Отпечаток',
		noFile: 'Файл не выбран',
		hashing: 'Считаем отпечаток…'
	},
	a11y: {
		skipToContent: 'Перейти к содержимому'
	}
} as const;

export type RuStrings = typeof ru;
