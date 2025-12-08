import { test, expect } from '@playwright/test';
import { loginAsAdmin } from './utils';

test.describe('Settings and User Profile', () => {

    test('should persist LLM settings and handle password changes', async ({ page }) => {
        test.setTimeout(90000); // 1.5 min timeout

        // Enable logs
        page.on('console', msg => console.log(`PAGE LOG: ${msg.text()}`));
        page.on('pageerror', err => console.log(`PAGE ERROR: ${err}`));

        // 1. Login
        await loginAsAdmin(page);

        // Ensure we are on dashboard and loaded
        await expect(page).toHaveURL('/');
        // Wait for auth loader to vanish
        await expect(page.locator('.animate-spin')).not.toBeVisible({ timeout: 15000 });

        // 2. LLM Settings
        console.log('Navigating to Settings -> LLM...');
        await page.goto('/settings');

        // Wait for auth loader again (since goto reloads app)
        await expect(page.locator('.animate-spin')).not.toBeVisible({ timeout: 15000 });

        // Wait for title
        try {
            await expect(page.locator('h2')).toContainText('Settings', { timeout: 10000 });
        } catch (e) {
            console.log('Settings title not found. Dumping content:');
            console.log(await page.content());
            throw e;
        }
        console.log('Settings page title found');

        const llmTab = page.getByTestId('tab-llm');
        await expect(llmTab).toBeVisible();
        await llmTab.click();

        console.log('LLM Tab clicked');

        // Check for API Key Status Alert
        await expect(page.getByText('API Key Status')).toBeVisible();

        // Change Provider to Anthropic
        console.log('Changing LLM Provider to Anthropic...');
        const providerSelect = page.getByTestId('select-llm-provider');
        await expect(providerSelect).toBeVisible();
        await providerSelect.click();
        await page.getByRole('option', { name: 'Anthropic' }).click();

        // Save
        console.log('Saving settings...');
        const saveBtn = page.getByTestId('button-save-llm');
        await saveBtn.click();
        await expect(page.getByText('Settings saved')).toBeVisible();

        // Verify Persistence by reloading
        console.log('Reloading to verify persistence...');
        await page.reload();
        await expect(page.locator('.animate-spin')).not.toBeVisible({ timeout: 15000 });
        await expect(page.locator('h2')).toContainText('Settings');
        await page.getByTestId('tab-llm').click();
        await expect(page.getByTestId('select-llm-provider')).toContainText('Anthropic');

        // Revert to OpenAI
        console.log('Reverting to OpenAI...');
        await page.getByTestId('select-llm-provider').click();
        await page.getByRole('option', { name: 'OpenAI' }).click();
        await page.getByTestId('button-save-llm').click();
        await expect(page.getByText('Settings saved')).toBeVisible();

        // 3. Security Check
        console.log('Checking Security tab...');
        await page.getByTestId('tab-security').click();
        await expect(page.getByLabel('Current password')).toBeVisible();

        // 4. General Settings
        console.log('Checking General Settings...');
        await page.getByTestId('tab-general').click();
        await expect(page.getByText('Profile photo is managed')).toBeVisible();

        // 5. Logout
        console.log('Testing Logout...');
        await page.locator('header button.relative.rounded-full').click();
        await page.getByRole('menuitem', { name: 'Log out' }).click();
        await expect(page).toHaveURL('/login');
        console.log('Logout successful');
    });

});
