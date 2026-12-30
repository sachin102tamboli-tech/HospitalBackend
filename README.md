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

To seed synthetic staff, a linked patient portal account, a department, a doctor profile, weekday doctor availability, one unlinked sample patient, and one empty ward bed, use a local loopback MongoDB database only:

```powershell
$env:NODE_ENV = "development"
$env:DEMO_PASSWORD = "use-a-unique-local-password"
$env:MONGODB_URI = "mongodb://127.0.0.1:27017/hospital_management_demo"
npm run seed:demo
```

The script refuses to run outside development mode, requires a loopback MongoDB hostname, and never overwrites existing demo accounts/passwords. Demo sign-ins are `admin.demo@example.test`, `doctor.demo@example.test`, `patient.demo@example.test`, `nurse.demo@example.test`, `receptionist.demo@example.test`, `lab.demo@example.test`, `pharmacist.demo@example.test`, and `billing.demo@example.test`; use the `DEMO_PASSWORD` supplied when running the seed. It does not create diagnoses, prescriptions, lab results, medicine catalogues, or other clinical records; enter these only from hospital-approved information.

## Authentication and authorization

`POST /api/auth/login` issues a 15-minute HS256 bearer token. Send it as `Authorization: Bearer <token>`. `POST /api/auth/logout` increments the user's token version, revoking all their issued access tokens. There is no refresh token; sign in again after expiry. Inactive users are rejected. Login is rate-limited, passwords use bcrypt, and every protected API checks roles server-side.

Roles: `admin`, `doctor`, `receptionist`, `nurse`, `lab_technician`, `pharmacist`, `billing_staff`, `patient`, `radiology_technician`, `radiologist`, `ot_staff`, `blood_bank_staff`.

## API modules

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Health check |
| `POST /api/auth/login`, `POST /api/auth/patient/signup` | Public, rate-limited | Staff/patient sign-in and patient account registration |
| `POST /api/auth/logout`, `GET /api/auth/me` | Authenticated | Revoke tokens / current user |
| `GET/POST /api/users` | Admin | List and create staff accounts |
| `PATCH /api/users/:id/status` | Admin | Activate/deactivate an account |
| `GET/POST /api/patients`, `GET/PATCH /api/patients/:id` | Role-restricted | Patient registration, search and update |
| `GET /api/patients/me`, `GET /api/patients/me/history` | Patient | Own profile and authorized medical history |
| `GET /api/doctors`, `GET /api/doctors/:id`, `POST /api/doctors`, `PATCH /api/doctors/:id` | Public reads / admin writes | Doctor directory and profile management |
| `GET/POST /api/appointments`, `GET /api/appointments/:id`, `GET /api/appointments/my`, `PATCH /api/appointments/:id/cancel`, `PATCH /api/appointments/:id/status` | Role-restricted | Appointment booking, patient access, cancellation, and status lifecycle |
| `GET /api/doctors/:id/slots?date=YYYY-MM-DD`, `GET /api/doctors/:id/availability?from=YYYY-MM-DD&days=30` | Public | Live appointment slots and available dates |
| `GET /api/opd/queue` | Admin / doctor / nurse / receptionist | Paginated checked-in and in-consultation queue; doctor accounts see only their own patients |
| `GET /api/audit-logs` | Admin | Search paginated audit events |
| `/api/departments`, `/api/schedules` | Admin / staff roles | Department setup and time-zone-aware doctor availability |
| `/api/visits`, `/api/prescriptions`, `/api/medicines` | Doctor / pharmacy roles | Visit lifecycle, doctor-only prescription finalization/amendment, version history, catalogue search by name/ingredient and medicine strength alternatives |
| `/api/lab-tests`, `/api/lab-orders` | Admin / clinician / lab roles | Test catalogue and order/result workflow |
| `/api/pharmacy` | Admin / pharmacist | Inventory batches, stock movement, and prescription dispensing |
| `/api/invoices`, `/api/payments`, `/api/charge-masters` | Billing roles; charge masters are admin-managed | Itemized invoices, server-priced charge-master items, manual payments, refunds, and receipts |
| `/api/beds`, `/api/admissions` | Inpatient roles | General, private/special, ICU/CCU/NICU/PICU, isolation and emergency bed register; unit census, admissions, audited bed transfers, discharge, and nursing observations |
| `/api/reports` | Admin / management roles | Operational reports |
| `/api/patients/:patientId/documents` | Patient-care roles | Restricted GridFS document upload, download, and deletion |
| `POST /api/auth/change-password`, `/api/auth/forgot-password`, `/api/auth/reset-password` | Authenticated / public rate-limited | Password change and email one-time-code recovery |
| `/api/imaging-orders`, `/api/ultrasound-orders` | Clinician / radiology roles | Imaging orders, links to patient-uploaded images/PDFs and versioned report verification |
| `/api/emergency-encounters`, `/api/emergency-queue` | Emergency / nurse / clinician roles | Triage and emergency encounter workflow |
| `/api/surgery-requests`, `/api/ot/schedule` | Clinician / inpatient roles | Operation theatre requests and schedule |
| `/api/insurance-policies`, `/api/insurance-policies/:id/documents`, `/api/claims` | Admin / billing roles | Insurance policies, patient-document links for pre-authorization, and claim status |
| `/api/blood-bank/stock`, `/api/blood-units`, `/api/blood-requests`, `/api/blood-requests/:id/status`, `/api/blood-issues`, `/api/blood-returns` | Admin / clinician / nurse / blood-bank roles | Screened blood-unit inventory and approved, traceable issue/return workflows |

List endpoints accept `page` and `limit` (maximum 100). Patient search accepts `search` to match name, patient number or mobile. Patient registration with a matching mobile number returns `409` and possible matches without creating a record. Staff can review those matches and retry with `confirmDuplicate: true`; records are never silently merged.

The patient portal uses the patient signup/login endpoints, `/api/patients/me` and `/api/patients/me/history`, and the patient appointment endpoints described above. Patient history includes finalized prescription versions only; laboratory results are returned only after verification. The patient profile response omits internal account and audit references.

Availability honors configured doctor schedules, timezone, and capacity; unique reservation keys prevent duplicate bookings. Billing, refunds, staff/doctor creation, bed assignment, prescription finalization/amendment/cancellation, and blood-unit issue workflows use MongoDB transactions. Use a replica-set database (including MongoDB Atlas) for those flows; a standalone MongoDB deployment does not support these transactions.

### OPD and inpatient care

The OPD queue at `GET /api/opd/queue` contains appointments in `checked_in` or `in_consultation` status, ordered by appointment time. It accepts the standard `page` and `limit` parameters and an optional `status` filter with either queue status. Doctor accounts are scoped to their linked active doctor profile. Check patients in and advance or complete visits through the appointment status API.

Beds can be filtered using `available=true|false`, `unitType`, `roomType`, and `ward`; `GET /api/beds/census` returns active-bed totals grouped by care unit and room class. Supported care units are `general`, `semi_private`, `private`, `icu`, `ccu`, `nicu`, `picu`, `isolation`, and `emergency`; room classes are `shared`, `private`, `deluxe`, `suite`, and `critical_care`. Create beds with `POST /api/beds` using `ward`, `bedNumber`, and optional `room`, `unitType`, `roomType`, `dailyRate`, and `amenities`.

Admissions reserve beds transactionally. Transfer an active admission with `POST /api/admissions/:id/transfer` and `{ "bedId": "<destination bed id>", "reason": "Escalation to ICU" }`; the destination reservation, source-bed release, admission update, and transfer history are one transaction. Discharge releases the assigned bed in the same way. Admission/transfer/discharge require a MongoDB replica set.

Administrators maintain IPD charge items through `POST/PATCH /api/charge-masters`; billing staff and receptionists can read active items. Charge items include a unique code, category, billing unit, and rate. Invoices may reference a charge master with `{ "chargeMasterId": "<charge id>", "quantity": 2 }`; the API snapshots the current master name and rate and ignores client-supplied prices for that line. Existing custom invoice lines remain supported.

### Appointment booking

An administrator must assign a department to a doctor and configure working schedules with `POST /api/schedules` before the doctor can receive bookings. Schedules include weekday (`dayOfWeek`, Sunday `0`), local `startTime`/`endTime`, IANA `timeZone`, `slotDurationMinutes`, `capacity`, and effective dates. Public doctor availability endpoints return only future slots that have remaining capacity. The dates endpoint defaults to 30 days from today and accepts `days` from 1 to 90.

Booking uses the existing patient and doctor records. Patient-role requests derive `patientId` from the authenticated user's linked patient record (a supplied ID, if present, must match); admin and receptionist requests must provide it. `startsAt` is a future ISO 8601 timestamp returned by the slots endpoint. Example:

```json
{
  "doctorId": "507f1f77bcf86cd799439011",
  "startsAt": "2030-01-15T03:30:00.000Z",
  "reason": "Routine consultation"
}
```

The successful `201` response is the created appointment, including its server-assigned patient, doctor, department, status, and timestamps. Patient access to appointment details and cancellation is restricted to the patient's own linked record. Cancellation is available as `PATCH /api/appointments/:id/cancel` (204 response); the existing `DELETE /api/appointments/:id` behavior remains supported.

Concurrency is protected by a partial unique MongoDB index on `appointments.reservationKey`, with one reservation key per capacity seat and scheduled start time. Concurrent requests retry a duplicate-key collision into another configured seat; when capacity is exhausted, booking returns `409`. Cancelled/completed appointments release their reservation. The appointments collection must retain this unique index in every deployment.

Authentication outcomes and important user, patient, doctor and appointment changes are recorded with actor, timestamp, request ID and limited change metadata. Audit records intentionally omit clinical field values.

## Security and production notes

Use HTTPS, managed secrets, MongoDB access controls, backups, monitoring and an approved privacy/retention policy in deployed environments. Define department-level and patient-record access rules before using real clinical data. This backend does not provide clinical decision support and must not autonomously diagnose or prescribe.

Email password recovery requires SMTP configuration (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`). Until configured, recovery returns a clear service-unavailable response. SMS recovery, online payment gateways, external lab integrations, and automated antivirus scanning require separately selected and configured providers. Do not use the system with real patient information until the organization has completed privacy, security, clinical, and operational review.

## Deploying to Vercel

Vercel detects the Express app exported from `src/app.js`; MongoDB connects lazily on the first request and reuses the connection across warm function invocations. Set these environment variables in the Vercel project settings for each required environment:

- `MONGODB_URI`: production MongoDB connection string. Allow Vercel's outbound connections in the MongoDB provider's network settings.
- `JWT_SECRET`: a unique production secret of at least 32 characters; do not reuse the development secret.
- `CORS_ORIGINS`: the exact deployed frontend origin(s), comma-separated. The default allows `https://hms-front-end-tau.vercel.app` and `http://localhost:4200`; set this explicitly for production and include each required frontend origin without a trailing slash. Vercel preview URLs have different origins and must be added if they need API access.
- `NODE_ENV=production`

Keep local `.env`/`*.env` files out of deployments; `.vercelignore` excludes them. From the project root, authenticate with the Vercel CLI in your own terminal and run `vercel`. The first deployment may target production; later `vercel` deployments create previews and `vercel --prod` publishes to production. Configure and review the Vercel project/environment before the first deployment. Health is available at `/api/health`.
