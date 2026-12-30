# Staff Annual Leave Planner

| Role | Can see | Can change |
|---|---|---|
| Admin (one) | Everything | Departments, supervisors, staff, leave |
| Supervisor | Own department | Own department's staff and leave |
| Staff | Own department's leave dates | Nothing |

## Setup
1. Create a **private** GitHub repository for the data, e.g. `leave-data`, with a README.
2. Create a fine-grained GitHub token limited to that repository, permission **Contents: Read and write**.
3. In the Vercel project for this code, add these environment variables:
   - `DATA_REPO` = `yourname/leave-data`
   - `GITHUB_TOKEN` = the token
   - `ADMIN_PASSWORD` = a strong password (8+ characters)
   - `SESSION_SECRET` = 32+ random characters
4. Deploy. Log in as `admin`, add departments, then supervisors and staff.

To show the health centre logo on the login page, add it as `logo.png` next to `index.html`.
