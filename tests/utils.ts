import { Page, expect } from '@playwright/test';

export async function loginAsAdmin(page: Page) {
    page.on('response', response => {
        if (response.url().includes('/api/auth')) {
            console.log(`[Network] ${response.status()} ${response.url()}`);
        }
    });

    console.log('[loginAsAdmin] Navigating to /login');
    await page.goto('/login');
    await page.waitForLoadState('domcontentloaded');
    // Wait for hydration
    await page.waitForTimeout(1000);

    console.log('[loginAsAdmin] Filling credentials');
    await page.getByLabel('Email').fill('admin');
    await page.getByLabel('Password').fill('admin');

    console.log('[loginAsAdmin] Clicking Sign In (Force)');
    // await page.getByRole('button', { name: 'Sign In' }).click({ force: true });

    // Explicitly submit form via JS to bypass overlay/interception issues
    await page.evaluate(() => {
        const form = document.querySelector('form');
        if (form) form.requestSubmit();
    });

    // Wait for either success redirection or failure message
    // We expect success or force change password or invalid creds
    try {
        // Wait up to 5s for URL to NOT be /login. 
        // If it changes to /force-change-password or /, we are good.
        // If it stays /login, it might be invalid creds or lag.
        await expect(page).not.toHaveURL(/\/login$/, { timeout: 5000 });
        console.log('[loginAsAdmin] Initial navigation occurred');
    } catch (e) {
        console.log('[loginAsAdmin] URL did not change. Checking for errors.');

        const invalid = await page.getByText('Invalid email or password').isVisible().catch(() => false);
        if (invalid) {
            console.log('[loginAsAdmin] Invalid credentials, trying "admin123"');
            await page.getByLabel('Password').fill('admin123');
            await page.getByRole('button', { name: 'Sign In' }).click({ force: true });
            // Expect it to change now
            await expect(page).not.toHaveURL(/\/login$/, { timeout: 10000 });
        } else {
            console.log('[loginAsAdmin] No invalid credential message. Page might be stuck.');
            // Log body text for debug
            console.log(await page.innerText('body'));
            throw e;
        }
    }

    // Handle Force Change Password
    if (page.url().includes('force-change-password')) {
        console.log('[loginAsAdmin] Force change password detected');
        await page.getByLabel('Current Password').fill('admin');
        await page.getByLabel('New Password').fill('admin123');
        await page.getByLabel('Confirm New Password').fill('admin123');
        await page.getByRole('button', { name: 'Change Password' }).click();
    }

    await expect(page).toHaveURL('/', { timeout: 15000 });
    console.log('[loginAsAdmin] Login complete');
}
