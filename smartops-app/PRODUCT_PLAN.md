# SmartOps: proposed product structure

Status: proposal for product-owner review; not a claim that the modules are all implemented.
Aim: a restaurant operations control system, rather than a collection of disconnected screens.

## Core user journey

1. Owner/manager configures restaurant branches, departments and staff access.
2. Manager builds or selects recurring operational checklists (opening, ongoing
   operations, closing) and assigns them to a branch, department and shift.
3. Staff open a personal daily workspace, complete checks and flag exceptions.
4. Supervisor reviews incomplete/high-priority checks; manager assigns corrective
   action and records resolution.
5. Shift handover captures pending tasks, important notes and verified incidents.
6. Owner sees actual completion, exceptions and operational trends per branch.

## Proposed navigation

- **Leadership:** actual branch performance, outstanding work, critical open issues.
- **Daily operations:** checklist templates, schedules/shift instances, assignments and completion.
- **Team:** staff accounts, departments, branch and role-based access.
- **Shifts:** start, handover, close, review.
- **Incidents:** waste, maintenance, service/guest feedback; investigation and closure.
- **SOPs:** role/department-specific procedures and versioned instructions linked to tasks.
- **Reports:** completion and exceptions over a defined date range, backed by records.

### Testable pilot scope

- One restaurant installation with its branches; separate test data.
- Owner creates staff through app; staff sign in and complete actual tasks.
- A shift-specific operating checklist, a handover, and at least one incident flow.
- No fictional statistics; every indicator has a documented definition and empty state.
- Branch/department access tests, secure login, tested backup/restore, and live browser acceptance.

## Decisions to review with the product owner

- Primary user: single-store manager or multi-branch restaurant owner?
- Which two operating problems cause the greatest daily loss/time cost?
- Who should approve completed quality/safety checks, and which evidence is necessary?
- Which departments and recurring tasks should be in the initial checklist library?
- Should employee account activation use a private invitation link or operator-managed
  initial credentials? Initial implementation is administrator-managed for staging;
  invitation/first-use password change remain before public onboarding.
- Independent restaurants must not be represented merely as branches in one
  shared database: validate tenant isolation or use separately deployed installations
  before adding independent businesses.

## Deferred until core operational workflow is proven

Public self-service registration, payments/billing, AI automation, integrations
with external POS systems, native mobile apps and advanced report exports.
