---
description: Run the DenialFlow application locally
---

This workflow starts the application in development mode with a local in-memory PostgreSQL database (PGlite).

1. Install dependencies (if not already done)
```bash
npm install
```

2. Start the development server
```bash
npm run dev
```

The application will be available at http://localhost:5000.
The in-memory database is reset on every restart.
To create an account:
1. Navigate to http://localhost:5000/register
2. Fill in the form and submit.
3. Login with the created credentials.
