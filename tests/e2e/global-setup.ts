import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export default function globalSetup(): void {
	execFileSync('bash', [join(root, 'scripts/make-fixture.sh')], {
		cwd: root,
		stdio: 'inherit'
	});
}
