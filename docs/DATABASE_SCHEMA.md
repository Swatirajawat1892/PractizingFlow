# DenialFlow Database Schema Documentation

## Overview

DenialFlow uses PostgreSQL as its primary database, with Drizzle ORM for type-safe database operations. The schema is designed to support comprehensive medical denial management, including claim tracking, CARC/RARC code management, AI-powered recommendations, and user administration.

## Database Configuration

- **Database**: PostgreSQL (Neon-backed on Replit)
- **ORM**: Drizzle ORM with `drizzle-zod` for schema validation
- **Connection**: Environment variable `DATABASE_URL`
- **Session Storage**: PostgreSQL-backed sessions via `connect-pg-simple`

---

## Table Schemas

### 1. Sessions Table (`sessions`)

**Purpose**: Stores Express session data for authenticated users. Required for Replit Auth integration.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `sid` | VARCHAR | PRIMARY KEY | Session identifier |
| `sess` | JSONB | NOT NULL | Session data object |
| `expire` | TIMESTAMP | NOT NULL, INDEXED | Session expiration timestamp |

**Indexes**:
- `IDX_session_expire` on `expire` column for efficient session cleanup

**SQL**:
```sql
CREATE TABLE sessions (
  sid VARCHAR PRIMARY KEY,
  sess JSONB NOT NULL,
  expire TIMESTAMP NOT NULL
);
CREATE INDEX IDX_session_expire ON sessions(expire);
```

---

### 2. Users Table (`users`)

**Purpose**: Stores user accounts with role-based access control and account management features.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | VARCHAR | PRIMARY KEY, DEFAULT uuid | Unique user identifier (from OIDC sub claim) |
| `email` | VARCHAR | UNIQUE | User's email address |
| `first_name` | VARCHAR | - | User's first name |
| `last_name` | VARCHAR | - | User's last name |
| `profile_image_url` | VARCHAR | - | URL to user's profile picture |
| `role` | VARCHAR | DEFAULT 'Viewer' | User role: Admin, Analyst, or Viewer |
| `department` | VARCHAR | - | User's department |
| `phone` | VARCHAR | - | Contact phone number |
| `is_active` | BOOLEAN | DEFAULT true | Whether account is active |
| `is_locked` | BOOLEAN | DEFAULT false | Whether account is locked |
| `locked_at` | TIMESTAMP | - | When account was locked |
| `locked_by` | VARCHAR | - | ID of admin who locked the account |
| `login_attempts` | INTEGER | DEFAULT 0 | Failed login attempt counter |
| `last_login_at` | TIMESTAMP | - | Last successful login timestamp |
| `notes` | TEXT | - | Administrative notes about user |
| `created_at` | TIMESTAMP | DEFAULT NOW() | Account creation timestamp |
| `updated_at` | TIMESTAMP | DEFAULT NOW() | Last update timestamp |

**Roles**:
- **Admin**: Full system access, user management, settings configuration
- **Analyst**: Can view/edit charges and denials, run analytics
- **Viewer**: Read-only access to dashboards and reports

---

### 3. Charges Report Data Table (`charges_report_data`)

**Purpose**: Comprehensive medical billing and denial data matching SQL Server schema with 80+ columns.

#### Core Charge Fields

| Column | Type | Description |
|--------|------|-------------|
| `id` | INTEGER | Auto-incrementing primary key |
| `charge_id` | INTEGER | External charge identifier |
| `charge_post_date` | DATE | Date charge was posted |
| `dos_date` | DATE | Date of service |
| `cpt_code` | VARCHAR(10) | CPT procedure code |
| `description` | VARCHAR(200) | Charge description |
| `charge_amount` | DECIMAL(19,4) | Original charge amount |
| `payment` | DECIMAL(19,4) | Payment received |
| `adjustment` | DECIMAL(19,4) | Adjustment amount |
| `due_amount` | DECIMAL(19,4) | Amount still due |
| `denial_amount` | DECIMAL(19,4) | Amount denied |

#### Aging Information

| Column | Type | Description |
|--------|------|-------------|
| `aging` | VARCHAR(35) | Aging bucket |
| `aging_text` | VARCHAR(35) | Aging description |
| `aging_by_post_date` | VARCHAR(50) | Aging calculated from post date |
| `aging_by_post_date_text` | VARCHAR(50) | Aging text by post date |
| `date_30` | DATE | 30-day aging milestone |
| `date_60` | DATE | 60-day aging milestone |
| `date_90` | DATE | 90-day aging milestone |
| `date_120` | DATE | 120-day aging milestone |

#### Denial Reason Codes

| Column | Type | Description |
|--------|------|-------------|
| `adjustment_code` | VARCHAR(100) | Adjustment code |
| `denial` | VARCHAR(50) | Denial flag/status |
| `reason_code1` - `reason_code4` | VARCHAR(20) | CARC reason codes (up to 4) |
| `remark_code1` - `remark_code4` | VARCHAR(20) | RARC remark codes (up to 4) |
| `remark_codes` | VARCHAR(200) | Combined remark codes |
| `reason_code_description` | VARCHAR(2000) | Description of reason codes |
| `remark1_desc` - `remark4_desc` | VARCHAR(500) | Individual remark descriptions |

#### Patient Information

| Column | Type | Description |
|--------|------|-------------|
| `patient_id` | INTEGER | Patient identifier |
| `patient_case_id` | INTEGER | Patient case identifier |
| `billing_id` | VARCHAR(20) | Billing identifier |
| `first_name` | VARCHAR(100) | Patient first name |
| `last_name` | VARCHAR(100) | Patient last name |
| `dob` | DATE | Date of birth |
| `patient_name` | VARCHAR(200) | Full patient name |
| `patient_phone` | VARCHAR(20) | Patient phone number |
| `patient_ssn` | VARCHAR(20) | Patient SSN (encrypted) |
| `patient_account_number` | VARCHAR(100) | Primary account number |
| `patient_account_number_secondary` | VARCHAR(100) | Secondary account number |

#### Insurance Information

| Column | Type | Description |
|--------|------|-------------|
| `insurance_company_id` | INTEGER | Current insurance company ID |
| `insurance_company_name` | VARCHAR(200) | Current insurance name |
| `company_type` | VARCHAR(200) | Insurance company type |
| `primary_insurance_company_id` | INTEGER | Primary insurance ID |
| `primary_insurance_company_name` | VARCHAR(200) | Primary insurance name |
| `primary_policy_no` | VARCHAR(20) | Primary policy number |
| `secondary_insurance_company_id` | INTEGER | Secondary insurance ID |
| `secondary_insurance_company_name` | VARCHAR(200) | Secondary insurance name |
| `secondary_policy_no` | VARCHAR(20) | Secondary policy number |

#### Provider Information

| Column | Type | Description |
|--------|------|-------------|
| `performing_provider_id` | INTEGER | Performing provider ID |
| `performing_provider_name` | VARCHAR(200) | Performing provider name |
| `bill_provider_id` | INTEGER | Billing provider ID |
| `bill_provider_name` | VARCHAR(200) | Billing provider name |
| `supervising_provider_id` | INTEGER | Supervising provider ID |
| `ordering_provider_id` | INTEGER | Ordering provider ID |
| `ref_doctor_id` | INTEGER | Referring doctor ID |

#### Claim Information

| Column | Type | Description |
|--------|------|-------------|
| `claim_id` | INTEGER | Claim identifier |
| `claim_sent_date` | DATE | Date claim was sent |
| `claim_status` | VARCHAR(50) | Current claim status |
| `claim_sent` | VARCHAR(10) | Claim sent flag |
| `icn_number` | VARCHAR(100) | Internal Control Number |

#### Modifiers and Diagnosis Codes

| Column | Type | Description |
|--------|------|-------------|
| `mod1` - `mod4` | VARCHAR(5) | Modifier codes (up to 4) |
| `icd1` - `icd4` | VARCHAR(10) | ICD-10 diagnosis codes (up to 4) |
| `pos` | VARCHAR(10) | Place of service |

#### Write-Off Information

| Column | Type | Description |
|--------|------|-------------|
| `write_off_amount` | DECIMAL(19,4) | Write-off amount |
| `write_off_reason_code` | VARCHAR(2000) | Write-off reason |
| `in_write_off_queue` | BOOLEAN | In write-off queue flag |
| `write_off_request_status` | VARCHAR(50) | Write-off request status |
| `write_off_request_date` | TIMESTAMP | Write-off request date |
| `write_off_request_by` | VARCHAR(50) | Requested by |

#### Assignment and Review

| Column | Type | Description |
|--------|------|-------------|
| `assigned_to` | VARCHAR(100) | Assigned user |
| `assigned_by` | VARCHAR(100) | Assigned by user |
| `assigned_date` | DATE | Assignment date |
| `review_needed` | BOOLEAN | Review needed flag |
| `review_comments` | VARCHAR(1000) | Review comments |

---

### 4. CARC Master Table (`carc`)

**Purpose**: Stores Claim Adjustment Reason Codes (CARC) - standardized codes explaining claim adjustments.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `carc_code` | VARCHAR(10) | PRIMARY KEY | CARC code (e.g., "1", "2", "CO-45") |
| `description` | VARCHAR(1000) | NOT NULL | Code description |
| `is_active` | BOOLEAN | DEFAULT true | Whether code is active |
| `added_date` | TIMESTAMP | DEFAULT NOW() | When code was added |
| `source_version` | VARCHAR(50) | - | Source version (X12 version) |

**Common CARC Codes**:
- `1` - Deductible amount
- `2` - Coinsurance amount
- `3` - Copay amount
- `4` - Procedure not covered
- `16` - Claim lacks information
- `18` - Duplicate claim
- `45` - Charge exceeds fee schedule
- `50` - Non-covered service

---

### 5. RARC Master Table (`rarc`)

**Purpose**: Stores Remittance Advice Remark Codes (RARC) - supplementary codes providing additional claim information.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `rarc_code` | VARCHAR(20) | PRIMARY KEY | RARC code (e.g., "M1", "N1", "MA01") |
| `description` | VARCHAR(1000) | NOT NULL | Code description |
| `is_active` | BOOLEAN | DEFAULT true | Whether code is active |
| `added_date` | TIMESTAMP | DEFAULT NOW() | When code was added |
| `source_version` | VARCHAR(50) | - | Source version |

**RARC Categories**:
- **Alert (MA)**: Medicare-specific alerts
- **Informational (N)**: General information codes
- **Medical (M)**: Medical policy-related codes

---

### 6. CARC-RARC Link Table (`carc_rarc_link`)

**Purpose**: Defines valid combinations of CARC and RARC codes with denial classification.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `carc_code` | VARCHAR(10) | PK, FK → carc | CARC code |
| `rarc_code` | VARCHAR(20) | PK, FK → rarc | RARC code |
| `is_denial` | BOOLEAN | DEFAULT false | Whether this combination is a denial |
| `requires_zero_payment` | BOOLEAN | DEFAULT false | Denial only if payment is $0 |
| `category` | VARCHAR(100) | - | Denial category |
| `notes` | TEXT | - | Additional notes |
| `added_date` | TIMESTAMP | DEFAULT NOW() | Creation timestamp |
| `updated_date` | TIMESTAMP | - | Last update timestamp |

**Primary Key**: Composite on (`carc_code`, `rarc_code`)

**Categories**:
- Medical Necessity
- Authorization Required
- Timely Filing
- Coordination of Benefits
- Bundling/Unbundling
- Non-Covered Service

---

### 7. CARC-RARC Actions Table (`carc_rarc_action`)

**Purpose**: Stores curated action recommendations for specific CARC+RARC combinations.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PK, AUTO INCREMENT | Unique identifier |
| `carc_code` | VARCHAR(10) | NOT NULL | CARC code |
| `rarc_code` | VARCHAR(20) | NOT NULL | RARC code |
| `action_order` | SMALLINT | NOT NULL | Order of action (1, 2, 3...) |
| `action_text` | TEXT | NOT NULL | Action description |
| `is_active` | BOOLEAN | DEFAULT true | Whether action is active |
| `added_date` | TIMESTAMP | DEFAULT NOW() | Creation timestamp |

**Indexes**:
- `idx_carc_rarc_action_pair` on (`carc_code`, `rarc_code`)

---

### 8. LLM Cache Table (`carc_rarc_llm_cache`)

**Purpose**: Caches AI-generated action recommendations to minimize API costs.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PK, AUTO INCREMENT | Unique identifier |
| `carc_code` | VARCHAR(10) | NOT NULL | CARC code |
| `rarc_code` | VARCHAR(20) | NOT NULL | RARC code |
| `llm_model` | VARCHAR(100) | NOT NULL | Model used (e.g., "openai/gpt-4o-mini") |
| `llm_response` | TEXT | NOT NULL | Full LLM response text |
| `response_hash` | VARCHAR(64) | - | Hash for deduplication |
| `token_usage` | INTEGER | - | Tokens consumed |
| `response_time_ms` | INTEGER | - | Response time in milliseconds |
| `is_preferred` | BOOLEAN | DEFAULT false | User-marked as preferred response |
| `cached_date` | TIMESTAMP | DEFAULT NOW() | Cache creation date |
| `last_used_date` | TIMESTAMP | - | Last accessed date |
| `usage_count` | INTEGER | DEFAULT 0 | Number of times used |

**Indexes**:
- `idx_llm_cache_codes` on (`carc_code`, `rarc_code`)
- `idx_llm_cache_usage` on (`last_used_date`, `usage_count`)

---

### 9. CARC Group Rules Table (`carc_group_rule`)

**Purpose**: Defines denial classification rules based on CARC group codes (CO, PR, PI, OA, CR).

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PK, AUTO INCREMENT | Unique identifier |
| `group_code` | VARCHAR(2) | NOT NULL | Group code (CO, PR, PI, OA, CR) |
| `carc_code` | VARCHAR(10) | FK → carc | CARC code |
| `status` | VARCHAR(30) | NOT NULL | Denial status |
| `category` | VARCHAR(100) | - | Denial category |
| `hint` | VARCHAR(1000) | - | Resolution hint |
| `source_version` | VARCHAR(50) | - | Source version |
| `added_date` | TIMESTAMP | DEFAULT NOW() | Creation timestamp |

**Group Codes**:
- **CO** (Contractual Obligation): Provider contractual agreement
- **PR** (Patient Responsibility): Patient owes payment
- **PI** (Payer Initiated): Payer-specific adjustment
- **OA** (Other Adjustment): Other adjustments
- **CR** (Correction/Reversal): Corrections

---

### 10. Denial LLM History Table (`denial_llm_history`)

**Purpose**: Links LLM cache entries to actual charge denials for tracking.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PK, AUTO INCREMENT | Unique identifier |
| `charge_id` | INTEGER | FK → charges_report_data | Charge ID |
| `carc_code` | VARCHAR(10) | NOT NULL | CARC code used |
| `rarc_code` | VARCHAR(20) | NOT NULL | RARC code used |
| `llm_model` | VARCHAR(100) | - | LLM model used |
| `used_static_actions` | BOOLEAN | DEFAULT false | Used curated actions |
| `used_llm_actions` | BOOLEAN | DEFAULT false | Used AI-generated actions |
| `processed_date` | TIMESTAMP | DEFAULT NOW() | Processing timestamp |

---

### 11. LLM Settings Table (`llm_settings`)

**Purpose**: Stores AI/LLM configuration settings per organization.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PK, AUTO INCREMENT | Unique identifier |
| `provider` | VARCHAR(50) | DEFAULT 'openai' | AI provider (openai, anthropic, google) |
| `model` | VARCHAR(100) | DEFAULT 'gpt-4o-mini' | Model name |
| `temperature` | DECIMAL(3,2) | DEFAULT 0.7 | Creativity parameter (0.0-1.0) |
| `max_tokens` | INTEGER | DEFAULT 1000 | Maximum response tokens |
| `system_prompt` | TEXT | - | Custom system prompt |
| `is_active` | BOOLEAN | DEFAULT true | Whether LLM is enabled |
| `updated_at` | TIMESTAMP | DEFAULT NOW() | Last update timestamp |
| `updated_by` | VARCHAR(100) | - | User who last updated |

**Supported Providers**:
- **OpenAI**: gpt-4o, gpt-4o-mini, gpt-4-turbo, gpt-3.5-turbo
- **Anthropic**: claude-3-opus, claude-3-sonnet, claude-3-haiku
- **Google**: gemini-1.5-pro, gemini-1.5-flash

---

### 12. Denial Rules Table (`denial_rule`)

**Purpose**: Configurable rules for classifying charges as denials based on CARC/RARC codes.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | INTEGER | PK, AUTO INCREMENT | Unique identifier |
| `carc_code` | VARCHAR(10) | NOT NULL | CARC code |
| `rarc_code` | VARCHAR(20) | - | RARC code (null = any RARC) |
| `group_code` | VARCHAR(2) | - | Group code filter |
| `is_denial` | BOOLEAN | DEFAULT true | Whether this is a denial |
| `category` | VARCHAR(100) | - | Denial category |
| `priority` | SMALLINT | DEFAULT 0 | Rule priority (higher = first) |
| `notes` | TEXT | - | Rule notes |
| `is_active` | BOOLEAN | DEFAULT true | Whether rule is active |
| `added_date` | TIMESTAMP | DEFAULT NOW() | Creation timestamp |
| `updated_at` | TIMESTAMP | DEFAULT NOW() | Last update timestamp |
| `updated_by` | VARCHAR(100) | - | User who last updated |

**Indexes**:
- `idx_denial_rule_carc` on `carc_code`
- `idx_denial_rule_rarc` on `rarc_code`
- `idx_denial_rule_group` on `group_code`

---

## Entity Relationship Diagram

```
┌─────────────────┐     ┌─────────────────┐
│     users       │     │    sessions     │
├─────────────────┤     ├─────────────────┤
│ id (PK)         │     │ sid (PK)        │
│ email (UQ)      │     │ sess            │
│ role            │     │ expire          │
│ is_locked       │     └─────────────────┘
│ is_active       │
└─────────────────┘

┌──────────────────────┐
│ charges_report_data  │──────────────────────────────┐
├──────────────────────┤                              │
│ id (PK)              │                              │
│ reason_code1-4       │──┐                           │
│ remark_code1-4       │──│                           │
│ denial_amount        │  │                           │
│ ...80+ columns       │  │                           │
└──────────────────────┘  │                           │
                          │                           │
┌─────────────────┐       │    ┌─────────────────┐    │
│      carc       │◄──────┼────│  carc_rarc_link │    │
├─────────────────┤       │    ├─────────────────┤    │
│ carc_code (PK)  │       │    │ carc_code (PK)  │    │
│ description     │       │    │ rarc_code (PK)  │    │
│ is_active       │       │    │ is_denial       │    │
└─────────────────┘       │    │ category        │    │
                          │    └────────┬────────┘    │
┌─────────────────┐       │             │             │
│      rarc       │◄──────┘             │             │
├─────────────────┤                     │             │
│ rarc_code (PK)  │                     │             │
│ description     │                     ▼             │
│ is_active       │          ┌─────────────────────┐  │
└─────────────────┘          │ carc_rarc_action    │  │
                             ├─────────────────────┤  │
┌─────────────────────┐      │ id (PK)             │  │
│ carc_rarc_llm_cache │      │ carc_code           │  │
├─────────────────────┤      │ rarc_code           │  │
│ id (PK)             │      │ action_order        │  │
│ carc_code           │      │ action_text         │  │
│ rarc_code           │      └─────────────────────┘  │
│ llm_model           │                               │
│ llm_response        │      ┌─────────────────────┐  │
│ usage_count         │      │ denial_llm_history  │◄─┘
└─────────────────────┘      ├─────────────────────┤
                             │ id (PK)             │
┌─────────────────────┐      │ charge_id (FK)      │
│    denial_rule      │      │ carc_code           │
├─────────────────────┤      │ rarc_code           │
│ id (PK)             │      │ llm_model           │
│ carc_code           │      └─────────────────────┘
│ rarc_code           │
│ is_denial           │      ┌─────────────────────┐
│ priority            │      │    llm_settings     │
└─────────────────────┘      ├─────────────────────┤
                             │ id (PK)             │
┌─────────────────────┐      │ provider            │
│  carc_group_rule    │      │ model               │
├─────────────────────┤      │ temperature         │
│ id (PK)             │      │ system_prompt       │
│ group_code          │      └─────────────────────┘
│ carc_code (FK)      │
│ status              │
└─────────────────────┘
```

---

## Migration Commands

```bash
# Push schema changes to database
npm run db:push

# Force push (for breaking changes - use cautiously)
npm run db:push --force

# Generate migration files
npm run db:generate

# View database in Drizzle Studio
npm run db:studio
```

---

## Best Practices

1. **Never modify ID column types** - Changing from `serial` to `varchar` or vice versa breaks migrations
2. **Use transactions** for multi-table updates involving charges and denials
3. **Index frequently queried columns** - CARC/RARC codes, dates, and status fields
4. **Handle nulls gracefully** - Many charge fields are nullable due to data import variations
5. **Preserve PHI security** - Never log or expose patient personal information

---

## Analytics Queries

The AI Denial Assistant uses aggregated analytics queries that exclude PHI. These queries are implemented in `server/storage.ts`.

### Recommended Indexes for Analytics

```sql
-- Performance indexes for analytics queries
CREATE INDEX IF NOT EXISTS idx_charges_provider 
  ON charges_report_data(performing_provider_name);
  
CREATE INDEX IF NOT EXISTS idx_charges_cpt 
  ON charges_report_data(cpt_code);
  
CREATE INDEX IF NOT EXISTS idx_charges_payer 
  ON charges_report_data(insurance_company_name);
  
CREATE INDEX IF NOT EXISTS idx_charges_facility 
  ON charges_report_data(facility_name);
  
CREATE INDEX IF NOT EXISTS idx_charges_denial_amount 
  ON charges_report_data(denial_amount);
  
CREATE INDEX IF NOT EXISTS idx_charges_dos_date 
  ON charges_report_data(dos_date);
```

### Analytics Methods

| Method | Purpose | Grouped By |
|--------|---------|------------|
| `getDenialsByProvider()` | Top providers with denials | `performing_provider_name` |
| `getDenialsByCptCode()` | Top denied CPT codes | `cpt_code` |
| `getDenialsByPayer()` | Denials by insurance company | `insurance_company_name` |
| `getDenialsByFacility()` | Denials by facility | `facility_name` |
| `getDenialsByAgingBucket()` | Aging distribution | `aging` bucket |
| `getDenialTrends()` | Monthly trends | Month/Year from `dos_date` |
| `getDenialsByCarcCode()` | CARC code breakdown | `reason_code1` |
| `getDenialsByRarcCode()` | RARC code breakdown | `remark_code1` |

### PHI Exclusion

All analytics queries exclude the following PHI fields:
- `patient_name`, `first_name`, `last_name`
- `dob` (date of birth)
- `patient_ssn`
- `patient_phone`
- `patient_account_number`

---

### 13. API Keys Table (`api_keys`)

**Purpose**: Stores secure API keys for external application integrations with rotation and usage tracking.

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| `id` | UUID | PRIMARY KEY, DEFAULT gen_random_uuid() | Unique identifier |
| `name` | VARCHAR(100) | NOT NULL | Human-readable key name |
| `description` | TEXT | - | Description of key purpose |
| `prefix` | VARCHAR(12) | NOT NULL, UNIQUE | Public prefix for key lookup |
| `hashed_key` | VARCHAR(255) | NOT NULL | bcrypt hash of the secret |
| `scope` | VARCHAR(20) | NOT NULL, DEFAULT 'read_only' | Permission scope |
| `status` | VARCHAR(20) | NOT NULL, DEFAULT 'active' | Key status |
| `user_id` | VARCHAR(255) | NOT NULL, FK → users | Owner user |
| `created_by` | VARCHAR(255) | NOT NULL | Admin who created the key |
| `expires_at` | TIMESTAMP | - | Optional expiration date |
| `last_used_at` | TIMESTAMP | - | Last usage timestamp |
| `usage_count` | INTEGER | NOT NULL, DEFAULT 0 | Number of API calls |
| `rotated_from` | UUID | - | ID of key this was rotated from |
| `rotation_grace_until` | TIMESTAMP | - | Grace period for old key |
| `created_at` | TIMESTAMP | DEFAULT NOW() | Creation timestamp |
| `updated_at` | TIMESTAMP | DEFAULT NOW() | Last update timestamp |

**Scopes**:
- `read_only` - GET requests only
- `read_write` - POST/PATCH/PUT/DELETE on business data
- `admin` - Full access including user and key management

**Statuses**:
- `active` - Key is valid
- `revoked` - Key was manually revoked
- `expired` - Key has expired or grace period ended

**Indexes**:
- `idx_api_keys_prefix_status` on (`prefix`, `status`)
- `idx_api_keys_user` on `user_id`
- `idx_api_keys_status` on `status`

**Key Format**:
```
dk_live_<prefix>_<secret>
```

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| 1.0 | 2024-12 | Initial schema with charges, users, and denial codes |
| 1.1 | 2024-12 | Added user management fields (lock, active, login tracking) |
| 1.2 | 2024-12 | Added LLM settings and denial rules tables |
| 1.3 | 2024-12 | Added API keys table for external integrations |
