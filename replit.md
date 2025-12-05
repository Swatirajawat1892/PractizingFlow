# DenialFlow - Medical Denial Management System

## Overview

DenialFlow is an AI-powered medical denial management and analytics platform designed to streamline revenue cycle management for healthcare organizations. The application provides real-time insights into claim denials, financial impact tracking, and intelligent denial identification based on CARC (Claim Adjustment Reason Code) and RARC (Remittance Advice Remark Code) standards.

The system enables healthcare administrators and analysts to track denial rates, identify trends, monitor patient cases, and manage user permissions across teams. Built as a full-stack web application, it combines a modern React frontend with an Express backend and PostgreSQL database.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Frontend Architecture

**Framework & Build System**
- React 18 with TypeScript for type-safe component development
- Vite as the build tool and development server for fast HMR (Hot Module Replacement)
- Wouter for client-side routing (lightweight alternative to React Router)
- TanStack Query (React Query) for server state management, caching, and data synchronization

**UI Component Library**
- Radix UI primitives for accessible, unstyled components (dialogs, dropdowns, menus, etc.)
- shadcn/ui design system with "new-york" style variant
- Tailwind CSS v4 for utility-first styling with CSS variables for theming
- Recharts for data visualization (bar charts, pie charts for denial analytics)

**State Management Approach**
- Server state handled by TanStack Query with aggressive caching (staleTime: Infinity)
- Component-level state with React hooks (useState, useEffect)
- Authentication state managed through custom useAuth hook
- No global client state management library (Redux/Zustand) - relying on React Query for server state

**Key Design Decisions**
- Custom meta images plugin for Open Graph tags on Replit deployments
- Path aliases configured for clean imports (@/, @shared/, @assets/)
- Error boundary integration with Replit's runtime error modal plugin
- Mobile-responsive design with breakpoint utilities

### Backend Architecture

**Server Framework**
- Express.js as the web server framework
- TypeScript throughout for type safety
- ESM (ES Modules) instead of CommonJS for modern JavaScript support

**API Design Pattern**
- RESTful API endpoints under `/api` prefix
- Resource-based routing (charges, users, auth)
- Middleware-based request logging with timestamps
- JSON body parsing with raw body preservation for webhooks

**Authentication & Authorization**
- Local email/password authentication using Passport.js with passport-local strategy
- Session-based authentication stored in PostgreSQL
- Secure password hashing with bcrypt (cost factor: 10)
- Role-based access control (Admin, Analyst, Viewer roles)
- Account lockout after 5 failed login attempts
- Password reset via email with secure hashed tokens (SHA-256)
- Reset tokens expire after 1 hour for security

**Session Management**
- PostgreSQL-backed session storage using connect-pg-simple
- 7-day session TTL (Time To Live)
- HTTP-only, secure cookies for production security
- Custom session store configuration tied to DATABASE_URL

**Build & Deployment**
- Custom esbuild-based build script for server bundling
- Selective dependency bundling (allowlist approach) to reduce cold start times
- Separate client and server build processes
- Static file serving from dist/public directory

### Data Storage

**Database Technology**
- PostgreSQL as the primary relational database
- Drizzle ORM for type-safe database queries and schema management
- Connection pooling via node-postgres (pg) for efficient connection reuse

**Schema Design**
- `sessions` table: Stores Express session data (required for authentication)
- `users` table: Stores user profiles with local authentication (id, email, passwordHash, name, role, timestamps, passwordResetToken, passwordResetExpires)
- `charges_report_data` table: Comprehensive medical billing data with 150+ columns including:
  - Charge and claim information (amounts, dates, CPT codes)
  - Patient demographics (name, DOB, billing ID)
  - Insurance/payer details (company name, type)
  - Denial tracking (denial amount, reason codes, adjustment codes)
  - Provider and facility information
  - Aging buckets for receivables management
- `carc` table: CARC (Claim Adjustment Reason Code) master codes
- `rarc` table: RARC (Remittance Advice Remark Code) master codes
- `carc_rarc_link` table: Links between CARC and RARC code combinations
- `carc_rarc_action` table: Recommended actions for CARC/RARC combinations
- `carc_rarc_llm_cache` table: Cached AI-generated action recommendations
- `carc_group_rule` table: Group rules for CARC code categories
- `denial_llm_history` table: History of AI-generated denial resolutions

**Data Migration Strategy**
- Drizzle Kit for schema migrations (stored in ./migrations directory)
- Schema defined in TypeScript (shared/schema.ts) and synced to database
- Push-based deployment with `npm run db:push`

**Key Design Decisions**
- Normalized schema with nullable fields for flexibility
- Separate User model from authentication claims (allows local role management)
- Auto-incrementing integer IDs for charges, UUID for users
- Date fields for temporal queries and aging calculations
- Decimal precision for monetary values (19,4 precision)

### External Dependencies

**Email Service (Optional)**
- Resend API for transactional emails (password reset)
- Falls back to console logging if RESEND_API_KEY not configured
- Environment variable: RESEND_API_KEY for email delivery
- Environment variable: FROM_EMAIL for sender address (optional)

**Database Service**
- PostgreSQL database provisioned through Replit
- Connection via DATABASE_URL environment variable
- Required for both session storage and application data

**Development Tools (Replit-specific)**
- @replit/vite-plugin-cartographer: Code navigation and mapping
- @replit/vite-plugin-dev-banner: Development mode indicator
- @replit/vite-plugin-runtime-error-modal: Enhanced error reporting

**Environment Variables Required**
- `DATABASE_URL`: PostgreSQL connection string
- `SESSION_SECRET`: Secret key for session encryption
- `NODE_ENV`: Environment flag (development/production)
- `RESEND_API_KEY`: (Optional) Resend API key for sending password reset emails
- `FROM_EMAIL`: (Optional) Sender email address for password reset emails

**Third-Party Libraries**
- date-fns: Date manipulation and formatting
- nanoid: Unique ID generation for cache busting
- zod: Runtime type validation and schema parsing
- drizzle-zod: Bridge between Drizzle ORM and Zod schemas

**LLM Integration**
- Supports multiple AI providers: OpenAI, Anthropic, Google
- Configurable models per provider with temperature and max token controls
- Custom system prompts for denial resolution recommendations
- API key stored securely in environment secrets (LLM_API_KEY)
- Response caching in `carc_rarc_llm_cache` table to minimize API costs
- Settings stored in `llm_settings` database table per-user

**AI Denial Assistant (Enhanced)**
- Interactive chat interface for denial management questions
- Comprehensive data analytics capabilities:
  - Provider analysis (top providers with most denials)
  - CPT code analysis (highest denied procedure codes)
  - Payer analysis (denial rates by insurance company)
  - Facility analysis (denials by location)
  - Aging distribution (denial amounts by aging bucket)
  - Monthly trends (denial patterns over time)
  - CARC/RARC breakdowns (reason code analysis)
- Privacy-first design: All analytics exclude PHI (patient names, DOB, SSN, addresses, phone numbers)
- Data-driven responses based on real denial data
- Suggested prompts for common questions
- Route: `/ai-assistant` (sidebar: "AI Assistant")

**Denial Rules Management**
- Configure which CARC+RARC combinations should be classified as denials
- Rules can apply to specific CARC+RARC pairs or to any RARC with a given CARC
- Categories for organizing rules (Medical Necessity, Authorization Required, etc.)
- Priority ordering and active/inactive status for rule management
- Quick toggle switch for denial status changes

**API Key System for External Integrations**
- Secure API keys for programmatic access from external applications
- Key format: `dk_live_<prefix>_<secret>` with bcrypt hashing (raw keys never stored)
- Three permission scopes: `read_only`, `read_write`, `admin`
- Key rotation with configurable grace period (both old and new keys work during transition)
- Key revocation for immediate access termination
- Usage tracking with last used timestamps and request counts
- Optional key expiration dates for time-limited access
- Admin-only management endpoints at `/api/api-keys`
- Middleware supports both session auth (web) and API key auth (programmatic)

**Optional Integrations**
- The attached_assets folder contains SQL Server schema definitions, suggesting potential data migration from legacy SQL Server systems
- Schema indicates healthcare billing system integration (CPT codes, claim IDs, remittance data)