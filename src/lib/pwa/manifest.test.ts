import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const manifestPath = join(root, 'static/manifest.webmanifest');

interface ManifestIcon {
	src: string;
	sizes: string;
	type: string;
	purpose?: string;
}

interface Manifest {
	name: string;
	short_name: string;
	description: string;
	start_url: string;
	scope: string;
	display: string;
	background_color: string;
	theme_color: string;
	icons: ManifestIcon[];
}

function readManifest(): Manifest {
	return JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
}

describe('web app manifest', () => {
	it('declares a standalone installable app pointing at the SPA root', () => {
		const manifest = readManifest();
		expect(manifest.name).toBe('Cinema for Two');
		expect(manifest.short_name.length).toBeGreaterThan(0);
		expect(manifest.description.length).toBeGreaterThan(0);
		expect(manifest.start_url).toBe('/');
		expect(manifest.scope).toBe('/');
		expect(manifest.display).toBe('standalone');
		expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
		expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
	});

	it('ships 192 and 512 icons, including maskable variants, that exist in static', () => {
		const manifest = readManifest();
		const any = manifest.icons.filter((icon) => (icon.purpose ?? 'any').includes('any'));
		const maskable = manifest.icons.filter((icon) => icon.purpose?.includes('maskable'));
		for (const [group, sizes] of [
			[any, ['192x192', '512x512']],
			[maskable, ['192x192', '512x512']]
		] as const) {
			for (const size of sizes) {
				expect(group.some((icon) => icon.sizes === size && icon.type === 'image/png')).toBe(true);
			}
		}
		for (const icon of manifest.icons) {
			expect(icon.src.startsWith('/')).toBe(true);
			const file = join(root, 'static', icon.src);
			expect(existsSync(file)).toBe(true);
			const bytes = readFileSync(file);
			expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
			const width = bytes.readUInt32BE(16);
			const height = bytes.readUInt32BE(20);
			expect(`${width}x${height}`).toBe(icon.sizes);
		}
	});

	it('links the manifest from the HTML shell', () => {
		const html = readFileSync(join(root, 'src/app.html'), 'utf8');
		expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
	});
});
