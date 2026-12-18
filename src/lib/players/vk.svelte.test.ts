import { describe, expect, it, vi } from 'vitest';
import type { VideoSource } from '../protocol/schemas';
import { describePlayerContract } from '../testing/player-contract';
import {
	VK_CAPABILITIES,
	VkPlayer,
	buildVkEmbedUrl,
	type VkApi,
	type VkEventListener,
	type VkPlayerApi,
	type VkPlayerState
} from './vk';

/** Deterministic stand-in for the widget API: no iframe network, no VK script. */
class FakeVkPlayerApi implements VkPlayerApi {
	state = 'unstarted';
	time = 0;
	duration = 120;
	volume = 1;
	muted = false;
	destroyed = false;
	playCalls = 0;
	pauseCalls = 0;
	seekCalls: number[] = [];
	#listeners = new Map<string, Set<VkEventListener>>();

	on(event: string, listener: VkEventListener): void {
		let set = this.#listeners.get(event);
		if (!set) {
			set = new Set();
			this.#listeners.set(event, set);
		}
		set.add(listener);
	}

	off(event: string, listener: VkEventListener): void {
		this.#listeners.get(event)?.delete(listener);
	}

	emit(event: string, state?: VkPlayerState): void {
		for (const listener of this.#listeners.get(event) ?? []) listener(state ?? this.snapshot());
	}

	snapshot(): VkPlayerState {
		return {
			state: this.state,
			time: this.time,
			duration: this.duration,
			volume: this.volume,
			muted: this.muted
		};
	}

	play(): void {
		this.playCalls += 1;
		this.state = 'playing';
		this.emit('started');
	}

	pause(): void {
		this.pauseCalls += 1;
		this.state = 'paused';
		this.emit('paused');
	}

	seek(time: number): void {
		this.seekCalls.push(time);
		this.time = time;
		queueMicrotask(() => this.emit('timeupdate'));
	}

	setVolume(volume: number): void {
		this.volume = volume;
	}

	getVolume(): number {
		return this.volume;
	}

	getCurrentTime(): number {
		return Math.floor(this.time);
	}

	getDuration(): number {
		return Math.floor(this.duration);
	}

	mute(): void {
		this.muted = true;
	}

	unmute(): void {
		this.muted = false;
	}

	isMuted(): boolean {
		return this.muted;
	}

	getState(): string {
		return this.state;
	}

	destroy(): void {
		this.destroyed = true;
	}
}

class FakeVkApi implements VkApi {
	readonly player = new FakeVkPlayerApi();
	iframe: HTMLIFrameElement | null = null;
	emitInited = true;
	initedEmitted = false;
	failInit = false;

	VideoPlayer(iframe: HTMLIFrameElement): VkPlayerApi {
		this.iframe = iframe;
		if (this.failInit) throw new Error('widget API is broken');
		queueMicrotask(() => {
			this.initedEmitted = true;
			if (this.emitInited) this.player.emit('inited');
		});
		return this.player;
	}
}

const source: VideoSource = { type: 'vk', ownerId: '-1', videoId: '2', hash: 'abc123' };

function createHarness(
	options: {
		initTimeoutMs?: number;
		emitInited?: boolean;
		apiLoader?: () => Promise<VkApi>;
	} = {}
) {
	const api = new FakeVkApi();
	api.emitInited = options.emitInited ?? true;
	const iframe = document.createElement('iframe');
	const player = new VkPlayer({
		api: options.apiLoader ? undefined : api,
		apiLoader: options.apiLoader,
		iframe,
		initTimeoutMs: options.initTimeoutMs ?? 1000
	});
	return {
		player,
		api,
		iframe,
		source,
		inspect: {
			// VK has no playback-rate API; null says "not observable" instead of lying.
			rate: () => null,
			muted: () => api.player.muted,
			volume: () => api.player.volume
		},
		load: () => player.load(source),
		expectedCapabilities: VK_CAPABILITIES,
		cleanup: () => player.destroy()
	};
}

describePlayerContract('VkPlayer', createHarness);

describe('VkPlayer adaptation details', () => {
	it('builds the embed from validated parts with the JS API enabled', () => {
		expect(
			buildVkEmbedUrl({ type: 'vk', ownerId: '-22822305', videoId: '456', hash: 'abcdef' })
		).toBe('https://vk.ru/video_ext.php?oid=-22822305&id=456&js_api=1&hash=abcdef');
		expect(buildVkEmbedUrl({ type: 'vk', ownerId: '-1', videoId: '2' })).toBe(
			'https://vk.ru/video_ext.php?oid=-1&id=2&js_api=1'
		);
	});

	it('points the iframe at the widget and binds the API', async () => {
		const { player, api, iframe, load } = createHarness();
		await load();
		expect(iframe.src).toContain('https://vk.ru/video_ext.php?oid=-1&id=2&js_api=1&hash=abc123');
		expect(api.iframe).toBe(iframe);
		player.destroy();
	});

	it('initializes when the widget is ready before the inited listener exists', async () => {
		const { player, load } = createHarness({ emitInited: false });
		await expect(load()).resolves.toBeUndefined();
		expect(player.getStatus()).toBe('ready');
		player.destroy();
	});

	it('recovers a lost inited event when the widget starts with duration 0', async () => {
		const { player, api, load } = createHarness({ emitInited: false, initTimeoutMs: 1000 });
		api.player.duration = 0;
		const loading = load();
		await vi.waitFor(() => expect(api.initedEmitted).toBe(true));

		// No `inited` reached the listener and the duration was unknown at bind time;
		// the first timeupdate with a real duration must still finish the load.
		api.player.duration = 120;
		api.player.emit('timeupdate');
		await expect(loading).resolves.toBeUndefined();
		expect(player.getStatus()).toBe('ready');
		player.destroy();
	});

	it('rejects play until the widget API is ready', async () => {
		const { player } = createHarness({ initTimeoutMs: 20 });
		await expect(player.play()).rejects.toMatchObject({ code: 'vk_not_ready' });
		player.destroy();
	});

	it('preserves load error code when play is called after failed load', async () => {
		const { player, load } = createHarness({
			apiLoader: () => Promise.reject(new Error('blocked')),
			initTimeoutMs: 1000
		});
		await expect(load()).rejects.toMatchObject({ code: 'vk_script_failed' });
		await expect(player.play()).rejects.toMatchObject({ code: 'vk_script_failed' });
		player.destroy();
	});

	it('waits for inited before play and then plays', async () => {
		const { player, api, load } = createHarness({ emitInited: false, initTimeoutMs: 200 });
		const loading = load();
		const playPromise = player.play();
		await vi.waitFor(() => expect(api.initedEmitted).toBe(true));
		await loading;
		await playPromise;
		expect(api.player.playCalls).toBe(1);
		player.destroy();
	});

	it('uses optional postMessage bridge when available', async () => {
		const postMessage = vi.fn();
		const { player, api } = createHarness();
		(
			api.player as unknown as {
				postMessage?: (m: unknown) => void;
				supportsMethod?: (m: string) => boolean;
			}
		).postMessage = postMessage;
		(api.player as unknown as { supportsMethod?: (m: string) => boolean }).supportsMethod = (m) =>
			['play', 'pause', 'seek', 'getState'].includes(m);
		// Recreate so attach detects bridge on this instance.
		player.destroy();

		const api2 = new FakeVkApi();
		(
			api2.player as unknown as {
				postMessage?: (m: unknown) => void;
				supportsMethod?: (m: string) => boolean;
			}
		).postMessage = postMessage;
		(api2.player as unknown as { supportsMethod?: (m: string) => boolean }).supportsMethod = (m) =>
			['play', 'pause', 'seek', 'getState'].includes(m);
		const iframe = document.createElement('iframe');
		const p2 = new VkPlayer({ api: api2, iframe, initTimeoutMs: 1000 });
		await p2.load(source);
		await p2.play();
		p2.pause();
		p2.seek(12);
		expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ method: 'play' }));
		expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ method: 'pause' }));
		expect(postMessage).toHaveBeenCalledWith(
			expect.objectContaining({ method: 'seek', params: { time: 12 } })
		);
		p2.destroy();
	});

	it('does not use postMessage bridge when methods are not supported', async () => {
		const postMessage = vi.fn();
		const api = new FakeVkApi();
		(
			api.player as unknown as {
				postMessage?: (m: unknown) => void;
				supportsMethod?: (m: string) => boolean;
			}
		).postMessage = postMessage;
		(api.player as unknown as { supportsMethod?: (m: string) => boolean }).supportsMethod = () =>
			false;
		const iframe = document.createElement('iframe');
		const player = new VkPlayer({ api, iframe, initTimeoutMs: 1000 });
		await player.load(source);
		await player.play();
		player.pause();
		player.seek(5);
		expect(postMessage).not.toHaveBeenCalled();
		player.destroy();
	});

	it('times out when the script neither loads nor fails', async () => {
		const { player, load } = createHarness({
			apiLoader: () => new Promise<VkApi>(() => {}),
			initTimeoutMs: 20
		});
		await expect(load()).rejects.toMatchObject({ code: 'init_timeout' });
		expect(player.getStatus()).toBe('error');
		player.destroy();
	});

	it('reports a failed script load', async () => {
		const { player, load } = createHarness({
			apiLoader: () => Promise.reject(new Error('blocked')),
			initTimeoutMs: 1000
		});
		await expect(load()).rejects.toMatchObject({ code: 'vk_script_failed' });
		expect(player.getStatus()).toBe('error');
		player.destroy();
	});

	it('reports a widget initialization failure separately from a script failure', async () => {
		const { player, api, load } = createHarness();
		api.failInit = true;
		const errors: Array<{ code: string; recoverable: boolean }> = [];
		player.on('error', (event) => errors.push(event));

		await expect(load()).rejects.toMatchObject({ code: 'vk_init_failed' });
		expect(errors[0]).toMatchObject({ code: 'vk_init_failed', recoverable: true });
		expect(player.getStatus()).toBe('error');
		player.destroy();
	});

	it('declares live streams unsupported after the duration wait', async () => {
		const { player, api, load } = createHarness({ initTimeoutMs: 20 });
		api.player.duration = 0;
		await expect(load()).rejects.toMatchObject({ code: 'live_unsupported' });
		player.destroy();
	});

	it('waits for a late duration instead of treating a VOD as live', async () => {
		const { player, api, load } = createHarness({ initTimeoutMs: 1000 });
		api.player.duration = 0;
		const loading = load();
		await vi.waitFor(() => expect(api.initedEmitted).toBe(true));
		api.player.duration = 120;
		api.player.emit('timeupdate');
		await expect(loading).resolves.toBeUndefined();
		expect(player.getStatus()).toBe('ready');
		player.destroy();
	});

	it('maps resumed to a play event', async () => {
		const { player, api, load } = createHarness();
		await load();
		let plays = 0;
		player.on('play', () => {
			plays += 1;
		});
		api.player.emit('resumed');
		expect(plays).toBe(1);
		expect(player.getStatus()).toBe('playing');
		player.destroy();
	});

	it('does not forward ad playback transitions as user actions', async () => {
		const { player, api, load } = createHarness();
		await load();
		let plays = 0;
		let pauses = 0;
		player.on('play', () => {
			plays += 1;
		});
		player.on('pause', () => {
			pauses += 1;
		});

		api.player.emit('adStarted');
		api.player.emit('paused');
		api.player.emit('started');
		expect(player.getStatus()).toBe('ad');
		api.player.emit('adCompleted');
		expect(player.getStatus()).toBe('playing');
		expect(plays).toBe(0);
		expect(pauses).toBe(0);
		player.destroy();
	});

	it('does not turn the natural end into a pause command', async () => {
		const { player, api, load } = createHarness();
		await load();
		let pauses = 0;
		player.on('pause', () => {
			pauses += 1;
		});

		api.player.time = api.player.duration;
		api.player.emit('paused');
		expect(pauses).toBe(0);
		api.player.emit('ended');
		expect(player.getStatus()).toBe('ended');
		player.destroy();
	});

	it('treats pause-at-end as ended when the widget never fires ended', async () => {
		const { player, api, load } = createHarness();
		await load();
		let pauses = 0;
		player.on('pause', () => {
			pauses += 1;
		});

		api.player.time = api.player.duration;
		api.player.emit('paused');

		expect(player.getStatus()).toBe('ended');
		expect(pauses).toBe(0);
		player.destroy();
	});

	it('ignores started after ended so recommendations do not take over', async () => {
		const { player, api, load } = createHarness();
		await load();
		let plays = 0;
		player.on('play', () => {
			plays += 1;
		});

		api.player.time = api.player.duration;
		api.player.emit('paused');
		expect(player.getStatus()).toBe('ended');

		api.player.emit('started');
		expect(player.getStatus()).toBe('ended');
		expect(plays).toBe(0);
		player.destroy();
	});

	it('confirms a seek from an integer timeupdate', async () => {
		const { player, api, load } = createHarness();
		await load();
		const seeked: number[] = [];
		player.on('seeked', (event) => seeked.push(event.position));

		player.seek(10.4);
		await vi.waitFor(() => expect(seeked).toEqual([10]));
		expect(api.player.seekCalls).toEqual([10.4]);
		player.destroy();
	});

	describe('native seek detection', () => {
		it('reports a jump the elapsed playback time cannot explain', async () => {
			const { player, api, load } = createHarness();
			await load();
			const seeked: number[] = [];
			player.on('seeked', (event) => seeked.push(event.position));

			// Normal playback: the position follows the wall clock, so nothing is reported.
			api.player.time = 10;
			api.player.emit('timeupdate');
			api.player.time = 11;
			api.player.emit('timeupdate');
			expect(seeked).toEqual([]);

			// VK's native bar has no seek event: only the position jump reveals it.
			api.player.time = 90;
			api.player.emit('timeupdate');
			expect(seeked).toEqual([90]);
			player.destroy();
		});

		it('ignores small drift, rewind noise and ad playback', async () => {
			const { player, api, load } = createHarness();
			await load();
			const seeked: number[] = [];
			player.on('seeked', (event) => seeked.push(event.position));

			api.player.time = 30;
			api.player.emit('timeupdate');
			api.player.time = 31.5;
			api.player.emit('timeupdate');
			expect(seeked).toEqual([]);

			api.player.emit('adStarted');
			api.player.time = 120;
			api.player.emit('timeupdate');
			api.player.emit('adCompleted');
			expect(seeked).toEqual([]);
			expect(player.getStatus()).toBe('playing');
			player.destroy();
		});

		it('does not mistake our own seek for a native one', async () => {
			const { player, api, load } = createHarness();
			await load();
			const seeked: number[] = [];
			player.on('seeked', (event) => seeked.push(event.position));

			api.player.time = 10;
			api.player.emit('timeupdate');
			api.player.time = 11;
			api.player.emit('timeupdate');

			player.seek(80);
			api.player.time = 80;
			api.player.emit('timeupdate');
			api.player.time = 81;
			api.player.emit('timeupdate');
			api.player.time = 82;
			api.player.emit('timeupdate');

			expect(seeked).toEqual([80]);
			player.destroy();
		});

		it('ignores a stalled widget instead of reporting a seek backwards', async () => {
			const { player, api, load } = createHarness();
			await load();
			const seeked: number[] = [];
			player.on('seeked', (event) => seeked.push(event.position));
			const now = vi.spyOn(performance, 'now');

			// Playing, so the wall clock is the reference the stall will contradict.
			api.player.time = 40;
			await player.play();
			api.player.emit('timeupdate');
			// Buffering or a background tab: `timeupdate` stops while the wall clock runs on.
			now.mockReturnValue(performance.now() + 12_000);
			api.player.time = 40;
			api.player.emit('timeupdate');
			now.mockReturnValue(performance.now() + 24_000);
			api.player.time = 41;
			api.player.emit('timeupdate');

			expect(seeked).toEqual([]);
			now.mockRestore();
			player.destroy();
		});

		it('ignores sparse but honest ticks that move further than the threshold', async () => {
			const { player, api, load } = createHarness();
			await load();
			const seeked: number[] = [];
			player.on('seeked', (event) => seeked.push(event.position));
			const now = vi.spyOn(performance, 'now');

			api.player.time = 10;
			api.player.emit('timeupdate');
			now.mockReturnValue(performance.now() + 5_000);
			api.player.time = 15;
			api.player.emit('timeupdate');

			expect(seeked).toEqual([]);
			now.mockRestore();
			player.destroy();
		});

		it('reopens detection when the widget never applied our seek', async () => {
			const { player, api, load } = createHarness();
			await load();
			const seeked: number[] = [];
			player.on('seeked', (event) => seeked.push(event.position));
			const now = vi.spyOn(performance, 'now');

			// The widget swallows the seek: no position change, no event.
			api.player.seek = (time: number) => {
				api.player.seekCalls.push(time);
			};
			api.player.time = 10;
			api.player.emit('timeupdate');
			player.seek(90);
			expect(seeked).toEqual([]);

			// Past the confirmation deadline the pending seek is dropped, not kept forever.
			now.mockReturnValue(performance.now() + 6_000);
			api.player.emit('timeupdate');
			// A later user scrub is still reported (the amounts here are far from both the
			// observed position and the abandoned target).
			api.player.time = 300;
			now.mockReturnValue(performance.now() + 12_000);
			api.player.emit('timeupdate');

			expect(seeked).toEqual([300]);
			now.mockRestore();
			player.destroy();
		});
	});

	it('maps widget errors to a recoverable player error', async () => {
		const { player, api, load } = createHarness();
		await load();
		const errors: Array<{ code: string; recoverable: boolean }> = [];
		player.on('error', (event) => errors.push(event));

		api.player.emit('error');
		expect(errors[0]).toMatchObject({ code: 'vk_playback_error', recoverable: true });
		expect(player.getStatus()).toBe('error');
		player.destroy();
	});

	it('rejects a superseded load', async () => {
		const { player, load } = createHarness();
		const first = load();
		const second = load();
		await expect(first).rejects.toMatchObject({ code: 'load_superseded' });
		await second;
		player.destroy();
	});

	it('removes an owned iframe on destroy', () => {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const api = new FakeVkApi();
		const player = new VkPlayer({ host, api });

		expect(host.querySelector('iframe')).not.toBeNull();
		player.destroy();
		expect(host.querySelector('iframe')).toBeNull();
		host.remove();
	});

	it('destroys the widget API and stops forwarding events', async () => {
		const { player, api, load } = createHarness();
		await load();
		let statuses = 0;
		player.on('status', () => {
			statuses += 1;
		});

		player.destroy();
		expect(api.player.destroyed).toBe(true);
		api.player.emit('started');
		expect(statuses).toBe(0);
	});

	it('exposes VK capabilities without claiming native iframe fullscreen/PiP', () => {
		const { player } = createHarness();
		const caps = player.getPlatformCapabilities?.();
		expect(caps).toMatchObject({
			canNativeFullscreen: false,
			canPip: false,
			pipMode: 'none',
			reason: 'vk-embed'
		});
		// Desktop keeps CSS stage fullscreen; iOS must not claim fullscreen.
		expect(['none', 'css']).toContain(caps?.fullscreenMode);
		player.destroy();
	});

	it('polling fallback reconciles play/pause when widget events are missing', async () => {
		vi.useFakeTimers();
		try {
			const { player, api, load } = createHarness();
			await load();
			let plays = 0;
			let pauses = 0;
			player.on('play', () => {
				plays += 1;
			});
			player.on('pause', () => {
				pauses += 1;
			});

			api.player.state = 'playing';
			await vi.advanceTimersByTimeAsync(1100);
			expect(player.getStatus()).toBe('playing');
			expect(plays).toBe(1);

			api.player.state = 'paused';
			api.player.time = 10;
			await vi.advanceTimersByTimeAsync(1100);
			expect(player.getStatus()).toBe('paused');
			expect(pauses).toBe(1);
			player.destroy();
		} finally {
			vi.useRealTimers();
		}
	});
});
