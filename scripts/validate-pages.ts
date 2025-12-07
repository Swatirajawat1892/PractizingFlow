
import fetch from 'node-fetch';
import fetchCookie from 'fetch-cookie';
import { randomBytes } from 'crypto';

const client = fetchCookie(fetch);
const BASE_URL = 'http://localhost:5000';

async function run() {
    console.log("🚀 Starting Pages Validation (node-fetch)...");

    // 1. Health
    const healthRes = await client(`${BASE_URL}/api/health`);
    if (healthRes.status !== 200) {
        console.error("❌ Health check failed");
        process.exit(1);
    }
    console.log("✅ Health check passed");

    // 2. Register & Login
    const email = `valpw_${Date.now()}@example.com`;
    const password = "password123";

    console.log(`👤 Registering ${email}...`);
    const regRes = await client(`${BASE_URL}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, firstName: "Val", lastName: "Test" })
    });

    if (regRes.status !== 200 && regRes.status !== 201) {
        const txt = await regRes.text();
        console.error(`❌ Registration failed: ${regRes.status}`, txt);
        process.exit(1);
    }
    console.log("✅ Registration successful (Auto-login)");

    const meRes = await client(`${BASE_URL}/api/user`);
    const me = await meRes.json();
    console.log(`ℹ️ Current User Role: ${me.role}`);

    // 3. Settings: Change Password
    console.log("🔒 Testing Change Password...");
    const newPassword = "newpassword456";
    const changePwRes = await client(`${BASE_URL}/api/auth/change-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            currentPassword: password,
            newPassword: newPassword
        })
    });

    if (changePwRes.status === 200) {
        console.log("✅ Password change endpoint returned 200");

        // Explicit Logout
        await client(`${BASE_URL}/api/auth/logout`, { method: "POST" });

        // Re-login with NEW password
        console.log("🔑 Verifying login with new password...");
        const loginRes = await client(`${BASE_URL}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: email, password: newPassword })
        });

        if (loginRes.status === 200) {
            console.log("✅ Login with new password successful");
        } else {
            console.error(`❌ Login with new password failed: ${loginRes.status}`);
            // Login with old password?
            const oldLoginRes = await client(`${BASE_URL}/api/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: email, password: password })
            });
            if (oldLoginRes.status === 200) {
                console.error(" ...Login with OLD password still works!");
            }
            process.exit(1);
        }
    } else {
        const errorText = await changePwRes.text();
        console.error(`❌ Change password failed: ${changePwRes.status} - ${errorText}`);
        process.exit(1);
    }

    // 4. Denial Rules
    console.log("📜 Testing Denial Rules...");
    const ruleData = {
        carcCode: "96",
        groupCode: "CO",
        isDenial: true,
        category: "Medical Necessity",
        notes: "Validation Script Rule"
    };

    const createRuleRes = await client(`${BASE_URL}/api/denial-rules`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ruleData)
    });

    if (createRuleRes.status === 200 || createRuleRes.status === 201) {
        console.log("✅ Created Denial Rule");
        const rule = await createRuleRes.json();
        const ruleId = rule.id;

        // Update
        const updateRuleRes = await client(`${BASE_URL}/api/denial-rules/${ruleId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ notes: "Updated Notes" })
        });
        if (updateRuleRes.status === 200) {
            console.log("✅ Updated Denial Rule");
        } else {
            console.error("❌ Update Denial Rule failed");
        }

        // Delete
        const deleteRuleRes = await client(`${BASE_URL}/api/denial-rules/${ruleId}`, { method: "DELETE" });
        if (deleteRuleRes.status === 200) {
            console.log("✅ Deleted Denial Rule");
        } else {
            console.error("❌ Delete Denial Rule failed");
        }
    } else {
        console.error(`❌ Create Denial Rule failed: ${createRuleRes.status}`);
    }

    // 5. User Management Role Check
    console.log("👥 Testing User Management (Role Check)...");
    const createUserRes = await client(`${BASE_URL}/api/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            email: `invited_${Date.now()}@example.com`,
            firstName: "Invited",
            lastName: "User"
        })
    });

    if (me.role !== 'Admin') {
        if (createUserRes.status === 403) {
            console.log("✅ Verified Non-Admins cannot create users (403 Forbidden)");
        } else {
            console.error(`❌ Unexpected status for non-admin creating user: ${createUserRes.status}`);
        }
    } else {
        if (createUserRes.status === 201) {
            console.log("✅ Admin successfully created user");
        }
    }

    console.log("🎉 Validation Complete!");
}

run().catch(console.error);
