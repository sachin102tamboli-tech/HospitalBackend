# Hospital Management System backend

Node.js 20, Express and MongoDB REST API for the HMS frontend. It includes authentication and role management, patient/doctor/department/schedule management, appointments, visits and versioned prescriptions, lab orders and catalogues, pharmacy inventory, billing/payments, admissions/nursing observations, reports, audit logs, and patient documents.

## Requirements and setup

- Node.js 20.19+ and MongoDB
- Copy `.env.example` to `.env` and set a random `JWT_SECRET` of at least 32 characters. If `.env` is absent, the backend loads `HSM_atlas-credentials.env`; set `DOTENV_CONFIG_PATH` to select another file.
- Set `MONGODB_URI` and, if needed, comma-separated `CORS_ORIGINS`.
- Install dependencies with `npm install`.
- Create the first administrator once:

```powershell
$env:ADMIN_NAME = "Hospital Administrator"
$env:ADMIN_EMAIL = "admin@example.com"
$env:ADMIN_PASSWORD = "use-a-unique-password-at-least-12-characters"
npm run create-admin
```

- Start with `npm run dev` or `npm start`; run workflow tests with `npm test`.

The initial-admin script refuses to create another administrator once one exists. Never use real patient information or production credentials in development.

### Safe local demo data

To seed synthetic staff, one patient, a department, doctor profile, and one empty ward bed, use a local loopback MongoDB database only:

```powershell
$env:NODE_ENV = "development"
$env:DEMO_PASSWORD = "use-a-unique-local-password"
npm run seed:demo
```

The script refuses to run outside development mode, requires a loopback MongoDB hostname, and never overwrites existing demo accounts/passwords. Demo sign-ins are `admin.demo@example.test`, `doctor.demo@example.test`, `nurse.demo@example.test`, `receptionist.demo@example.test`, `lab.demo@example.test`, `pharmacist.demo@example.test`, and `billing.demo@example.test`; use the `DEMO_PASSWORD` supplied when running the seed. It deliberately does not create diagnoses, prescriptions, lab results, medicine catalogues, or schedules; enter these only from hospital-approved information.

## Authentication and authorization

`POST /api/auth/login` issues a 15-minute HS256 bearer token. Send it as `Authorization: Bearer <token>`. `POST /api/auth/logout` increments the user's token version, revoking all their issued access tokens. There is no refresh token; sign in again after expiry. Inactive users are rejected. Login is rate-limited, passwords use bcrypt, and every protected API checks roles server-side.

Roles: `admin`, `doctor`, `receptionist`, `nurse`, `lab_technician`, `pharmacist`, `billing_staff`, `patient`, `radiology_technician`, `radiologist`, `ot_staff`, `blood_bank_staff`.

## API modules

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Health check |
| `POST /api/auth/login` | Public, rate-limited | Sign in |
| `POST /api/auth/logout`, `GET /api/auth/me` | Authenticated | Revoke tokens / current user |
| `GET/POST /api/users` | Admin | List and create staff accounts |
| `PATCH /api/users/:id/status` | Admin | Activate/deactivate an account |
| `GET/POST /api/patients`, `GET/PATCH /api/patients/:id` | Role-restricted | Patient registration, search and update |
| `GET/POST /api/doctors`, `PATCH /api/doctors/:id` | Role-restricted | Doctor directory and admin management |
| `GET/POST /api/appointments`, `PATCH /api/appointments/:id/status` | Role-restricted | Appointment booking and status lifecycle |
| `GET /api/audit-logs` | Admin | Search paginated audit events |
| `/api/departments`, `/api/schedules` | Admin / staff roles | Department setup and time-zone-aware doctor availability |
| `/api/visits`, `/api/prescriptions`, `/api/medicines` | Doctor / pharmacy roles | Visit lifecycle, doctor-only prescription finalization/amendment, version history, catalogue search by name/ingredient and medicine strength alternatives |
| `/api/lab-tests`, `/api/lab-orders` | Admin / clinician / lab roles | Test catalogue and order/result workflow |
| `/api/pharmacy` | Admin / pharmacist | Inventory batches, stock movement, and prescription dispensing |
| `/api/invoices`, `/api/payments` | Billing roles | Invoices, manual payments, refunds, and receipts |
| `/api/beds`, `/api/admissions` | Inpatient roles | Bed register, admissions, discharge, and nursing observations |
| `/api/reports` | Admin / management roles | Operational reports |
| `/api/patients/:patientId/documents` | Patient-care roles | Restricted GridFS document upload, download, and deletion |
| `POST /api/auth/change-password`, `/api/auth/forgot-password`, `/api/auth/reset-password` | Authenticated / public rate-limited | Password change and email one-time-code recovery |
| `/api/imaging-orders`, `/api/ultrasound-orders` | Clinician / radiology roles | Imaging orders, links to patient-uploaded images/PDFs and versioned report verification |
| `/api/emergency-encounters`, `/api/emergency-queue` | Emergency / nurse / clinician roles | Triage and emergency encounter workflow |
| `/api/surgery-requests`, `/api/ot/schedule` | Clinician / inpatient roles | Operation theatre requests and schedule |
| `/api/insurance-policies`, `/api/insurance-policies/:id/documents`, `/api/claims` | Admin / billing roles | Insurance policies, patient-document links for pre-authorization, and claim status |
| `/api/blood-bank/stock`, `/api/blood-units`, `/api/blood-requests`, `/api/blood-requests/:id/status`, `/api/blood-issues`, `/api/blood-returns` | Admin / clinician / nurse / blood-bank roles | Screened blood-unit inventory and approved, traceable issue/return workflows |

List endpoints accept `page` and `limit` (maximum 100). Patient search accepts `search` to match name, patient number or mobile. Patient registration with a matching mobile number returns `409` and possible matches without creating a record. Staff can review those matches and retry with `confirmDuplicate: true`; records are never silently merged.

Availability honors configured doctor schedules, timezone, and capacity; unique reservation keys prevent duplicate bookings. Billing, refunds, staff/doctor creation, bed assignment, prescription finalization/amendment/cancellation, and blood-unit issue workflows use MongoDB transactions. Use a replica-set database (including MongoDB Atlas) for those flows; a standalone MongoDB deployment does not support these transactions.

Authentication outcomes and important user, patient, doctor and appointment changes are recorded with actor, timestamp, request ID and limited change metadata. Audit records intentionally omit clinical field values.

## Security and production notes

Use HTTPS, managed secrets, MongoDB access controls, backups, monitoring and an approved privacy/retention policy in deployed environments. Define department-level and patient-record access rules before using real clinical data. This backend does not provide clinical decision support and must not autonomously diagnose or prescribe.

Email password recovery requires SMTP configuration (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`). Until configured, recovery returns a clear service-unavailable response. SMS recovery, online payment gateways, external lab integrations, and automated antivirus scanning require separately selected and configured providers. Do not use the system with real patient information until the organization has completed privacy, security, clinical, and operational review.

## Deploying to Vercel

Vercel detects the Express app exported from `src/app.js`; MongoDB connects lazily on the first request and reuses the connection across warm function invocations. Set these environment variables in the Vercel project settings for each required environment:

- `MONGODB_URI`: production MongoDB connection string. Allow Vercel's outbound connections in the MongoDB provider's network settings.
- `JWT_SECRET`: a unique production secret of at least 32 characters; do not reuse the development secret.
- `CORS_ORIGINS`: the exact deployed frontend origin(s), comma-separated.
- `NODE_ENV=production`

Keep local `.env`/`*.env` files out of deployments; `.vercelignore` excludes them. From the project root, authenticate with the Vercel CLI in your own terminal and run `vercel`. The first deployment may target production; later `vercel` deployments create previews and `vercel --prod` publishes to production. Configure and review the Vercel project/environment before the first deployment. Health is available at `/api/health`.
