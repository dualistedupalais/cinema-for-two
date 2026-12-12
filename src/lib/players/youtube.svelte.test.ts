import { describe, expect, it, vi } from 'vitest';
import type { YouTubeSource } from '@videojs/youtube-video';
import type { VideoSource } from '../protocol/schemas';
import { describePlayerContract } from './contract.test-suite';
import { YOUTUBE_CAPABILITIES, YouTubePlayer, type YouTubeMediaElementLike } from './youtube';

/**
 * Deterministic stand-in for `<youtube-video>`: no iframe, no network. It
 * mimics the iframe adapter's observable behaviour, including the unreliable
 * seek event (only `timeupdate` after a seek).
 */
class FakeYouTubeElement extends EventTarget implements YouTubeMediaElementLike {
	source: YouTubeSource | null = null;
	controls = true;
	playsInline = false;
	preload: '' | 'none' | 'metadata' | 'auto' = '';
	playbackRate = 1;
	muted = false;
	volume = 1;
	error: { code: number; message?: string; data?: unknown } | null = null;
	playCalls = 0;
	pauseCalls = 0;
	loadCalls = 0;
	playError: Error | null = null;
	loadError: Error | null = null;
	#currentTime = 0;
	#duration = 120;
	#paused = true;
	#ended = false;

	get currentTime(): number {
		return this.#currentTime;
	}

	set currentTime(value: number) {
		if (this.#currentTime === value) return;
		this.#currentTime = value;
		this.dispatchEvent(new Event('seeking'));
		queueMicrotask(() => this.dispatchEvent(new Event('timeupdate')));
	}

	get duration(): number {
		return this.#duration;
	}

	set durationValue(value: number) {
		this.#duration = value;
	}

	get paused(): boolean {
		return this.#paused;
	}

	get ended(): boolean {
		return this.#ended;
	}

	load(): Promise<void> {
		this.loadCalls += 1;
		return Promise.resolve().then(() => {
			if (this.loadError) throw this.loadError;
			if (this.error) {
				this.dispatchEvent(new Event('error'));
				return;
			}
			this.dispatchEvent(new Event('loadedmetadata'));
			this.dispatchEvent(new Event('durationchange'));
		});
	}

	play(): Promise<void> {
		this.playCalls += 1;
		if (this.playError) return Promise.reject(this.playError);
		this.#paused = false;
		this.dispatchEvent(new Event('play'));
		this.dispatchEvent(new Event('playing'));
		return Promise.resolve();
	}

	pause(): void {
		this.pauseCalls += 1;
		this.#paused = true;
		this.dispatchEvent(new Event('pause'));
	}

	/** A pause the adapter did not request, e.g. an ad or an iframe control. */
	simulateAdPause(): void {
		this.#paused = true;
		this.dispatchEvent(new Event('pause'));
	}

	simulateResume(): void {
		this.#paused = false;
		this.dispatchEvent(new Event('play'));
		this.dispatchEvent(new Event('playing'));
	}

	simulateEnded(): void {
		this.#ended = true;
		this.#paused = true;
		this.dispatchEvent(new Event('pause'));
		this.dispatchEvent(new Event('ended'));
	}
}

const source: VideoSource = { type: 'youtube', videoId: 'dQw4w9WgXcQ' };

function createHarness() {
	const element = new FakeYouTubeElement();
	const player = new YouTubePlayer({ element });
	return {
		player,
		element,
		source,
		load: () => player.load(source),
		inspect: {
			rate: () => element.playbackRate,
			muted: () => element.muted,
			volume: () => element.volume
		},
		expectedCapabilities: YOUTUBE_CAPABILITIES,
		cleanup: () => player.destroy()
	};
}

describePlayerContract('YouTubePlayer', createHarness);

describe('YouTubePlayer adaptation details', () => {
	it('builds the embed from the validated id with engine options', async () => {
		const { player, element, load } = createHarness();
		await load();

		expect(element.source).toEqual({
			src: 'dQw4w9WgXcQ',
			engine: { youtube: { rel: 0, origin: window.location.origin, fs: 0 } }
		});
		expect(element.controls).toBe(false);
		expect(element.playsInline).toBe(true);
		expect(element.preload).toBe('metadata');
		player.destroy();
	});

	it('rejects live streams without a finite duration', async () => {
		const { player, element, load } = createHarness();
		element.durationValue = 0;
		const errors: Array<{ code: string; message: string; recoverable: boolean }> = [];
		player.on('error', (event) => errors.push(event));

		await expect(load()).rejects.toMatchObject({ code: 'live_unsupported' });
		expect(player.getStatus()).toBe('error');
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatchObject({ code: 'live_unsupported', recoverable: false });
		expect(errors[0]?.message).toBeTruthy();
		player.destroy();
	});

	it.each([
		[101, 'embed_forbidden', false],
		[150, 'embed_forbidden', false],
		[100, 'not_found', false],
		[2, 'invalid_id', false],
		[153, 'config_error', false],
		[5, 'playback_error', true]
	])('maps YouTube error %i to %s', async (youtubeCode, code, recoverable) => {
		const { player, element, load } = createHarness();
		element.error = { code: 4, message: 'media', data: { youtubeErrorCode: youtubeCode } };
		const errors: Array<{ code: string; recoverable: boolean }> = [];
		player.on('error', (event) => errors.push(event));

		await expect(load()).rejects.toMatchObject({ code });
		expect(errors.at(-1)).toMatchObject({ code, recoverable });
		player.destroy();
	});

	it('confirms a seek from timeupdate when seeked never fires', async () => {
		const { player, load } = createHarness();
		await load();
		const seeked: number[] = [];
		player.on('seeked', (event) => seeked.push(event.position));

		player.seek(10);
		await vi.waitFor(() => expect(seeked).toEqual([10]));
		player.destroy();
	});

	it('reports an unsolicited pause as an ad and resyncs on resume', async () => {
		const { player, element, load } = createHarness();
		await load();
		const playEvents: number[] = [];
		const pauseEvents: number[] = [];
		player.on('play', () => playEvents.push(1));
		player.on('pause', () => pauseEvents.push(1));

		await player.play();
		element.simulateAdPause();
		expect(player.getStatus()).toBe('ad');
		expect(pauseEvents).toHaveLength(0);

		element.simulateResume();
		expect(player.getStatus()).toBe('playing');
		expect(playEvents).toHaveLength(1);
		player.destroy();
	});

	it('treats a blocked autoplay as a gesture problem, not a media error', async () => {
		const { player, element, load } = createHarness();
		await load();
		const blocked = new Error('blocked');
		blocked.name = 'NotAllowedError';
		element.playError = blocked;
		const errors: unknown[] = [];
		player.on('error', (event) => errors.push(event));

		await expect(player.play()).rejects.toMatchObject({ name: 'NotAllowedError' });
		expect(errors).toHaveLength(0);
		expect(player.getStatus()).toBe('paused');
		player.destroy();
	});

	it('maps a failed element load to load_failed', async () => {
		const { player, element, load } = createHarness();
		element.loadError = new Error('network down');

		await expect(load()).rejects.toMatchObject({ code: 'load_failed' });
		expect(player.getStatus()).toBe('error');
		player.destroy();
	});

	it('reports ended when the video finishes', async () => {
		const { player, element, load } = createHarness();
		await load();
		element.simulateEnded();
		expect(player.getStatus()).toBe('ended');
		player.destroy();
	});

	it('stops forwarding element events after destroy', async () => {
		const { player, element, load } = createHarness();
		await load();
		let statuses = 0;
		player.on('status', () => {
			statuses += 1;
		});

		player.destroy();
		element.simulateResume();
		expect(statuses).toBe(0);
	});
});
