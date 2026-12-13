import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export default function globalSetup(): void {
	const fixtures = join(root, 'tests/e2e/fixtures');
	execFileSync('bash', [join(root, 'scripts/make-fixture.sh')], {
		cwd: root,
		stdio: 'inherit'
	});
	// A second, deliberately different file: the mismatch scenario needs a duration
	// that is outside the ±0.5 s tolerance of `sample.mp4`.
	execFileSync('bash', [join(root, 'scripts/make-fixture.sh'), join(fixtures, 'other.mp4'), '60'], {
		cwd: root,
		stdio: 'inherit'
	});
}
