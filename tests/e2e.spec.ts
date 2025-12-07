
import { test, expect } from '@playwright/test';
import fs from 'fs';

function log(msg: string) {
    console.log(msg);
    fs.appendFileSync('e2e-logs.txt', msg + '\n');
}

test.describe('DenialFlow System E2E', () => {
    const timestamp = Date.now();
    const email = `playwright_${timestamp}@example.com`;
    const password = 'Password@123';

    // Clear log file
    fs.writeFileSync('e2e-logs.txt', 'START\n');

    test('Full User Journey: Register, Dashboard, Charges, Logout', async ({ page }) => {
        try {
            page.on('console', msg => log(`PAGE LOG: ${msg.text()}`));
            page.on('pageerror', exception => log(`PAGE ERROR: ${exception}`));

            // 1. Registration
            log(`[Test] Registering user: ${email}`);
            await page.goto('/register');
            await page.waitForLoadState('domcontentloaded');

            // Check if we are on error overlay
            if (await page.getByText('Build failed').isVisible()) {
                log("VITE BUILD FAILED");
            }

            // Using robust CSS selectors
            await page.fill('input#firstName', 'Test');
            await page.fill('input#lastName', 'User');
            await page.fill('input#email', email);
            await page.fill('input#password', password);

            log('[Test] Clicking Create Account');
            await page.click('button[type="submit"]');

            log('[Test] Waiting for Dashboard URL');
            await expect(page).toHaveURL('/', { timeout: 30000 });

            // 2. Dashboard Verification
            log('[Test] Verifying Dashboard content');
            await expect(page.locator('h1:has-text("DenialFlow Analytics")')).toBeVisible({ timeout: 15000 });

            // Wait for data load
            log('[Test] Waiting for data load');
            await expect(page.locator('text=Loading dashboard...')).not.toBeVisible({ timeout: 20000 });

            await expect(page.locator('text=Denial Rate')).toBeVisible();
            await expect(page.locator('text=Total Charges')).toBeVisible();

            // 3. Navigation to Charges
            log('[Test] Navigating to Charges');
            await page.click('a[href="/charges"]');
            await expect(page).toHaveURL('/charges');

            // Wait for loading to finish if present
            await expect(page.locator('text=Loading charges...')).not.toBeVisible({ timeout: 20000 });

            // Use Heading role to distinguish from sidebar link
            await expect(page.getByRole('heading', { name: 'Charges & Denials' })).toBeVisible({ timeout: 10000 });

            const table = page.locator('table');
            await expect(table).toBeVisible({ timeout: 10000 });

            // Ensure we have at least one row
            const rows = table.locator('tbody tr');
            await expect(rows.first()).toBeVisible();

            // 4. View Details of first charge
            log('[Test] Clicking first charge details');
            // Logic: Click the action button of the first row, then View Details
            const firstRowActionBtn = rows.first().locator('button[data-testid^="button-actions-"]');
            await firstRowActionBtn.click();
            await expect(page.getByRole('menuitem', { name: 'View Details' })).toBeVisible();
            await page.getByRole('menuitem', { name: 'View Details' }).click();

            await expect(page).toHaveURL(/\/charges\/\d+/);
            // Charge Details page - checking for the Charge #ID heading
            await expect(page.locator('h2[data-testid="text-charge-id"]')).toBeVisible();

            // 5. Navigate to Denial Rules
            log('[Test] Navigating to Denial Rules');
            await page.click('a[href="/denial-rules"]');
            await expect(page).toHaveURL('/denial-rules');
            // Use accessible locator where possible
            await expect(page.locator('h1:has-text("Denial Rules")')).toBeVisible();

            // 6. Navigate to Settings
            log('[Test] Navigating to Settings');
            await page.click('a[href="/settings"]');
            await expect(page).toHaveURL('/settings');

            await expect(page.locator('h2:has-text("Settings")')).toBeVisible();
            // Profile Information is in a CardTitle (div)
            await expect(page.locator('div').filter({ hasText: /^Profile Information$/ }).first()).toBeVisible();

            // 7. Logout
            log('[Test] Logging out');
            // Using a more generic selector for the avatar button in header.
            // It is likely the last button in the header.
            const userMenuButton = page.locator('header button').last();
            await userMenuButton.click();

            // Menu opens, click Logout
            await page.locator('text=Log out').click();

            // Expect Login Page
            await expect(page).toHaveURL('/login');
            // Check for the "Sign In" heading (div with specific classes or just check for submit button)
            await expect(page.locator('button[data-testid="button-submit"]')).toBeVisible();
            await expect(page.locator('button[data-testid="button-submit"]')).toHaveText('Sign In');

        } catch (error) {
            log("!!!!!!!!!!!!!!!! TEST FAILED !!!!!!!!!!!!!!!!");
            log(String(error));
            log(`Current URL: ${page.url()}`);
            try {
                const bodyText = await page.innerText('body');
                log(`Page Text:\n${bodyText}`);
                const content = await page.content();
                fs.writeFileSync('error-page.html', content);
            } catch (e) { }
            throw error;
        }
    });
});
