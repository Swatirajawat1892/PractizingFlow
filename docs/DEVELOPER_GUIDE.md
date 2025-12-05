# DenialFlow Developer Guide

## Overview

This guide provides comprehensive technical documentation for developers working on the DenialFlow medical denial management platform. It covers architecture, setup, development workflows, and best practices.

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Technology Stack](#technology-stack)
3. [Project Structure](#project-structure)
4. [Getting Started](#getting-started)
5. [Development Workflow](#development-workflow)
6. [Database Operations](#database-operations)
7. [Authentication](#authentication)
8. [API Development](#api-development)
9. [Frontend Development](#frontend-development)
10. [LLM Integration](#llm-integration)
11. [Testing](#testing)
12. [Deployment](#deployment)
13. [Troubleshooting](#troubleshooting)

---

## Architecture Overview

DenialFlow follows a modern full-stack architecture:

```
┌─────────────────────────────────────────────────────────────┐
│                        Frontend                              │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐         │
│  │   React 18  │  │ TanStack    │  │  Tailwind   │         │
│  │   + Vite    │  │   Query     │  │    CSS      │         │
│  └─────────────┘  └─────────────┘  └─────────────┘         │
└─────────────────────────────────────────────────────────────┘
                           │
                      HTTP/REST
                           │
┌─────────────────────────────────────────────────────────────┐
│                        Backend                               │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐         │
│  │  Express.js │  │  Passport   │  │   Drizzle   │         │
│  │   Server    │  │   + OIDC    │  │     ORM     │         │
│  └─────────────┘  └─────────────┘  └─────────────┘         │
└─────────────────────────────────────────────────────────────┘
                           │
┌─────────────────────────────────────────────────────────────┐
│                   Data & Services                            │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐         │
│  │ PostgreSQL  │  │  OpenAI/    │  │   Replit    │         │
│  │   (Neon)    │  │  Anthropic  │  │    Auth     │         │
│  └─────────────┘  └─────────────┘  └─────────────┘         │
└─────────────────────────────────────────────────────────────┘
```

### Key Design Principles

1. **Type Safety**: TypeScript throughout with shared types between frontend and backend
2. **Database-First**: Schema defined in TypeScript, synced to PostgreSQL via Drizzle
3. **Caching**: Aggressive caching with TanStack Query for optimal performance
4. **Security**: Session-based auth, role-based access, PHI protection
5. **Modularity**: Separated concerns with clear interfaces

---

## Technology Stack

### Frontend
| Technology | Purpose | Version |
|------------|---------|---------|
| React | UI framework | 18.x |
| Vite | Build tool & dev server | 5.x |
| TypeScript | Type safety | 5.x |
| TanStack Query | Server state management | 5.x |
| Tailwind CSS | Styling | 4.x |
| Radix UI | Accessible components | Latest |
| shadcn/ui | Component library | Latest |
| Wouter | Client-side routing | 3.x |
| Recharts | Data visualization | 2.x |

### Backend
| Technology | Purpose | Version |
|------------|---------|---------|
| Express.js | HTTP server | 4.x |
| TypeScript | Type safety | 5.x |
| Drizzle ORM | Database ORM | 0.38.x |
| Passport.js | Authentication | 0.7.x |
| openid-client | OIDC integration | 5.x |
| connect-pg-simple | Session storage | 10.x |
| Zod | Schema validation | 3.x |

### Database
| Technology | Purpose |
|------------|---------|
| PostgreSQL | Primary database (Neon-backed) |
| Drizzle Kit | Schema migrations |

### External Services
| Service | Purpose |
|---------|---------|
| Replit Auth | User authentication (OIDC) |
| OpenAI | AI recommendations |
| Anthropic | AI recommendations |
| Google AI | AI recommendations |

---

## Project Structure

```
/
├── client/                     # Frontend application
│   ├── src/
│   │   ├── components/         # Reusable UI components
│   │   │   └── ui/            # shadcn/ui components
│   │   ├── hooks/             # Custom React hooks
│   │   │   └── useAuth.ts     # Authentication hook
│   │   ├── lib/               # Utility functions
│   │   │   └── queryClient.ts # TanStack Query setup
│   │   ├── pages/             # Page components
│   │   │   ├── dashboard.tsx
│   │   │   ├── charges.tsx
│   │   │   ├── denials.tsx
│   │   │   ├── users.tsx
│   │   │   ├── settings.tsx
│   │   │   ├── carc-rarc.tsx
│   │   │   ├── denial-rules.tsx
│   │   │   └── ai-denial-assistant.tsx
│   │   ├── App.tsx            # Root component with routing
│   │   └── main.tsx           # Entry point
│   └── index.html             # HTML template
│
├── server/                     # Backend application
│   ├── db.ts                  # Database connection
│   ├── index.ts               # Server entry point
│   ├── routes.ts              # API route definitions
│   ├── storage.ts             # Data access layer
│   ├── replitAuth.ts          # Authentication setup
│   └── vite.ts                # Vite middleware integration
│
├── shared/                     # Shared code
│   └── schema.ts              # Database schema & types
│
├── docs/                       # Documentation
│   ├── DATABASE_SCHEMA.md
│   ├── USER_GUIDE.md
│   ├── API_REFERENCE.md
│   ├── DEVELOPER_GUIDE.md
│   └── ARCHITECTURE.md
│
├── drizzle.config.ts          # Drizzle configuration
├── package.json               # Dependencies
├── tsconfig.json              # TypeScript configuration
├── vite.config.ts             # Vite configuration
└── replit.md                  # Project documentation
```

---

## Getting Started

### Prerequisites

- Node.js 20+ (managed by Replit)
- PostgreSQL database (provided by Replit)
- Environment secrets configured

### Environment Variables

Required secrets in Replit:

```bash
# Automatically provided by Replit
DATABASE_URL=postgresql://...
PGHOST=...
PGPORT=...
PGUSER=...
PGPASSWORD=...
PGDATABASE=...

# Required for LLM features
LLM_API_KEY=your-openai-or-anthropic-key

# Auto-configured
REPL_ID=...
SESSION_SECRET=auto-generated
```

### Initial Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Push database schema**:
   ```bash
   npm run db:push
   ```

3. **Start development server**:
   ```bash
   npm run dev
   ```

4. **Access the application**:
   Open the Webview panel in Replit

---

## Development Workflow

### Running the Application

```bash
# Development mode with hot reload
npm run dev

# Build for production
npm run build

# Start production server
npm start
```

### Database Commands

```bash
# Push schema changes to database
npm run db:push

# Force push (for breaking changes)
npm run db:push --force

# Open Drizzle Studio (visual DB editor)
npm run db:studio

# Generate SQL migrations (if needed)
npm run db:generate
```

### Code Style

- Use TypeScript for all new code
- Follow existing patterns in the codebase
- Use meaningful variable and function names
- Add `data-testid` attributes to interactive elements
- Avoid inline styles; use Tailwind CSS classes

---

## Database Operations

### Schema Definition

All database schemas are defined in `shared/schema.ts`:

```typescript
// Example: Defining a new table
import { pgTable, varchar, boolean, timestamp, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const myTable = pgTable("my_table", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: varchar("name", { length: 100 }).notNull(),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

// Export types
export type MyTable = typeof myTable.$inferSelect;
export type InsertMyTable = typeof myTable.$inferInsert;

// Export insert schema for validation
export const insertMyTableSchema = createInsertSchema(myTable).omit({
  id: true,
  createdAt: true,
});
```

### Storage Layer

Add data access methods to `server/storage.ts`:

```typescript
// In IStorage interface
export interface IStorage {
  // Existing methods...
  
  // Add new methods
  getAllMyTable(): Promise<MyTable[]>;
  getMyTableById(id: number): Promise<MyTable | undefined>;
  createMyTable(data: InsertMyTable): Promise<MyTable>;
  updateMyTable(id: number, data: Partial<InsertMyTable>): Promise<MyTable | undefined>;
  deleteMyTable(id: number): Promise<boolean>;
}

// In DatabaseStorage class
export class DatabaseStorage implements IStorage {
  // Implement the methods
  async getAllMyTable(): Promise<MyTable[]> {
    return await db.select().from(myTable).orderBy(desc(myTable.createdAt));
  }

  async getMyTableById(id: number): Promise<MyTable | undefined> {
    const [record] = await db.select().from(myTable).where(eq(myTable.id, id));
    return record;
  }

  async createMyTable(data: InsertMyTable): Promise<MyTable> {
    const [record] = await db.insert(myTable).values(data).returning();
    return record;
  }

  async updateMyTable(id: number, data: Partial<InsertMyTable>): Promise<MyTable | undefined> {
    const [record] = await db
      .update(myTable)
      .set(data)
      .where(eq(myTable.id, id))
      .returning();
    return record;
  }

  async deleteMyTable(id: number): Promise<boolean> {
    const result = await db.delete(myTable).where(eq(myTable.id, id)).returning();
    return result.length > 0;
  }
}
```

### Best Practices

1. **Always use the storage layer** - Don't access `db` directly in routes
2. **Handle nulls gracefully** - Many fields are nullable
3. **Use transactions** for multi-table operations
4. **Index frequently queried columns**
5. **Never change ID column types** - This breaks migrations

---

## Authentication

### Overview

DenialFlow uses Replit Auth (OpenID Connect) for authentication.

### Auth Flow

```
1. User clicks "Sign In"
2. Redirect to Replit OIDC provider
3. User authenticates with Replit
4. Callback with auth code
5. Server exchanges code for tokens
6. User info extracted from tokens
7. Session created and cookie set
8. User redirected to dashboard
```

### Using Authentication in Routes

```typescript
// In server/routes.ts
import { isAuthenticated } from "./replitAuth";

// Protect a route
app.get('/api/protected', isAuthenticated, async (req: any, res) => {
  // Access user info from request
  const userId = req.user.claims.sub;
  const email = req.user.claims.email;
  
  // Fetch full user record
  const user = await storage.getUser(userId);
  
  // Check role for authorization
  if (user?.role !== 'Admin') {
    return res.status(403).json({ message: "Admin access required" });
  }
  
  // Process request...
});
```

### Using Authentication in Frontend

```typescript
// In React components
import { useAuth } from "@/hooks/useAuth";

function MyComponent() {
  const { user, isLoading, isAuthenticated, refetch } = useAuth();
  
  if (isLoading) return <div>Loading...</div>;
  if (!isAuthenticated) return <div>Please sign in</div>;
  
  return (
    <div>
      <h1>Welcome, {user?.firstName}</h1>
      {user?.role === 'Admin' && (
        <button>Admin Action</button>
      )}
    </div>
  );
}
```

---

## API Development

### Adding New Endpoints

1. Define the route in `server/routes.ts`:

```typescript
// GET endpoint
app.get('/api/my-resource', isAuthenticated, async (req, res) => {
  try {
    const data = await storage.getAllMyResource();
    res.json(data);
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ message: "Failed to fetch data" });
  }
});

// POST endpoint with validation
app.post('/api/my-resource', isAuthenticated, async (req, res) => {
  try {
    const { name, value } = req.body;
    
    // Validate required fields
    if (!name || !value) {
      return res.status(400).json({ message: "Name and value are required" });
    }
    
    const data = await storage.createMyResource({ name, value });
    res.status(201).json(data);
  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ message: "Failed to create resource" });
  }
});
```

2. Add storage methods (see Database Operations)

3. Call from frontend:

```typescript
// Using TanStack Query
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

// Fetch data
const { data, isLoading } = useQuery({
  queryKey: ["/api/my-resource"],
});

// Mutate data
const queryClient = useQueryClient();
const mutation = useMutation({
  mutationFn: async (newData: any) => {
    const res = await apiRequest("POST", "/api/my-resource", newData);
    return res.json();
  },
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: ["/api/my-resource"] });
  },
});
```

---

## Frontend Development

### Creating New Pages

1. Create page component in `client/src/pages/`:

```typescript
// client/src/pages/my-page.tsx
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";

export default function MyPage() {
  const { data, isLoading } = useQuery({
    queryKey: ["/api/my-resource"],
  });

  if (isLoading) {
    return <div>Loading...</div>;
  }

  return (
    <div className="container mx-auto py-6">
      <Card>
        <CardHeader>
          <CardTitle data-testid="page-title">My Page</CardTitle>
        </CardHeader>
        <CardContent>
          {/* Content here */}
          <Button data-testid="button-action">
            Click Me
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
```

2. Add route in `client/src/App.tsx`:

```typescript
import MyPage from "@/pages/my-page";

// In the Router component
<Route path="/my-page" component={MyPage} />
```

3. Add navigation link in sidebar/menu.

### Component Guidelines

1. **Use shadcn/ui components** from `@/components/ui/`
2. **Add data-testid attributes** to all interactive elements
3. **Handle loading states** with skeletons or spinners
4. **Handle error states** with user-friendly messages
5. **Use Tailwind CSS** for styling
6. **Use toast notifications** for user feedback

### Data TestID Convention

```typescript
// Interactive elements: {action}-{target}
data-testid="button-submit"
data-testid="button-add-user"
data-testid="input-email"
data-testid="select-role"

// Display elements: {type}-{content}
data-testid="text-username"
data-testid="badge-status"

// Dynamic elements: {type}-{description}-{id}
data-testid={`row-user-${user.id}`}
data-testid={`card-denial-${denial.id}`}
```

---

## LLM Integration

### Overview

DenialFlow integrates with multiple LLM providers for AI-powered recommendations:

- **OpenAI**: GPT-4, GPT-4o-mini
- **Anthropic**: Claude 3 Opus, Sonnet, Haiku
- **Google**: Gemini 1.5 Pro, Flash

### Configuration

LLM settings are stored in the database and API keys in environment secrets:

```typescript
// LLM Settings table fields
{
  provider: "openai",      // openai, anthropic, google
  model: "gpt-4o-mini",
  temperature: 0.7,
  maxTokens: 1000,
  systemPrompt: "Custom prompt...",
  isActive: true
}
```

### Calling LLM Providers

See `server/routes.ts` for implementation:

```typescript
// OpenAI
const response = await fetch('https://api.openai.com/v1/chat/completions', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    model: settings.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: settings.temperature,
    max_tokens: settings.maxTokens
  })
});

// Anthropic
const response = await fetch('https://api.anthropic.com/v1/messages', {
  method: 'POST',
  headers: {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    model: settings.model,
    max_tokens: settings.maxTokens,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }]
  })
});

// Google
const response = await fetch(
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature, maxOutputTokens }
    })
  }
);
```

### PHI Protection

**CRITICAL**: Never send patient personal information to LLMs:

```typescript
// ALLOWED (billing/clinical data only):
const context = {
  cptCode: "99213",
  icdCodes: ["E11.9", "I10"],
  carcCode: "CO-45",
  rarcCode: "MA04",
  chargeAmount: "150.00",
  payerName: "Blue Cross"
};

// FORBIDDEN (PHI):
// - Patient name
// - Date of birth
// - SSN
// - Address
// - Phone number
// - Medical record number
```

### Response Caching

LLM responses are cached in `carc_rarc_llm_cache` table to minimize API costs:

```typescript
// Check cache first
const cached = await storage.getLlmCache(carcCode, rarcCode);
if (cached.length > 0) {
  return cached[0].llmResponse;
}

// Generate new response and cache it
const response = await callLLM(...);
await storage.createLlmCache({
  carcCode,
  rarcCode,
  llmModel: `${provider}/${model}`,
  llmResponse: response,
  tokenUsage,
  responseTimeMs
});
```

### AI Denial Assistant Analytics

The AI Denial Assistant has access to comprehensive denial analytics through the storage layer. These methods aggregate data without exposing PHI:

```typescript
// Available analytics methods in storage.ts
interface IStorage {
  // Analytics for AI Assistant (all exclude PHI)
  getDenialsByProvider(limit?: number): Promise<ProviderDenialStats[]>;
  getDenialsByCptCode(limit?: number): Promise<CptDenialStats[]>;
  getDenialsByPayer(limit?: number): Promise<PayerDenialStats[]>;
  getDenialsByFacility(limit?: number): Promise<FacilityDenialStats[]>;
  getDenialsByAgingBucket(): Promise<AgingDenialStats[]>;
  getDenialTrends(months?: number): Promise<MonthlyTrendStats[]>;
  getDenialsByCarcCode(limit?: number): Promise<CarcDenialStats[]>;
  getDenialsByRarcCode(limit?: number): Promise<RarcDenialStats[]>;
  getComprehensiveAnalytics(): Promise<ComprehensiveAnalytics>;
}
```

**Example: Adding a new analytics method**

```typescript
// In server/storage.ts
async getDenialsByProvider(limit: number = 10): Promise<ProviderDenialStats[]> {
  const results = await db
    .select({
      providerName: chargesReportData.performingProviderName,
      denialCount: sql<number>`count(*)::int`,
      totalAmount: sql<string>`coalesce(sum(${chargesReportData.denialAmount}), 0)::text`,
    })
    .from(chargesReportData)
    .where(
      and(
        isNotNull(chargesReportData.performingProviderName),
        gt(chargesReportData.denialAmount, "0")
      )
    )
    .groupBy(chargesReportData.performingProviderName)
    .orderBy(desc(sql`count(*)`))
    .limit(limit);

  return results;
}
```

**Using analytics in the AI Chat endpoint:**

```typescript
// In server/routes.ts - denial-chat endpoint
const analytics = await storage.getComprehensiveAnalytics();

// Inject into system prompt
const systemPrompt = `You have access to denial analytics:
- Top providers: ${JSON.stringify(analytics.byProvider)}
- Top CPT codes: ${JSON.stringify(analytics.byCptCode)}
- Top payers: ${JSON.stringify(analytics.byPayer)}
...`;
```

**Analytics Performance Considerations:**

For optimal performance at scale, consider adding database indexes:

```sql
-- Recommended indexes for analytics queries
CREATE INDEX idx_charges_provider ON charges_report_data(performing_provider_name);
CREATE INDEX idx_charges_cpt ON charges_report_data(cpt_code);
CREATE INDEX idx_charges_payer ON charges_report_data(insurance_company_name);
CREATE INDEX idx_charges_facility ON charges_report_data(facility_name);
CREATE INDEX idx_charges_denial ON charges_report_data(denial_amount);
```

---

## Testing

### Running Tests

```bash
# E2E tests with Playwright
npm run test

# Watch mode
npm run test:watch
```

### Writing Tests

Use Playwright for E2E testing:

```typescript
import { test, expect } from '@playwright/test';

test('should display dashboard metrics', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="button-sign-in"]');
  
  // Wait for dashboard
  await expect(page.locator('[data-testid="text-total-denials"]')).toBeVisible();
  
  // Verify metrics are displayed
  await expect(page.locator('[data-testid="card-denial-amount"]')).toContainText('$');
});
```

### Test Guidelines

1. Use `data-testid` attributes for element selection
2. Test user flows, not implementation details
3. Mock external API calls (LLM providers)
4. Use unique test data (nanoid) to avoid conflicts
5. Clean up test data after tests

---

## Deployment

### Publishing on Replit

1. Ensure all tests pass
2. Build the application:
   ```bash
   npm run build
   ```
3. Click "Deploy" in Replit
4. Configure domain settings
5. Monitor deployment logs

### Environment Configuration

Production environment variables are managed separately in Replit's Secrets panel.

### Health Checks

The application exposes health endpoints:
- `GET /api/auth/user` - Auth health
- `GET /api/charges` - Database connectivity

---

## Troubleshooting

### Common Issues

#### Database Connection Errors

```
Error: Connection refused
```

**Solution**: Ensure DATABASE_URL is configured and the Replit database is running.

#### Authentication Failures

```
Error: OIDC configuration failed
```

**Solution**: Verify REPL_ID is set and Replit Auth is enabled.

#### LLM API Errors

```
Error: OpenAI API error: Invalid API key
```

**Solution**: Check LLM_API_KEY secret is set correctly.

#### Schema Sync Errors

```
Error: column "x" does not exist
```

**Solution**: Run `npm run db:push` to sync schema.

### Debugging Tips

1. **Check workflow logs** in Replit console
2. **Use browser DevTools** for frontend issues
3. **Add console.log** statements temporarily
4. **Check database** with Drizzle Studio (`npm run db:studio`)
5. **Review error responses** in Network tab

### Getting Help

1. Check this documentation
2. Review inline code comments
3. Search existing issues
4. Contact the development team

---

## Contributing

### Code Review Checklist

- [ ] TypeScript types are correct
- [ ] Error handling is present
- [ ] Loading states are handled
- [ ] data-testid attributes added
- [ ] PHI is not exposed
- [ ] Documentation updated if needed

### Commit Guidelines

Use conventional commits:
```
feat: add denial rules configuration
fix: resolve user lock state persistence
docs: update API reference
refactor: simplify storage layer
```

---

*Last Updated: December 2024*
