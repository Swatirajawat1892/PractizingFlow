# DenialFlow User Guide

## Welcome to DenialFlow

DenialFlow is an AI-powered medical denial management platform designed to help healthcare organizations efficiently track, analyze, and resolve claim denials. This guide will walk you through all the features and how to use them effectively.

---

## Table of Contents

1. [Getting Started](#getting-started)
2. [Dashboard](#dashboard)
3. [Charges Management](#charges-management)
4. [Denials Workbench](#denials-workbench)
5. [AI Denial Assistant](#ai-denial-assistant)
6. [CARC/RARC Code Management](#carcrarc-code-management)
7. [Denial Rules Configuration](#denial-rules-configuration)
8. [Settings](#settings)
9. [User Management](#user-management)
10. [FAQs](#faqs)

---

## Getting Started

### Signing In

1. Navigate to the DenialFlow application URL
2. Click the **"Sign In"** button on the landing page
3. Sign in using your Replit account credentials
4. Upon first login, you'll be assigned the **Viewer** role

### User Roles

| Role | Permissions |
|------|-------------|
| **Viewer** | View dashboards, reports, and charge details (read-only) |
| **Analyst** | All Viewer permissions + edit charges, add notes, work denials |
| **Admin** | All Analyst permissions + user management, system settings, LLM configuration |

### Navigation

Use the sidebar menu to navigate between sections:
- **Dashboard**: Overview and analytics
- **Charges**: All charge records
- **Denials**: Denial workbench
- **AI Assistant**: Chat-based denial help
- **CARC/RARC**: Code management
- **Denial Rules**: Configure denial classification
- **Settings**: System and LLM settings
- **Users**: User management (Admin only)

---

## Dashboard

The Dashboard provides a real-time overview of your organization's denial metrics.

### Key Metrics

| Metric | Description |
|--------|-------------|
| **Total Denials** | Count of active denials in the system |
| **Denial Amount** | Total dollar value of all denials |
| **Denial Rate** | Percentage of charges that are denials |
| **High Priority** | Denials aging 61+ days or flagged for review |
| **Appealable Amount** | Dollar value of denials with appealable reason codes |

### Charts

- **Denial Trends**: Line chart showing denial volume over time
- **Top Denial Reasons**: Bar chart of most common CARC codes
- **Payer Breakdown**: Pie chart of denials by insurance company
- **Aging Distribution**: Bar chart of denials by aging bucket

### Quick Actions

- Click on any metric card to drill down to filtered denials
- Use the date range selector to adjust the reporting period
- Export data to CSV using the export button

---

## Charges Management

The Charges page displays all billing charges with their status.

### Viewing Charges

1. Navigate to **Charges** from the sidebar
2. Use the search bar to find specific charges by:
   - Patient name
   - Billing ID
   - CPT code
   - Claim ID
3. Apply filters for:
   - Date range
   - Status
   - Payer
   - Provider

### Charge Details

Click on any charge row to view full details:

| Section | Information |
|---------|-------------|
| **Patient Info** | Name, DOB, billing ID, insurance |
| **Charge Info** | CPT code, description, amounts |
| **Claim Info** | Claim ID, status, sent date |
| **Provider Info** | Performing, billing, and referring providers |
| **Denial Info** | Reason codes, remark codes, denial amount |
| **Notes** | Charge notes and review comments |

### Editing Charges (Analyst/Admin)

1. Open a charge's detail view
2. Click the **"Edit"** button
3. Modify the editable fields:
   - Assignment (assigned to/by)
   - Review status and comments
   - Notes
4. Click **"Save Changes"**

---

## Denials Workbench

The Denials Workbench is your primary tool for working denial claims.

### Filtering Denials

Use the filter panel to narrow down denials:

| Filter | Options |
|--------|---------|
| **Date Range** | Service date, post date, or claim date |
| **Payer** | Select specific insurance company |
| **CARC Code** | Filter by specific reason code |
| **RARC Code** | Filter by specific remark code |
| **Status** | New, In Progress, Pending, Resolved |
| **Aging** | 0-30, 31-60, 61-90, 90+ days |
| **Amount Range** | Minimum and maximum denial amount |

### Denial Summary

The summary panel shows:
- **Actual Denials**: True denials requiring action
- **Patient Responsibility**: Patient-owed amounts (PR group)
- **Contractual Adjustments**: Expected write-offs (CO group)
- **Pending Review**: Items flagged for review

### Working a Denial

1. Click on a denial row to open the detail panel
2. Review the denial information:
   - CARC/RARC codes with descriptions
   - AI-recommended actions
   - Historical notes
3. Take action:
   - **Get AI Recommendations**: Generate AI action plan
   - **Add Note**: Document your progress
   - **Update Status**: Mark as in-progress or resolved
   - **Flag for Review**: Request supervisor review

### Bulk Actions

Select multiple denials using checkboxes to:
- Assign to user
- Update status
- Export to CSV
- Print work list

---

## AI Denial Assistant

The AI Denial Assistant is an intelligent chatbot that helps you understand and resolve denials.

### Starting a Conversation

1. Navigate to **AI Assistant** from the sidebar
2. Type your question in the chat input
3. Press Enter or click Send

### Example Questions

```
"What does CARC code 16 mean?"

"How do I appeal a medical necessity denial?"

"What are my top denial reasons this month?"

"Give me action steps for CO-45 with MA04"

"What's the best approach for timely filing denials?"

"Analyze my denial trends and suggest improvements"
```

### Context-Aware Responses

The AI Assistant has access to:
- Your organization's denial data (anonymized)
- CARC and RARC code definitions
- Curated action recommendations
- Industry best practices

**Note**: The AI never sees or discusses patient personal information (names, SSN, addresses, etc.). All analysis is based on billing codes, amounts, and payers only.

### Saving Conversations

Conversations are preserved during your session. You can:
- Reference previous questions
- Build on earlier recommendations
- Clear the conversation to start fresh

---

## CARC/RARC Code Management

Manage the master list of reason and remark codes.

### CARC Codes

View and manage Claim Adjustment Reason Codes:

1. Navigate to **CARC/RARC** → **CARC Codes** tab
2. Search for codes by number or description
3. Click a code to view details

**Admin Actions**:
- Add new CARC codes
- Edit code descriptions
- Activate/deactivate codes

### RARC Codes

View and manage Remittance Advice Remark Codes:

1. Navigate to **CARC/RARC** → **RARC Codes** tab
2. Search and filter codes
3. View code details and usage

### CARC-RARC Combinations

Manage valid code combinations:

1. Navigate to **CARC/RARC** → **Combinations** tab
2. View existing combinations with:
   - Denial classification (Yes/No)
   - Category assignment
   - Action recommendations
3. Click **"Get AI Actions"** to generate recommendations

### Adding Actions

For any CARC-RARC combination:

1. Click the combination row
2. View existing actions (static or AI-generated)
3. Click **"Add Action"** to add curated steps
4. Reorder actions using drag-and-drop

---

## Denial Rules Configuration

Configure which code combinations should be classified as denials.

### Viewing Rules

1. Navigate to **Denial Rules** from the sidebar
2. View the table of active rules with:
   - CARC code
   - RARC code (or "Any")
   - Category
   - Priority
   - Active status

### Creating a Rule

1. Click **"Add Rule"**
2. Select the CARC code
3. Optionally select a specific RARC code
4. Choose the category (e.g., Medical Necessity, Authorization)
5. Set priority (higher = evaluated first)
6. Add optional notes
7. Click **"Save"**

### Rule Logic

Rules are evaluated in priority order:
- **Specific rules** (CARC + specific RARC) override general rules
- **General rules** (CARC + any RARC) apply when no specific match
- **Group code rules** consider the adjustment group (CO, PR, PI, etc.)

### Quick Toggle

Use the denial toggle switch in the rules table to quickly enable/disable a rule's denial classification.

---

## Settings

### LLM Settings (Admin Only)

Configure AI/LLM integration:

1. Navigate to **Settings** → **LLM Settings**
2. Select your AI provider:
   - **OpenAI** (GPT-4, GPT-4o-mini)
   - **Anthropic** (Claude 3)
   - **Google** (Gemini)
3. Choose the model
4. Adjust parameters:
   - **Temperature**: 0.0 (focused) to 1.0 (creative)
   - **Max Tokens**: Response length limit
5. Customize the system prompt (optional)
6. Click **"Test Connection"** to verify
7. Click **"Save Settings"**

### API Key Configuration

The LLM API key is stored securely in environment secrets:

1. Navigate to your Replit project settings
2. Open the **Secrets** tab
3. Add secret: `LLM_API_KEY` = your API key
4. The application will detect the configured key

---

## User Management

**(Admin Only)**

### Viewing Users

1. Navigate to **Users** from the sidebar
2. View all users with their:
   - Name and email
   - Role
   - Status (Active, Inactive, Locked)
   - Last login

### Adding a User

1. Click **"Add User"**
2. Enter user details:
   - Email (required)
   - First and last name
   - Role
   - Department
   - Phone
3. Click **"Create User"**

Note: Users sign in via Replit Auth. Adding a user pre-creates their account.

### User Actions

From the user row actions menu:

| Action | Description |
|--------|-------------|
| **View Details** | View full user profile |
| **Edit User** | Update user information |
| **Change Role** | Assign Admin, Analyst, or Viewer role |
| **Lock User** | Temporarily disable login |
| **Unlock User** | Re-enable locked account |
| **Reset User** | Clear login attempts and unlock |
| **Deactivate** | Soft-delete user account |
| **Activate** | Restore deactivated account |
| **Delete** | Permanently remove user |

### Filtering Users

Use the filters to find users:
- Search by name, email, or department
- Filter by role
- Filter by status (Active, Inactive, Locked)

---

## FAQs

### Q: Why can't I see the Add User button?
**A**: Only users with the Admin role can manage other users. Contact your administrator to request access.

### Q: How do I get AI recommendations for a denial?
**A**: Open the denial detail view and click "Get AI Actions" or use the AI Denial Assistant chat.

### Q: Why is my AI connection failing?
**A**: Ensure the LLM_API_KEY is configured in your environment secrets and the correct provider/model is selected in Settings.

### Q: What's the difference between CARC and RARC codes?
**A**: 
- **CARC** (Claim Adjustment Reason Codes) explain why a claim was adjusted or denied
- **RARC** (Remittance Advice Remark Codes) provide additional context or instructions

### Q: How do I export denial data?
**A**: Use the export button in the Denials Workbench to download filtered data as CSV.

### Q: Can the AI see patient information?
**A**: No. The AI only receives anonymized billing data (codes, amounts, payers) and never has access to patient names, SSN, addresses, or other PHI.

### Q: How do I reset my session?
**A**: Click your profile icon and select "Sign Out", then sign back in.

---

## Getting Help

For additional support:
- Contact your organization's DenialFlow administrator
- Review the in-app tooltips and help text
- Check the Developer Documentation for technical details

---

*DenialFlow - Intelligent Denial Management*
