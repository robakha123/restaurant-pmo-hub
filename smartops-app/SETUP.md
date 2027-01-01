# SmartOps: Day 1 — authentication and local setup

**Scope:** one restaurant/organization with branches. This is a development checkpoint, not production approval.

## Start locally

Use Node.js 22 and open Terminal in the `smartops-app` directory.

```bash
npm ci
npm test
npm run provision -- branch "Pilot restaurant" "Amman"
```

The branch command prints an ID. Replace 1 below with the actual ID. Run this in Bash (password entry is hidden, do not hardcode or reuse a password):

```bash
read -rsp "New password (at least 15 characters): " PASSWORD; echo
printf '%s\n' "$PASSWORD" | npm run provision -- create-user OWNER01 "Pilot manager" hq_owner 1 "Management"
unset PASSWORD
npm start
```

Open http://localhost:3000, click through the welcome screen, enter OWNER01 and the password you chose. For a staff account use a different code, role `staff` and unique password. Roles: `staff`, `supervisor`, `branch_manager`, `hq_owner`.

Reset an existing account securely:

```bash
read -rsp "Replacement password: " PASSWORD; echo
printf '%s\n' "$PASSWORD" | npm run provision -- reset-user OWNER01
unset PASSWORD
```

Never use real staff data or credentials in GitHub issues, commits, screenshots or messages.

## What changed and why

- Removed automatic seed accounts and browser fallback credentials. New installs begin empty; setup is operator-only until an admin UI is implemented.
- Passwords are salted and hashed using Node's asynchronous scrypt (N=32768, r=8, p=3). The database column retains its legacy name `pin_code` for compatibility, but stores only the versioned hash. New passwords require 15–128 characters.
- Login creates an opaque random session token, persisted only as a digest on the server. Browser uses an HttpOnly, SameSite=Strict cookie, Secure in production, valid for 12 hours. Logout and reset revoke sessions.
- Login rate limits are persisted in SQLite: five attempts per account and 100 requests per IP per 15-minute window. Browser mutations use a custom header and origin validation.
- Removed unrelated Menu Pro advisory injections from SmartOps' entry page, not from the separate Menu Pro project. Task titles render as text, not HTML. Staff/non-HQ task changes must belong to the user's branch.
- Existing operational records are preserved. Legacy raw/unsalted credentials are replaced with a reset-required marker at first opening, and their sessions revoked; an operator must reset each authorized account. **Back up the database before migration.** Do not reset demo accounts for real-use deployments.
- The login screen now uses employee code/password for all four roles (the old phone, invitation and four-digit PIN mockup had no matching functional backend). Language is Arabic for this checkpoint; language switching, invitations and self-service reset are not implemented yet.

## Deployment (later, after approval)

Docker uses Node 22 and production mode. Serve through HTTPS; the secure cookie won't work over ordinary HTTP. Set `SMARTOPS_PUBLIC_ORIGIN` to the exact external HTTPS origin (no trailing slash, e.g. https://app.example.com). Use `SMARTOPS_TRUST_PROXY_HOPS` only if the trusted reverse-proxy network and exact hops are known; otherwise keep it unset. Incorrect trust configuration can weaken IP rate limiting.

Set `SMARTOPS_DATA_DIR` or mount a durable volume at `/app/data`. Do not bake or commit the data directory, secrets or backups into the image/repository. Take a backup and test restore before upgrade. Use a fresh DB for an independent pilot restaurant; do not add unrelated restaurant businesses as branches in a shared DB. Tenant isolation, operational UI wiring, access rules, monitoring, actual server setup and backup/restore still need review.

## Checkpoint validation

`npm test` runs API/security tests on temporary databases. A separate GitHub workflow checks SmartOps and runs its tests. Verify mobile browser login and staff/manager operational workflows before any real pilot.

## Day 2 — owner overview and task workflow

Open the owner workspace from the normal login flow. The leadership screen now reads live
branch names, active account counts, open logs and completion counts from SQLite. Completion
is calculated over all stored tasks, not a daily or shift-specific KPI; no percentage is
shown for branches with no tasks. On the same screen an HQ owner can pick an active branch,
create a task, mark it complete, and reopen it. Refreshing the page reads the persisted data.
The owner screen is the first live workflow; the remaining Stitch screens are still prototypes.

Use the staging branch with a separate empty volume. Log in with a test-only owner, check the
branch names and empty state, create a sample task, complete/reopen it, refresh, and verify the
same state from another authorized account. Do not use real restaurant data in staging.
Automated tests cover overview permissions, cross-branch task creation and completion,
input validation and idempotent completion. Browser acceptance and broader roles/features
remain required.

## Team workflow checkpoint — owner, employee and supervisor

The employee and supervisor now start on the live department task page. A branch
manager starts on the live management overview, scoped to their own branch. Other
prototype tabs are labeled as designs.

Task access is based on role, branch and normalized department name. Staff and
supervisors see and complete/reopen tasks for their own branch and department.
A supervisor can create tasks for that department only. Branch managers can
manage tasks for their own branch; HQ can manage all branches in this installation.
This is a department-level collaboration policy (not yet assignment to an
individual employee or independent restaurant tenant). Staff and supervisors
only receive their own personal log and handover records through the dashboard API.

For a staging acceptance test, provision a test staff account in the same test
branch and department that will be entered on the task form. Pick a unique
test-only password locally; do not send passwords or real employee information
in chat or GitHub. Create a department task from the owner interface, sign
in to staff in another browser profile, refresh and complete the task. Refresh
the owner dashboard and verify the completion count. The existing automated
tests cover department and branch isolation, supervisor creation and the
owner/staff handoff. A separate real-browser acceptance test is needed.

## Team administration checkpoint

HQ owners and branch managers can open **الفريق والصلاحيات** in the app.
HQ may manage staff, supervisors and branch managers across branches in this
installation. Branch managers can only manage staff and supervisors in their
own branch. HQ account provisioning stays operator-only. The team directory
never exposes credential hashes or passwords. Account creation requires a
unique employee code, full name, valid active branch, department, allowed role
and an initial password of 15–128 characters. Deactivating a subordinate account
revokes sessions; resetting its password revokes sessions and clears the
account's login throttle. Activation preserves an existing valid password;
a reset-required account must first receive a new password.

This is an administrator-assigned password flow, not a self-service invitation
or mandatory first-use change flow. Keep staging test-only; use a different
password for each test account. The real-user invitation/change-password
experience, audit trail, multi-restaurant tenant boundaries and browser
acceptance remain outstanding before a public launch.
