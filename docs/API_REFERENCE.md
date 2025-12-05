# DenialFlow API Reference

## Overview

DenialFlow provides a RESTful API for programmatic access to denial management functionality. All endpoints require authentication and return JSON responses.

**Base URL**: `https://your-replit-app.replit.app/api`

---

## Authentication

DenialFlow supports two authentication methods:

1. **Session-based** (Web UI) - Via Replit Auth (OpenID Connect)
2. **API Key-based** (Programmatic) - For external application integrations

### Session Authentication (Web)

#### Login Flow

1. Redirect user to `/api/login`
2. User authenticates via Replit OIDC
3. Session cookie is set upon successful authentication
4. Include session cookie in subsequent requests

#### Check Authentication Status

```http
GET /api/auth/user
```

**Response** (Authenticated):
```json
{
  "id": "user-uuid-here",
  "email": "user@example.com",
  "firstName": "John",
  "lastName": "Doe",
  "role": "Admin",
  "isActive": true,
  "isLocked": false,
  "lastLoginAt": "2024-12-05T10:30:00Z"
}
```

**Response** (Not Authenticated):
```
HTTP 401 Unauthorized
```

### API Key Authentication (Programmatic)

API keys enable secure programmatic access for external applications, scripts, and integrations.

#### Key Format

```
dk_live_<prefix>_<secret>
```

- `dk_live_` - Fixed prefix identifying DenialFlow keys
- `<prefix>` - 12-character unique identifier for key lookup
- `<secret>` - 64-character cryptographic secret (bcrypt hashed in database)

#### Using API Keys

Include the API key in your request headers:

**Option 1: Authorization Header (Recommended)**
```http
Authorization: Bearer dk_live_abc123def456_<secret>
```

**Option 2: X-API-Key Header**
```http
X-API-Key: dk_live_abc123def456_<secret>
```

#### API Key Scopes

| Scope | Permissions |
|-------|-------------|
| `read_only` | GET requests only - view data |
| `read_write` | GET, POST, PATCH, PUT, DELETE on business data |
| `admin` | Full access including user and key management |

#### Key Security Features

- **Hashed Storage**: Keys are bcrypt-hashed; raw keys are never stored
- **Expiration**: Optional expiration dates for time-limited access
- **Rotation**: Create new keys with grace period for seamless transitions
- **Revocation**: Immediately invalidate compromised keys
- **Usage Tracking**: Monitor last used time and request counts

---

## API Key Management

**(Admin Only)**

### List All API Keys

```http
GET /api/api-keys
```

**Response**:
```json
[
  {
    "id": "uuid-here",
    "name": "Integration Key",
    "description": "Used by billing system",
    "prefix": "abc123def456",
    "scope": "read_write",
    "status": "active",
    "userId": "user-uuid",
    "createdBy": "admin-uuid",
    "expiresAt": "2025-12-31T23:59:59Z",
    "lastUsedAt": "2024-12-05T14:30:00Z",
    "usageCount": 1234,
    "createdAt": "2024-12-01T00:00:00Z"
  }
]
```

### Get API Key Details

```http
GET /api/api-keys/:id
```

### Create New API Key

```http
POST /api/api-keys
```

**Request Body**:
```json
{
  "name": "Billing System Integration",
  "description": "Read-only access for daily reports",
  "scope": "read_only",
  "expiresAt": "2025-12-31T23:59:59Z"
}
```

**Response** (201 Created):
```json
{
  "id": "new-key-uuid",
  "name": "Billing System Integration",
  "prefix": "abc123def456",
  "scope": "read_only",
  "status": "active",
  "rawKey": "dk_live_abc123def456_abcdef1234567890...",
  "message": "Store this key securely. It will not be shown again."
}
```

**Important**: The `rawKey` is only returned once at creation. Store it securely immediately.

### Rotate API Key

Creates a new key while keeping the old one valid for a grace period.

```http
POST /api/api-keys/:id/rotate
```

**Request Body**:
```json
{
  "gracePeriodDays": 7
}
```

**Response**:
```json
{
  "newKey": {
    "id": "new-key-uuid",
    "prefix": "xyz789abc012",
    "status": "active"
  },
  "rawKey": "dk_live_xyz789abc012_newkeysecret...",
  "oldKey": {
    "id": "old-key-uuid",
    "prefix": "abc123def456",
    "status": "active",
    "rotationGraceUntil": "2024-12-12T00:00:00Z"
  },
  "message": "New key created. Old key will remain valid until 2024-12-12T00:00:00Z."
}
```

#### Rotation Workflow

1. **Create** new key via rotation endpoint
2. **Update** external applications with new key
3. **Monitor** both keys work during grace period
4. **Old key expires** automatically after grace period
5. **Run cleanup** to mark expired keys (or let them expire on next validation)

### Revoke API Key

Immediately invalidates an API key.

```http
POST /api/api-keys/:id/revoke
```

**Response**:
```json
{
  "id": "key-uuid",
  "status": "revoked",
  "message": "API key has been revoked and is no longer valid."
}
```

### Delete API Key

Permanently removes an API key.

```http
DELETE /api/api-keys/:id
```

### Cleanup Expired Keys

Marks keys past their rotation grace period as expired.

```http
POST /api/api-keys/cleanup
```

**Response**:
```json
{
  "message": "Cleanup completed. 3 expired key(s) marked as expired.",
  "expiredCount": 3
}
```

---

## User Management

### List All Users

```http
GET /api/users
```

**Authorization**: Authenticated users

**Response**:
```json
[
  {
    "id": "user-id",
    "email": "user@example.com",
    "firstName": "John",
    "lastName": "Doe",
    "role": "Analyst",
    "department": "Revenue Cycle",
    "isActive": true,
    "isLocked": false,
    "createdAt": "2024-12-01T00:00:00Z"
  }
]
```

### Get User by ID

```http
GET /api/users/:id
```

**Parameters**:
| Name | Type | Description |
|------|------|-------------|
| `id` | string | User UUID |

### Create User

```http
POST /api/users
```

**Authorization**: Admin only

**Request Body**:
```json
{
  "email": "newuser@example.com",
  "firstName": "Jane",
  "lastName": "Smith",
  "role": "Analyst",
  "department": "Billing",
  "phone": "555-1234",
  "notes": "New team member"
}
```

**Response**: `201 Created`
```json
{
  "id": "new-user-id",
  "email": "newuser@example.com",
  "firstName": "Jane",
  "lastName": "Smith",
  "role": "Analyst",
  "isActive": true,
  "createdAt": "2024-12-05T12:00:00Z"
}
```

### Update User

```http
PUT /api/users/:id
```

**Authorization**: Admin (any user) or Self (own profile only)

**Request Body**:
```json
{
  "firstName": "Jane",
  "lastName": "Smith-Johnson",
  "department": "Collections",
  "phone": "555-5678"
}
```

### Update User Role

```http
PATCH /api/users/:id/role
```

**Authorization**: Admin only

**Request Body**:
```json
{
  "role": "Admin"
}
```

**Valid Roles**: `Admin`, `Analyst`, `Viewer`

### Lock User

```http
POST /api/users/:id/lock
```

**Authorization**: Admin only

Locks a user account, preventing login.

### Unlock User

```http
POST /api/users/:id/unlock
```

**Authorization**: Admin only

### Reset User

```http
POST /api/users/:id/reset
```

**Authorization**: Admin only

Clears login attempts and unlocks the account.

### Activate User

```http
POST /api/users/:id/activate
```

**Authorization**: Admin only

### Deactivate User

```http
POST /api/users/:id/deactivate
```

**Authorization**: Admin only

Soft-deletes the user (sets `isActive = false`).

### Delete User

```http
DELETE /api/users/:id
```

**Authorization**: Admin only

Permanently deletes the user account.

---

## Charges

### List All Charges

```http
GET /api/charges
```

**Response**:
```json
[
  {
    "id": 1,
    "chargeId": 12345,
    "cptCode": "99213",
    "description": "Office Visit",
    "chargeAmount": "150.00",
    "payment": "100.00",
    "adjustment": "25.00",
    "dueAmount": "25.00",
    "denialAmount": "0.00",
    "patientName": "John Doe",
    "insuranceCompanyName": "Blue Cross",
    "reasonCode1": "CO-45",
    "reasonCode2": null,
    "remarkCode1": "MA04",
    "claimStatus": "Paid"
  }
]
```

### Get Charge by ID

```http
GET /api/charges/:id
```

**Parameters**:
| Name | Type | Description |
|------|------|-------------|
| `id` | integer | Charge ID |

### Search Charges

```http
GET /api/charges/search?q=:query
```

**Parameters**:
| Name | Type | Description |
|------|------|-------------|
| `q` | string | Search query (patient name, billing ID, CPT) |

### Create Charge

```http
POST /api/charges
```

**Request Body**: Full charge object (see schema documentation)

### Update Charge

```http
PATCH /api/charges/:id
```

**Request Body**:
```json
{
  "reviewNeeded": true,
  "reviewComments": "Need to verify authorization",
  "assignedTo": "analyst@example.com"
}
```

---

## Denials

### List Denials

```http
GET /api/denials
```

Returns charges classified as denials (with denial_amount > 0 or matching denial rules).

### Get Denials Summary

```http
GET /api/denials/summary
```

**Query Parameters**:
| Name | Type | Description |
|------|------|-------------|
| `fromDate` | string | Start date (YYYY-MM-DD) |
| `toDate` | string | End date (YYYY-MM-DD) |
| `payer` | string | Filter by payer name |
| `carcCode` | string | Filter by CARC code |
| `rarcCode` | string | Filter by RARC code |

**Response**:
```json
{
  "actualDenials": { "count": 150, "amount": 45000.00 },
  "patientResponsibility": { "count": 200, "amount": 12000.00 },
  "denialRate": 8.5,
  "avgResolutionDays": 25,
  "topDenialReason": { 
    "code": "CO-45", 
    "description": "Charge exceeds fee schedule", 
    "count": 45 
  },
  "pendingReview": 12
}
```

### Search Denials with Pagination

```http
GET /api/denials/search
```

**Query Parameters**:
| Name | Type | Description |
|------|------|-------------|
| `search` | string | Text search |
| `fromDate` | string | Start date |
| `toDate` | string | End date |
| `payer` | string | Payer filter |
| `status` | string | Claim status |
| `severity` | string | Denial severity |
| `carcCode` | string | CARC code filter |
| `rarcCode` | string | RARC code filter |
| `page` | integer | Page number (default: 1) |
| `pageSize` | integer | Results per page (default: 50) |

**Response**:
```json
{
  "data": [...charges],
  "total": 500,
  "page": 1,
  "pageSize": 50
}
```

---

## CARC Codes

### List All CARC Codes

```http
GET /api/carc
```

**Response**:
```json
[
  {
    "carcCode": "1",
    "description": "Deductible Amount",
    "isActive": true,
    "addedDate": "2024-01-01T00:00:00Z",
    "sourceVersion": "X12 8010"
  }
]
```

### Get CARC Code

```http
GET /api/carc/:code
```

### Create CARC Code

```http
POST /api/carc
```

**Request Body**:
```json
{
  "carcCode": "999",
  "description": "Custom Reason Code",
  "isActive": true,
  "sourceVersion": "Custom"
}
```

### Update CARC Code

```http
PATCH /api/carc/:code
```

### Delete CARC Code

```http
DELETE /api/carc/:code
```

---

## RARC Codes

### List All RARC Codes

```http
GET /api/rarc
```

### Get RARC Code

```http
GET /api/rarc/:code
```

### Create RARC Code

```http
POST /api/rarc
```

**Request Body**:
```json
{
  "rarcCode": "MA999",
  "description": "Custom Remark Code",
  "isActive": true
}
```

### Update RARC Code

```http
PATCH /api/rarc/:code
```

### Delete RARC Code

```http
DELETE /api/rarc/:code
```

---

## CARC-RARC Links

### List All Links

```http
GET /api/carc-rarc-links
```

### List Links with Actions

```http
GET /api/carc-rarc-links/with-actions
```

Returns all links with their associated action recommendations and code descriptions.

**Response**:
```json
[
  {
    "carcCode": "CO-45",
    "rarcCode": "MA04",
    "isDenial": true,
    "category": "Fee Schedule",
    "carcDescription": "Charge exceeds fee schedule maximum",
    "rarcDescription": "Secondary payment is based on...",
    "actions": [
      {
        "id": 1,
        "actionOrder": 1,
        "actionText": "Review contracted rates"
      }
    ]
  }
]
```

### Create Link

```http
POST /api/carc-rarc-links
```

**Request Body**:
```json
{
  "carcCode": "CO-45",
  "rarcCode": "MA04"
}
```

### Update Link

```http
PATCH /api/carc-rarc-links/:carcCode/:rarcCode
```

**Request Body**:
```json
{
  "isDenial": true,
  "requiresZeroPayment": false,
  "category": "Fee Schedule",
  "notes": "Common for outpatient services"
}
```

### Delete Link

```http
DELETE /api/carc-rarc-links/:carcCode/:rarcCode
```

---

## CARC-RARC Actions

### Get Actions for Code Pair

```http
GET /api/carc-rarc-actions/:carcCode/:rarcCode
```

**Response**:
```json
[
  {
    "id": 1,
    "carcCode": "CO-45",
    "rarcCode": "MA04",
    "actionOrder": 1,
    "actionText": "Review the contracted fee schedule",
    "isActive": true
  },
  {
    "id": 2,
    "carcCode": "CO-45",
    "rarcCode": "MA04",
    "actionOrder": 2,
    "actionText": "Verify correct CPT code was billed",
    "isActive": true
  }
]
```

### Create Action

```http
POST /api/carc-rarc-actions
```

**Request Body**:
```json
{
  "carcCode": "CO-45",
  "rarcCode": "MA04",
  "actionOrder": 3,
  "actionText": "File appeal if amount exceeds threshold"
}
```

### Batch Create Actions

```http
POST /api/carc-rarc-actions/batch
```

**Request Body**:
```json
{
  "carcCode": "CO-45",
  "rarcCode": "MA04",
  "actions": [
    { "actionOrder": 1, "actionText": "Step 1" },
    { "actionOrder": 2, "actionText": "Step 2" },
    { "actionOrder": 3, "actionText": "Step 3" }
  ]
}
```

### Update Action

```http
PATCH /api/carc-rarc-actions/:id
```

### Delete Action

```http
DELETE /api/carc-rarc-actions/:id
```

---

## Denial Rules

### List All Rules

```http
GET /api/denial-rules
```

**Response**:
```json
[
  {
    "id": 1,
    "carcCode": "CO-45",
    "rarcCode": "MA04",
    "groupCode": null,
    "isDenial": true,
    "category": "Fee Schedule",
    "priority": 10,
    "isActive": true,
    "notes": "Always a denial"
  }
]
```

### Get Rule by ID

```http
GET /api/denial-rules/:id
```

### Create Rule

```http
POST /api/denial-rules
```

**Request Body**:
```json
{
  "carcCode": "16",
  "rarcCode": null,
  "isDenial": true,
  "category": "Missing Information",
  "priority": 5,
  "notes": "Applies to any RARC with CARC 16"
}
```

### Update Rule

```http
PATCH /api/denial-rules/:id
```

### Delete Rule

```http
DELETE /api/denial-rules/:id
```

### Check If Denial

```http
GET /api/denial-rules/check?carcCode=:carc&rarcCode=:rarc
```

Returns whether the given code combination is classified as a denial.

**Response**:
```json
{
  "isDenial": true
}
```

---

## LLM Settings

### Get LLM Settings

```http
GET /api/settings/llm
```

**Response**:
```json
{
  "settings": {
    "id": 1,
    "provider": "openai",
    "model": "gpt-4o-mini",
    "temperature": "0.70",
    "maxTokens": 1000,
    "systemPrompt": "You are a medical billing specialist...",
    "isActive": true
  },
  "apiKeyConfigured": true
}
```

### Update LLM Settings

```http
POST /api/settings/llm
```

**Request Body**:
```json
{
  "provider": "openai",
  "model": "gpt-4o-mini",
  "temperature": 0.7,
  "maxTokens": 1000,
  "systemPrompt": "Custom system prompt..."
}
```

### Test LLM Connection

```http
POST /api/settings/llm/test
```

**Response**:
```json
{
  "success": true,
  "message": "Successfully connected to OpenAI API"
}
```

---

## LLM Actions

### Generate AI Recommendations

```http
POST /api/llm/generate-actions
```

**Request Body**:
```json
{
  "carcCode": "CO-45",
  "rarcCode": "MA04",
  "carcDescription": "Charge exceeds fee schedule",
  "rarcDescription": "Secondary payment calculation",
  "cptCode": "99213",
  "cptDescription": "Office visit, level 3",
  "icdCodes": ["Z00.00", "E11.9"],
  "modifiers": ["25"],
  "placeOfService": "11",
  "chargeAmount": "150.00",
  "denialAmount": "50.00",
  "payerName": "Blue Cross Blue Shield",
  "skipCache": false
}
```

**Response**:
```json
{
  "response": "## Analysis of Denial...\n\n### Root Cause...",
  "cached": false,
  "model": "openai/gpt-4o-mini",
  "responseTimeMs": 1234
}
```

---

## AI Denial Assistant

The AI Denial Assistant provides intelligent, data-driven insights about your denial data. It has access to comprehensive analytics and can answer specific questions about providers, CPT codes, payers, facilities, trends, and CARC/RARC codes.

**Privacy Note**: All analytics exclude Protected Health Information (PHI) - no patient names, dates of birth, addresses, or phone numbers are ever included.

### Get Denial Insights

```http
GET /api/ai/denial-insights
```

Returns summary statistics for the AI Assistant dashboard.

**Response**:
```json
{
  "topReasons": [
    { "carcCode": "CO-45", "description": "Charge exceeds fee schedule", "count": 150 }
  ],
  "totalDenials": 500,
  "totalAmount": 125000.00,
  "highPriorityAmount": 45000.00,
  "appealableAmount": 80000.00
}
```

### Chat with AI Assistant

```http
POST /api/ai/denial-chat
```

Send a question to the AI Assistant. The assistant has access to comprehensive denial analytics and can answer data-specific questions.

**Supported Question Types**:
- **Provider Analysis**: "Which provider has the most denials?"
- **CPT Code Analysis**: "What is the highest denied CPT code?"
- **Payer Analysis**: "Which payer has the highest denial rate?"
- **Facility Analysis**: "Show denials by facility"
- **Trend Analysis**: "Show me denial trends by month"
- **Aging Analysis**: "What is the aging distribution of denials?"
- **CARC/RARC Explanations**: "Explain CARC code 50 and recommend actions"

**Request Body**:
```json
{
  "question": "Which provider has the most denials?",
  "messages": [
    { "role": "user", "content": "Previous question" },
    { "role": "assistant", "content": "Previous response" }
  ]
}
```

**Response**:
```json
{
  "answer": "Based on your denial data, Dr. Smith has the highest denial count with 45 denials totaling $12,500. The top 5 providers by denial count are:\n\n1. Dr. Smith - 45 denials ($12,500)\n2. Dr. Johnson - 38 denials ($9,200)...",
  "model": "gpt-4o-mini",
  "provider": "openai",
  "responseTimeMs": 1500,
  "tokenUsage": 850,
  "context": {
    "totalDenials": 500,
    "totalAmount": 125000.00
  }
}
```

### Analytics Data Available to AI

The AI Assistant has access to the following aggregated analytics (no PHI):

| Analytics Type | Data Points |
|---------------|-------------|
| **By Provider** | Provider name, denial count, total amount |
| **By CPT Code** | CPT code, description, denial count, total amount |
| **By Payer** | Insurance company, denial count, rate, total amount |
| **By Facility** | Facility name, denial count, total amount |
| **By Aging** | Aging bucket (0-30, 31-60, etc.), count, amount |
| **By Month** | Month/year, denial count, total amount |
| **By CARC Code** | CARC code, description, count, amount |
| **By RARC Code** | RARC code, description, count, amount |

---

## Error Responses

All endpoints return errors in this format:

```json
{
  "message": "Error description"
}
```

### HTTP Status Codes

| Code | Description |
|------|-------------|
| 200 | Success |
| 201 | Created |
| 400 | Bad Request (invalid input) |
| 401 | Unauthorized (not authenticated) |
| 403 | Forbidden (insufficient permissions) |
| 404 | Not Found |
| 409 | Conflict (e.g., duplicate email) |
| 500 | Internal Server Error |

---

## Postman Collection

Import this collection into Postman for quick API testing:

```json
{
  "info": {
    "name": "DenialFlow API",
    "description": "Medical Denial Management API",
    "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
  },
  "variable": [
    {
      "key": "baseUrl",
      "value": "https://your-app.replit.app"
    }
  ],
  "item": [
    {
      "name": "Authentication",
      "item": [
        {
          "name": "Get Current User",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/auth/user"
          }
        }
      ]
    },
    {
      "name": "Users",
      "item": [
        {
          "name": "List Users",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/users"
          }
        },
        {
          "name": "Create User",
          "request": {
            "method": "POST",
            "url": "{{baseUrl}}/api/users",
            "header": [
              { "key": "Content-Type", "value": "application/json" }
            ],
            "body": {
              "mode": "raw",
              "raw": "{\n  \"email\": \"newuser@example.com\",\n  \"firstName\": \"Jane\",\n  \"lastName\": \"Smith\",\n  \"role\": \"Analyst\"\n}"
            }
          }
        }
      ]
    },
    {
      "name": "Charges",
      "item": [
        {
          "name": "List Charges",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/charges"
          }
        },
        {
          "name": "Get Charge",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/charges/:id"
          }
        }
      ]
    },
    {
      "name": "Denials",
      "item": [
        {
          "name": "List Denials",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/denials"
          }
        },
        {
          "name": "Get Denial Summary",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/denials/summary"
          }
        }
      ]
    },
    {
      "name": "CARC Codes",
      "item": [
        {
          "name": "List CARC Codes",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/carc"
          }
        },
        {
          "name": "Create CARC Code",
          "request": {
            "method": "POST",
            "url": "{{baseUrl}}/api/carc",
            "body": {
              "mode": "raw",
              "raw": "{\n  \"carcCode\": \"999\",\n  \"description\": \"Custom Code\"\n}"
            }
          }
        }
      ]
    },
    {
      "name": "RARC Codes",
      "item": [
        {
          "name": "List RARC Codes",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/rarc"
          }
        }
      ]
    },
    {
      "name": "Denial Rules",
      "item": [
        {
          "name": "List Rules",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/denial-rules"
          }
        },
        {
          "name": "Create Rule",
          "request": {
            "method": "POST",
            "url": "{{baseUrl}}/api/denial-rules",
            "body": {
              "mode": "raw",
              "raw": "{\n  \"carcCode\": \"16\",\n  \"isDenial\": true,\n  \"category\": \"Missing Information\"\n}"
            }
          }
        }
      ]
    },
    {
      "name": "LLM",
      "item": [
        {
          "name": "Get LLM Settings",
          "request": {
            "method": "GET",
            "url": "{{baseUrl}}/api/settings/llm"
          }
        },
        {
          "name": "Generate AI Actions",
          "request": {
            "method": "POST",
            "url": "{{baseUrl}}/api/llm/generate-actions",
            "body": {
              "mode": "raw",
              "raw": "{\n  \"carcCode\": \"CO-45\",\n  \"rarcCode\": \"MA04\"\n}"
            }
          }
        },
        {
          "name": "Chat with AI",
          "request": {
            "method": "POST",
            "url": "{{baseUrl}}/api/ai/denial-chat",
            "body": {
              "mode": "raw",
              "raw": "{\n  \"question\": \"What does CARC code 16 mean?\",\n  \"messages\": []\n}"
            }
          }
        }
      ]
    }
  ]
}
```

---

## Rate Limiting

Currently, there are no rate limits imposed. For production deployments, consider implementing rate limiting based on your usage patterns.

---

## Changelog

| Version | Date | Changes |
|---------|------|---------|
| 1.0.0 | 2024-12 | Initial API release |
| 1.1.0 | 2024-12 | Added user management endpoints |
| 1.2.0 | 2024-12 | Added LLM and AI Assistant endpoints |
| 1.3.0 | 2024-12 | Enhanced AI Assistant with comprehensive data analytics (providers, CPT codes, payers, facilities, trends, aging, CARC/RARC breakdowns) |
