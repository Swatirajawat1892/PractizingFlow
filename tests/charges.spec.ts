
import { test, expect } from '@playwright/test';
import fs from 'fs';

function log(msg: string) {
    console.log(msg);
    fs.appendFileSync('e2e-charges.txt', msg + '\n');
}

test.describe('Charges Management Feature', () => {
    const timestamp = Date.now();
    const email = `charges_${timestamp}@example.com`;
    const password = 'Password@123';

    test('Charges List & Details', async ({ page }) => {
        try {
            // Register
            await page.goto('/register');
            await page.fill('input#firstName', 'Charge');
            await page.fill('input#lastName', 'Tester');
            await page.fill('input#email', email);
            await page.fill('input#password', password);
            await page.click('button[type="submit"]');
            await expect(page).toHaveURL('/');

            // Navigate to Charges
            await page.click('a[href="/charges"]');
            await expect(page).toHaveURL('/charges');
            await expect(page.getByRole('heading', { name: 'Charges & Denials' })).toBeVisible();

            // Check Search
            await expect(page.locator('input[placeholder*="Search"]')).toBeVisible();

            // Check Table
            const table = page.locator('table');
            await expect(table).toBeVisible();
            await expect(table.locator('thead tr')).toBeVisible();
            await expect(table.locator('tbody tr').first()).toBeVisible();

            // Click View Details on first item
            const firstRowAction = table.locator('tbody tr').first().locator('button[data-testid^="button-actions-"]');
            await firstRowAction.click();
            await page.getByRole('menuitem', { name: 'View Details' }).click();

            await expect(page).toHaveURL(/\/charges\/\d+/);
            await expect(page.locator('h2[data-testid="text-charge-id"]')).toBeVisible();

            // Check Tabs
            await expect(page.getByTestId('tab-overview')).toBeVisible();
            await expect(page.getByTestId('tab-financial')).toBeVisible();

            // Check Edit Button existence
            await expect(page.getByTestId('button-edit')).toBeVisible();

        } catch (error) {
            log(String(error));
            throw error;
        }
    });
});
