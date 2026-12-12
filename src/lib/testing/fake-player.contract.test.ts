import { describePlayerContract } from '../players/contract.test-suite';
import type { VideoSource } from '../protocol/schemas';
import { FakeClock } from './fake-clock';
import { FakePlayer } from './fake-player';

const source: VideoSource = {
	type: 'local_mp4',
	fingerprint: '0'.repeat(64),
	name: 'sample.mp4',
	size: 1024,
	durationSec: 120
};

describePlayerContract('FakePlayer (mp4 preset)', () => {
	const player = new FakePlayer(new FakeClock(), { preset: 'mp4', durationSec: 120 });
	return {
		player,
		source,
		load: () => player.load(source),
		inspect: {
			rate: () => player.getRate(),
			muted: () => player.isMuted(),
			volume: () => player.getVolume()
		},
		expectedCapabilities: {
			softRate: true,
			timePrecisionSec: 0.01,
			hideNativeControls: true,
			reliableSeekEvent: true
		},
		cleanup: () => {
			player.destroy();
		}
	};
});
