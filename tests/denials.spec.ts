
import { test, expect } from '@playwright/test';
import fs from 'fs';

function log(msg: string) {
    console.log(msg);
    fs.appendFileSync('e2e-denials.txt', msg + '\n');
}

test.describe('Denials Workbench Feature', () => {
    const timestamp = Date.now();
    const email = `denials_${timestamp}@example.com`;
    const password = 'Password@123';

    test('Denials Workbench & Filtering', async ({ page }) => {
        try {
            // Register
            await page.goto('/register');
            await page.fill('input#firstName', 'Denial');
            await page.fill('input#lastName', 'Tester');
            await page.fill('input#email', email);
            await page.fill('input#password', password);
            await page.click('button[type="submit"]');
            await expect(page).toHaveURL('/');

            // Navigate to Denials Workbench
            await page.click('a[href="/denials"]');
            await expect(page).toHaveURL('/denials');
            await expect(page.locator('h1')).toContainText('Denials Workbench');

            // Verify KPI Stats in Denials Page
            await expect(page.locator('text=Actual Denials')).toBeVisible();
            await expect(page.locator('text=Denial Rate')).toBeVisible();

            // Check Table or "No denied claims found"
            const tableOrEmpty = page.locator('table').or(page.locator('text=No denied claims found'));
            await expect(tableOrEmpty).toBeVisible({ timeout: 10000 });

            if (await page.locator('table').isVisible()) {
                const table = page.locator('table');
                await expect(table.locator('th').filter({ hasText: 'Patient' })).toBeVisible();
                await expect(table.locator('th').filter({ hasText: 'Amount' })).toBeVisible();
            }

        } catch (error) {
            log(String(error));
            throw error;
        }
    });

    test('Denial Rules Configuration', async ({ page }) => {
        try {
            const emailRules = `rules_${Date.now()}@example.com`;
            await page.goto('/register');
            await page.fill('input#firstName', 'Rules');
            await page.fill('input#lastName', 'Tester');
            await page.fill('input#email', emailRules);
            await page.fill('input#password', password);
            await page.click('button[type="submit"]');

            // Navigate to Denial Rules
            await page.click('a[href="/denial-rules"]');
            await expect(page).toHaveURL('/denial-rules');
            await expect(page.locator('h1')).toContainText('Denial Rules');

            // Verify table of rules exists (or empty message if applicable)
            await expect(page.locator('table').or(page.locator('text=No denial rules configured yet'))).toBeVisible({ timeout: 10000 });

            // Check CARC/RARC Master link
            await page.click('a[href="/carc-rarc"]');
            await expect(page).toHaveURL('/carc-rarc');
            await expect(page.locator('h1')).toContainText('CARC/RARC Master');

            await expect(page.getByRole('tab', { name: 'CARC Codes' })).toBeVisible();
            await expect(page.getByRole('tab', { name: 'RARC Codes' })).toBeVisible();

        } catch (error) {
            log(String(error));
            throw error;
        }
    });
});
