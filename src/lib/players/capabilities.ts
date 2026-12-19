export type PlayerPlatformKind = 'local_mp4' | 'youtube' | 'vk';

/** IOS-1 platform fullscreen/PiP contract. */
export type PlayerPlatformCapabilities = {
	canNativeFullscreen: boolean;
	canPip: boolean;
	fullscreenMode: 'native' | 'css' | 'none';
	pipMode: 'native' | 'none';
	reason?: 'ios-iframe' | 'vk-embed' | 'youtube-embed' | 'no-video-element';
};

/** Roadmap name alias (distinct from sync PlayerCapabilities in ports/player.ts). */
export type PlayerUiCapabilities = PlayerPlatformCapabilities;

export interface PlatformEnv {
	/** User agent / platform detection seam for tests. */
	ua?: string;
	platform?: string;
	maxTouchPoints?: number;
	hasFullscreenElement?: boolean;
	fullscreenEnabled?: boolean;
	webkitFullscreenEnabled?: boolean;
	pictureInPictureEnabled?: boolean;
}

interface WebkitVideoElement extends HTMLVideoElement {
	webkitEnterFullscreen?: () => void;
	webkitExitFullscreen?: () => void;
	webkitSetPresentationMode?: (mode: 'inline' | 'picture-in-picture' | 'fullscreen') => void;
	webkitSupportsPresentationMode?: (
		mode: 'inline' | 'picture-in-picture' | 'fullscreen'
	) => boolean;
	webkitPresentationMode?: 'inline' | 'picture-in-picture' | 'fullscreen';
}

function detectIOS(env: PlatformEnv): boolean {
	const ua = env.ua ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
	const platform = env.platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
	const maxTouchPoints =
		env.maxTouchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0);
	const iOSUA = /iPad|iPhone|iPod/.test(ua);
	// iPadOS 13+ reports as Macintosh but has touch.
	const iPadDesktopUA = platform === 'MacIntel' && maxTouchPoints > 1;
	return iOSUA || iPadDesktopUA;
}

function canNativeVideoFullscreen(
	videoEl: HTMLVideoElement | null | undefined,
	env: PlatformEnv
): boolean {
	if (!videoEl) return false;
	const webkit = videoEl as WebkitVideoElement;
	if (typeof webkit.webkitEnterFullscreen === 'function') return true;
	const fullscreenEnabled =
		env.fullscreenEnabled ??
		(typeof document !== 'undefined' ? document.fullscreenEnabled === true : false);
	const webkitFullscreenEnabled =
		env.webkitFullscreenEnabled ??
		(typeof document !== 'undefined'
			? (document as Document & { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled ===
				true
			: false);
	return fullscreenEnabled || webkitFullscreenEnabled;
}

function canVideoPip(videoEl: HTMLVideoElement | null | undefined, env: PlatformEnv): boolean {
	if (!videoEl) return false;
	const webkit = videoEl as WebkitVideoElement;
	if (typeof webkit.webkitSetPresentationMode === 'function') {
		if (typeof webkit.webkitSupportsPresentationMode === 'function') {
			return webkit.webkitSupportsPresentationMode('picture-in-picture');
		}
		return true;
	}
	const pictureInPictureEnabled =
		env.pictureInPictureEnabled ??
		(typeof document !== 'undefined'
			? (document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled ===
				true
			: false);
	return (
		pictureInPictureEnabled &&
		typeof (videoEl as HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> })
			.requestPictureInPicture === 'function'
	);
}

export function getPlatformCapabilities(
	kind: PlayerPlatformKind,
	videoEl?: HTMLVideoElement | null,
	env: PlatformEnv = {}
): PlayerPlatformCapabilities {
	const isIOS = detectIOS(env);

	if (kind === 'local_mp4') {
		if (!videoEl) {
			return {
				canNativeFullscreen: false,
				canPip: false,
				fullscreenMode: 'none',
				pipMode: 'none',
				reason: 'no-video-element'
			};
		}
		const canNativeFullscreen = canNativeVideoFullscreen(videoEl, env);
		const canPip = canVideoPip(videoEl, env);
		// iOS local video must use native fullscreen (webkitEnterFullscreen / requestFullscreen),
		// never CSS stage pseudo-fullscreen. Desktop/Android keep CSS stage fullscreen for overlays.
		const fullscreenMode = isIOS ? (canNativeFullscreen ? 'native' : 'none') : 'css';
		return {
			canNativeFullscreen,
			canPip,
			fullscreenMode,
			pipMode: canPip ? 'native' : 'none'
		};
	}

	// YouTube/VK are iframe embeds: no safe cross-origin native fullscreen/PiP control on iOS.
	// CSS pseudo-fullscreen is still safe because it only affects our container, not the iframe.
	if (isIOS) {
		return {
			canNativeFullscreen: false,
			canPip: false,
			fullscreenMode: 'css',
			pipMode: 'none',
			reason: kind === 'youtube' ? 'youtube-embed' : 'vk-embed'
		};
	}

	// Desktop/Android: keep existing CSS fullscreen behavior for iframe embeds.
	return {
		canNativeFullscreen: false,
		canPip: false,
		fullscreenMode: 'css',
		pipMode: 'none',
		reason: kind === 'youtube' ? 'youtube-embed' : 'vk-embed'
	};
}

export function isIOSLikeDevice(env: PlatformEnv = {}): boolean {
	return detectIOS(env);
}

export const getCapabilities = getPlatformCapabilities;
