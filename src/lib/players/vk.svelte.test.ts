import { describe, expect, it, vi } from 'vitest';
import type { VideoSource } from '../protocol/schemas';
import { describePlayerContract } from './contract.test-suite';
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

	VideoPlayer(iframe: HTMLIFrameElement): VkPlayerApi {
		this.iframe = iframe;
		queueMicrotask(() => {
			if (this.emitInited) this.player.emit('inited');
		});
		return this.player;
	}
}

const source: VideoSource = { type: 'vk', ownerId: '-1', videoId: '2', hash: 'abc123' };

function createHarness(options: { initTimeoutMs?: number; emitInited?: boolean } = {}) {
	const api = new FakeVkApi();
	api.emitInited = options.emitInited ?? true;
	const iframe = document.createElement('iframe');
	const player = new VkPlayer({
		api,
		iframe,
		initTimeoutMs: options.initTimeoutMs ?? 1000
	});
	return {
		player,
		api,
		iframe,
		source,
		load: () => player.load(source),
		expectedCapabilities: VK_CAPABILITIES,
		cleanup: () => player.destroy()
	};
}

describePlayerContract('VkPlayer', createHarness);

describe('VkPlayer adaptation details', () => {
	it('builds the embed from validated parts with the JS API enabled', () => {
		expect(buildVkEmbedUrl({ type: 'vk', ownerId: '-22822305', videoId: '456', hash: 'h1' })).toBe(
			'https://vk.ru/video_ext.php?oid=-22822305&id=456&js_api=1&hash=h1'
		);
	});

	it('points the iframe at the widget and binds the API', async () => {
		const { player, api, iframe, load } = createHarness();
		await load();
		expect(iframe.src).toContain('https://vk.ru/video_ext.php?oid=-1&id=2&js_api=1&hash=abc123');
		expect(api.iframe).toBe(iframe);
		player.destroy();
	});

	it('reports an initialization timeout with the browser hint', async () => {
		const { player, load } = createHarness({ emitInited: false, initTimeoutMs: 20 });
		await expect(load()).rejects.toMatchObject({ code: 'init_timeout' });
		expect(player.getStatus()).toBe('error');
		player.destroy();
	});

	it('maps widget ad events to the ad status', async () => {
		const { player, api, load } = createHarness();
		await load();
		api.player.emit('adStarted');
		expect(player.getStatus()).toBe('ad');
		api.player.emit('adCompleted');
		expect(player.getStatus()).toBe('playing');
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
});
