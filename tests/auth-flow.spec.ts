import { test, expect } from '@playwright/test';

test.describe('Authentication and User Approval Flow', () => {
    const newUser = {
        email: `test${Date.now()}@example.com`,
        password: 'password123',
        firstName: 'Test',
        lastName: 'User',
    };

    test('should allow registration, require approval, and allow admin to approve', async ({ page }) => {
        // Debug hooks
        page.on('console', msg => console.log(`PAGE LOG: ${msg.text()}`));
        page.on('pageerror', exception => console.log(`PAGE ERROR: ${exception}`));
        page.on('response', async response => {
            // Log important responses
            if (response.url().includes('/api/auth')) {
                console.log(`AUTH RESP: ${response.url()} ${response.status()}`);
            }
            if (response.status() >= 400) {
                console.log(`REQ FAILED: ${response.url()} ${response.status()}`);
            }
        });

        // 1. Register new user
        await page.goto('/register');
        await page.getByLabel('First Name').fill(newUser.firstName);
        await page.getByLabel('Last Name').fill(newUser.lastName);
        await page.getByLabel('Email').fill(newUser.email);
        await page.getByLabel('Password').fill(newUser.password);
        await page.getByRole('button', { name: 'Create Account' }).click();

        // Verify success message and redirection
        await expect(page.getByText('Registration Successful')).toBeVisible();
        // Check URL redirection
        await expect(page).toHaveURL('/login');

        // 2. Try to login as new user (should fail)
        await page.getByLabel('Email').fill(newUser.email);
        await page.getByLabel('Password').fill(newUser.password);
        await page.getByRole('button', { name: 'Sign In' }).click();

        await expect(page.getByText('Account pending approval')).toBeVisible();

        // 3. Login as Admin
        // Clear fields first
        await page.getByLabel('Email').clear();
        await page.getByLabel('Password').clear();

        await page.getByLabel('Email').fill('admin');
        await page.getByLabel('Password').fill('admin');
        await page.getByRole('button', { name: 'Sign In' }).click();

        // Handle potential login failure (if password changed) or force change password flow
        try {
            const invalidCreds = await page.getByText('Invalid email or password').isVisible({ timeout: 2000 });
            if (invalidCreds) {
                console.log('Admin login with default password failed, trying admin123');
                await page.getByLabel('Password').fill('admin123');
                await page.getByRole('button', { name: 'Sign In' }).click();
            }
        } catch (e) {
            // timeout means valid login or other error
        }

        await page.waitForLoadState('networkidle');

        // Handle Force Change Password if redirected
        if (page.url().includes('force-change-password')) {
            console.log('Force password change detected');
            await page.getByLabel('Current Password').fill('admin');
            await page.getByLabel('New Password').fill('admin123');
            await page.getByLabel('Confirm New Password').fill('admin123');
            await page.getByRole('button', { name: 'Change Password' }).click();
            await expect(page.getByText('Password changed successfully')).toBeVisible();
        }

        // Ensure we are logged in (dashboard or similar)
        await expect(page).not.toHaveURL('/login');

        // 4. Approve User
        await page.goto('/users');

        // Find the row with the new user's email
        // We filter properly to find the specific row
        const userRow = page.getByRole('row').filter({ hasText: newUser.email });

        // Open action menu
        await userRow.getByRole('button', { name: 'Open menu' }).click();

        // Click 'Approve User'
        await page.getByRole('menuitem', { name: 'Approve User' }).click();

        await expect(page.getByText('User approved successfully')).toBeVisible();

        // Logout
        // Click the avatar button in header to open menu
        // We target the avatar button in the header specifically
        await page.locator('header button.relative.rounded-full').click();
        await page.getByRole('menuitem', { name: 'Log out' }).click();
        await expect(page).toHaveURL('/login');

        // 5. Login as Approved User
        await page.getByLabel('Email').fill(newUser.email);
        await page.getByLabel('Password').fill(newUser.password);
        await page.getByRole('button', { name: 'Sign In' }).click();

        await expect(page).toHaveURL('/');
        // Check for dashboard content
        await expect(page.getByText('Welcome back')).toBeVisible();
    });
});
