
import fetch from 'node-fetch';

async function check() {
    const res = await fetch('http://localhost:5000/register');
    const text = await res.text();
    console.log("Status:", res.status);
    console.log("Content Preview:", text.substring(0, 500));
    if (text.includes("Error")) console.log("FOUND ERROR IN TEXT");
    if (text.includes("Create Account")) console.log("FOUND Create Account");
}

check().catch(console.error);
