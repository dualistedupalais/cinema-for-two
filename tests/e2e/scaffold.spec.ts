import { expect, test } from '@playwright/test';

test('has expected h1', async ({ page }) => {
	await page.goto('/');
	await expect(page.locator('h1')).toHaveText('Cinema for Two');
});

test('direct room route renders the SPA shell', async ({ page }) => {
	await page.goto('/r/test');
	await expect(page.locator('h1')).toHaveText('Комната');
	await expect(page.getByTestId('invalid-link')).toBeVisible();
});
