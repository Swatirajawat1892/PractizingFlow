
import { test, expect } from '@playwright/test';
import fs from 'fs';
import { loginAsAdmin } from './utils';

function log(msg: string) {
    console.log(msg);
    fs.appendFileSync('e2e-logs.txt', msg + '\n');
}

test.describe('AI Assistant & Denial Management E2E', () => {

    test('AI Assistant Chat and Charge Analysis', async ({ page }) => {
        try {
            page.on('console', msg => log(`PAGE LOG: ${msg.text()}`));
            page.on('pageerror', exception => log(`PAGE ERROR: ${exception}`));

            // 1. Login
            log('[AI Test] Logging in as Admin');
            await loginAsAdmin(page);

            // 2. Navigate to AI Assistant
            log('[AI Test] Navigating to AI Assistant');
            await page.goto('/ai-assistant');
            await expect(page.getByTestId('page-title')).toContainText('AI Denial Assistant');

            // Check for initial message or at least the input field
            await expect(page.locator('input[data-testid="chat-input"]')).toBeVisible();

            // 3. Test Chat Interaction (Mock Mode)
            log('[AI Test] Testing Chat Interaction');
            const question = "What is the top denial reason?";
            await page.fill('input[data-testid="chat-input"]', question);
            await page.click('button[data-testid="send-button"]');

            // Check for user message
            await expect(page.locator('div').filter({ hasText: question }).last()).toBeVisible();

            // Check for AI response (Mock mode response)
            // The mock response contains "demo mode" or specific sample data text
            log('[AI Test] Waiting for AI response');
            // Relaxed check: Look for any new message that is NOT the user message
            // or just assume if it doesn't crash it works? Better to have some text check.
            // Mock mode usually returns something about "demo"
            await expect(page.locator('div').filter({ hasText: "demo mode" }).first()).toBeVisible({ timeout: 15000 });

            // 4. Test Quick Actions
            log('[AI Test] Testing Quick Actions');
            // Assuming button exists
            if (await page.getByTestId('action-view-denials').isVisible()) {
                await page.click('button[data-testid="action-view-denials"]');
                await expect(page).toHaveURL('/denials');
                await expect(page.locator('h1')).toContainText('Denials Workbench');
            }

            // 5. Test Charge Details AI Generation
            log('[AI Test] Navigating to Charge Details for AI Analysis');
            // Go to charges list first
            await page.goto('/charges');
            // Click first charge details (reusing logic from e2e.spec.ts)
            const table = page.locator('table');
            await expect(table).toBeVisible();
            const rows = table.locator('tbody tr');
            await expect(rows.first()).toBeVisible();

            const firstRowActionBtn = rows.first().locator('button[data-testid^="button-actions-"]');
            await firstRowActionBtn.click();
            await page.getByRole('menuitem', { name: 'View Details' }).click();

            await expect(page).toHaveURL(/\/charges\/\d+/);

            // Check if charge is denied to see the AI button
            const isDenied = await page.getByTestId('badge-denied').isVisible();
            if (isDenied) {
                log('[AI Test] Charge is denied, checking AI features');

                // If "Generate AI Recommendations" button is present, click it
                if (await page.getByTestId('button-generate-ai').isVisible()) {
                    await page.click('button[data-testid="button-generate-ai"]');
                    // Wait for it to become "AI-Generated Recommendations" or show toast
                    await expect(page.locator('text=AI-Generated Recommendations')).toBeVisible({ timeout: 15000 });
                }
            } else {
                log('[AI Test] First charge is not denied, skipping specific AI generation test for this charge');
            }

        } catch (error) {
            log("!!!!!!!!!!!!!!!! TEST FAILED !!!!!!!!!!!!!!!!");
            log(String(error));
            try {
                const content = await page.content();
                fs.writeFileSync('error-page-ai.html', content);
            } catch (e) { }
            throw error;
        }
    });
});
