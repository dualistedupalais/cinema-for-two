export const ru = {
	appName: 'Cinema for Two',
	createRoom: 'Создать комнату',
	join: 'Присоединиться',
	joinRoom: 'Присоединиться к комнате',
	// TODO(T4.1): replace scaffold copy when room screens are implemented.
	roomLoading: 'Подготовка комнаты…',
	todoRoom: 'Страница комнаты будет реализована в T4.1.',
	player: {
		unsupportedFile: 'Поддерживается только MP4 (H.264 + AAC).',
		conversionHint:
			'Сконвертируйте файл: ffmpeg -i input -c:v libx264 -c:a aac -movflags +faststart output.mp4',
		fileRequired: 'Выберите MP4-файл.',
		emptyFile: 'Файл пустой.',
		invalidMedia: 'Не удалось прочитать видеофайл. Проверьте, что это MP4 (H.264 + AAC).',
		mediaError: 'Ошибка воспроизведения видео.',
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
		vkEmbedTitle: 'VK Видео'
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
	}
} as const;

export type RuStrings = typeof ru;
