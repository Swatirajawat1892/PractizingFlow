
import { CookieJar } from "tough-cookie";
import fetchCookie from "fetch-cookie";

// Node 18+ has native fetch.
const cookieJar = new CookieJar();
// fetch-cookie wraps the native fetch if passed, or defaults to it?
// We need to pass the native fetch to be safe.
const fetchWithCookies = fetchCookie(globalThis.fetch, cookieJar);
const BASE_URL = "http://localhost:5000";

async function runTest() {
    console.log("Starting E2E System Validation...");

    // 1. Health Check
    try {
        const health = await fetch(`${BASE_URL}/`);
        const healthText = await health.text();
        if (!healthText.includes("Faith Builder API") && !healthText.includes("Vite")) {
            // It might serve standard HTML for root in dev, but I saw "Faith Builder API" in a previous tool output for root?
            // Wait, previous output said "Faith Builder API is running". 
            console.log("Health check response:", healthText.substring(0, 50));
        }
        console.log("✅ Server is reachable");
    } catch (e) {
        console.error("❌ Server is unreachable", e);
        process.exit(1);
    }

    // 2. Register
    const testUser = {
        email: `test_${Date.now()}@example.com`,
        password: "password123",
        firstName: "Test",
        lastName: "Automation"
    };

    console.log(`Attempting registration for ${testUser.email}...`);
    const regRes = await fetchWithCookies(`${BASE_URL}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(testUser)
    });

    if (regRes.status !== 201 && regRes.status !== 200) {
        const text = await regRes.text();
        console.error(`❌ Registration failed with status ${regRes.status}: ${text}`);
        if (regRes.status === 409) {
            console.log("User might already exist. Proceeding to login.");
        } else {
            process.exit(1);
        }
    } else {
        console.log("✅ Registration successful");
    }

    // 3. Login
    console.log("Attempting login...");
    const loginRes = await fetchWithCookies(`${BASE_URL}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: testUser.email, password: testUser.password })
    });

    if (loginRes.status !== 200) {
        const text = await loginRes.text();
        console.error(`❌ Login failed: ${text}`);
        process.exit(1);
    }
    const loginData = await loginRes.json();
    console.log("✅ Login successful", loginData.user.email);

    // 4. Verify Session (Get User)
    // There isn't a direct /api/auth/me, but we can try a protected route.
    // /api/charges is protected.
    console.log("Accessing protected route /api/charges...");
    const chargesRes = await fetchWithCookies(`${BASE_URL}/api/charges`);
    if (chargesRes.status !== 200) {
        console.error(`❌ Failed to access protected route. Status: ${chargesRes.status}`);
        process.exit(1);
    }
    console.log("✅ Accessed protected route successfully");

    // 5. Test AI Endpoint (Smoke test)
    // POST /api/ai/denial-chat requires a body
    // We'll skip complex AI tests for now, just checking auth held.

    console.log("🎉 E2E Validation Passed!");
}

runTest();
