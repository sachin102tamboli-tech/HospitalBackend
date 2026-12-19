# Hospital Management System backend

Node.js 20, Express and MongoDB REST API for the initial HMS MVP: authentication and roles, patients, doctors and appointments. This is a foundation for the phased requirements, not a production-ready clinical system; consultations, prescriptions, laboratory, pharmacy, billing and inpatient workflows remain future phases.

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

## Authentication and authorization

`POST /api/auth/login` issues a 15-minute HS256 bearer token. Send it as `Authorization: Bearer <token>`. `POST /api/auth/logout` increments the user's token version, revoking all their issued access tokens. There is no refresh token; sign in again after expiry. Inactive users are rejected. Login is rate-limited, passwords use bcrypt, and every protected API checks roles server-side.

Roles: `admin`, `doctor`, `receptionist`, `nurse`, `lab_technician`, `pharmacist`, `billing_staff`, `patient`.

## Initial API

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

List endpoints accept `page` and `limit` (maximum 100). Patient search accepts `search` to match name, patient number or mobile. Patient registration with a matching mobile number returns `409` and possible matches without creating a record. Staff can review those matches and retry with `confirmDuplicate: true`; records are never silently merged.

Appointment bookings reserve exact doctor start times using a unique MongoDB index, so concurrent duplicate requests conflict safely. This first iteration does not implement schedule capacity or duration-overlap rules; those depend on the hospital's schedule policy.

Authentication outcomes and important user, patient, doctor and appointment changes are recorded with actor, timestamp, request ID and limited change metadata. Audit records intentionally omit clinical field values.

## Security and production notes

Use HTTPS, managed secrets, MongoDB access controls, backups, monitoring and an approved privacy/retention policy in deployed environments. Define department-level and patient-record access rules before using real clinical data. This backend does not provide clinical decision support and must not autonomously diagnose or prescribe.

## Deploying to Vercel

Vercel detects the Express app exported from `src/app.js`; MongoDB connects lazily on the first request and reuses the connection across warm function invocations. Set these environment variables in the Vercel project settings for each required environment:

- `MONGODB_URI`: production MongoDB connection string. Allow Vercel's outbound connections in the MongoDB provider's network settings.
- `JWT_SECRET`: a unique production secret of at least 32 characters; do not reuse the development secret.
- `CORS_ORIGINS`: the exact deployed frontend origin(s), comma-separated.
- `NODE_ENV=production`

Keep local `.env`/`*.env` files out of deployments; `.vercelignore` excludes them. From the project root, authenticate with the Vercel CLI in your own terminal and run `vercel`. The first deployment may target production; later `vercel` deployments create previews and `vercel --prod` publishes to production. Configure and review the Vercel project/environment before the first deployment. Health is available at `/api/health`.
