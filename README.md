# DeployOps — Cloud Deployment & Incident Management System

DeployOps is a MERN-stack Cloud Deployment and Incident Management MVP built to manage application services, track simulated deployment lifecycles, coordinate operational incidents with chronological timelines, enforce role-based access control (RBAC), and inspect administrative audit trails.

- **GitHub Repository**: https://github.com/akashii09/DeployOps

---

## Demo Video

- [Watch DeployOps Demo](https://drive.google.com/file/d/1DAXkLyqn7Tbwi27LX3GP2WDd9kE5I7VE/view?usp=drivesdk)

---

## Key Features

- **Authentication & Role-Based Access Control (`/login`, `/register`, `/api/auth`)**
  - HS256 JWT authentication with `bcryptjs` password hashing (`10` salt rounds) and `passwordHash` omitted from API responses.
  - Public registration (`POST /api/auth/register`) always assigns the read-only `viewer` role regardless of client payload.
  - Transactional CLI script (`npm run seed:admin`) for bootstrapping the first `admin` account safely.
- **Operations Dashboard (`/dashboard`, `GET /api/dashboard/summary`)**
  - Environment-filterable KPIs (`development`, `staging`, `production`), deployment success rate, status/severity breakdowns, and recent deployments and incidents scoped to the user's role.
- **Services Management (`/services`, `/services/:id`, `/api/services`)**
  - Shared service catalog with paginated search, filtering, sorting, service creation, editing, soft-deactivation (`isActive`), and protection against changing a service's `environment` after deployments reference it.
- **Deployment Management (`/deployments`, `/deployments/:id`, `/api/deployments`)**
  - Create pending deployment records (`version`, `commitSha`, `branch`, `releaseNotes`) for active services and transition them through a simulated workflow lifecycle (`pending` -> `in_progress` -> `successful` / `failed`).
  - *Note*: Deployments track state transitions in MongoDB only; DeployOps does not provision cloud infrastructure or trigger real CI/CD pipelines.
- **Incident Management & Timeline (`/incidents`, `/incidents/:id`, `/api/incidents`)**
  - Paginated incident listing with search, multi-field filtering, sorting, and incident creation linked to active services and optional deployments.
  - Incident detail view supports editing (`title`, `severity`, `description`), developer assignment (`Admin` via the active-developer directory; owning `Developer` self-assign/unassign), post-creation deployment linking/replacement (same service only), inline timeline comments (Admin & owning Developer), chronological timeline tracking (capped at `100` events per detail response), and lifecycle transitions (`open` -> `acknowledged` / `investigating` -> `resolved` -> `open` / `closed`) requiring a `resolutionSummary` upon resolution.
- **Admin Audit Logs Dashboard (`/audit-logs`, `GET /api/audit-logs`)**
  - Append-only `AuditLog` collection recording authentication, bootstrap, service, deployment, incident, and timeline events.
  - Admin-only UI supporting filtering (`action`, `targetModel`, `targetId`, `actor`, `actorType`, `status`, UTC `from`/`to` date range), sorting, pagination (`20` entries per page by default), and expandable sanitized JSON metadata inspection.

---

## Tech Stack

- **Frontend (`client/`)**: React `19`, Vite `8`, React Router `7`, Axios, Lucide React
- **Backend (`server/`)**: Node.js, Express `5`, Mongoose `9`, Zod `4`, `jsonwebtoken`, `bcryptjs`, `helmet`, `cors`, `express-rate-limit`, `dotenv`, `nodemon`
- **Database**: MongoDB (Atlas or local replica-set deployment for transactional bootstrap)

---

## Architecture Overview & Project Structure

Requests move through a layered client–server pipeline:

```text
React + React Router (client/)
  -> Axios client (Bearer token from sessionStorage, 401 expiry handling)
  -> Express 5 REST API (server/)
  -> Helmet, CORS, rate limiters, JWT authentication, RBAC & Zod validation
  -> Controllers & business services (ownership & lifecycle rules)
  -> Mongoose 9 models (User, Service, Deployment, Incident, IncidentTimeline, AuditLog)
  -> MongoDB
```

At startup, the backend validates environment requirements (`validateStartupEnv()`) and establishes the MongoDB connection before listening for HTTP traffic.

```text
DeployOps/
├── client/                              # React + Vite frontend
│   ├── src/
│   │   ├── components/                  # Route guards, KPI/status badges, forms, modals
│   │   │   └── incidents/               # Incident create, edit, status, assign, and deployment-link modals
│   │   ├── context/                     # AuthContext session management
│   │   ├── hooks/                       # useAuth hook
│   │   ├── layouts/                     # AuthLayout and responsive DashboardLayout
│   │   ├── pages/                       # Dashboard, Services, Deployments, Incidents, AuditLogs, Auth pages
│   │   ├── services/                    # Axios client and API service modules
│   │   └── utils/                       # Constants, formatters, API error/param helpers
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
└── server/                              # Express + Mongoose REST API
    ├── scripts/
    │   └── seedAdmin.js                 # One-time transactional first-admin bootstrap CLI
    ├── src/
    │   ├── config/                      # Environment loader/validator (env.js) & DB connection (db.js)
    │   ├── controllers/                 # Express request handlers
    │   ├── middleware/                  # authenticate, authorize, Zod validation, rate limits, errorHandler
    │   ├── models/                      # User, Service, Deployment, Incident, IncidentTimeline, AuditLog
    │   ├── routes/                      # Express routers mounted under /api/*
    │   ├── services/                    # Business logic, ownership enforcement, audit logging
    │   ├── tests/                       # Node test runner suites (node --test)
    │   └── utils/                       # DTO serializers, transaction.js, constants, ApiError
    ├── .env.example
    └── package.json
```

---

## User Roles & Permissions

| Role | Services | Deployments | Incidents | Dashboard & Audit Logs |
| :--- | :--- | :--- | :--- | :--- |
| **Admin** | List, view, create (with optional `owner` assignment), edit any service, deactivate any service | List, view, create for any active service, update status | List, view, create, update, assign, comment, link deployments, change status | Global dashboard metrics; exclusive access to `/audit-logs` and `GET /api/audit-logs` |
| **Developer** | Shared read access to catalog; create services (owner forced to self); edit and deactivate **only services they own** | View/create/update status **only for services they own** | List, view, create, update, comment, link deployments, and change status **only for services they own** *(assignment alone does not grant status-change permission)* | Dashboard service catalog counts globally; deployment and incident data scoped to owned services; no access to Audit Logs (`403`) |
| **Viewer** | Global read-only catalog access | Global read-only access | Global read-only access | Global read-only dashboard metrics; all write endpoints and Audit Logs return `403` |

---

## Local Installation & Setup

### Prerequisites

- Node.js (`v20+` recommended for native `node --test` and `fetch`)
- npm
- MongoDB Atlas cluster URI (or a local MongoDB replica set if running `seed:admin` transactions)

### 1. Install Dependencies

```bash
npm --prefix server install
npm --prefix client install
```

### 2. Configure Environment Variables

Copy the backend environment template and populate it locally:

```bash
cp server/.env.example server/.env
```

Required and optional environment variable names read by `server/src/config/env.js`:

- `PORT` — HTTP port for the Express API (defaults to `5001`)
- `NODE_ENV` — runtime environment name (defaults to `development`)
- `MONGO_URI` — MongoDB connection string (required for DB connection and `seed:admin`)
- `JWT_SECRET` — secret used to sign HS256 JWTs; **required for server startup**, validated to contain at least `32` non-whitespace characters
- `JWT_EXPIRES_IN` — JWT expiration window (defaults to `30m`)
- `CLIENT_URL` — allowed CORS origin (defaults to `http://localhost:5173`)

Optional frontend override (`client/src/services/axiosClient.js`):

- `VITE_API_BASE_URL` — API base URL if different from the default `http://localhost:5001/api` (can be set in `client/.env`)

### 3. First Admin Setup

Public registration (`POST /api/auth/register`) creates read-only `viewer` accounts only. To bootstrap the initial `admin` account on a fresh database, run the one-time CLI seed command:

```bash
cd server
ADMIN_NAME="Your Name" ADMIN_EMAIL="admin@example.com" ADMIN_PASSWORD="your-strong-password" npm run seed:admin
```

- `MONGO_URI` must be configured in the server runtime environment or `server/.env`.
- `ADMIN_NAME` (`2–80` characters), `ADMIN_EMAIL`, and `ADMIN_PASSWORD` (`8–128` characters) are supplied through runtime environment variables.
- Never commit `.env` files or real credentials.
- Run the bootstrap command once only, and do not run it concurrently.
- Admin creation and its `ADMIN_SEEDED` audit event execute within a MongoDB transaction, so the MongoDB deployment must support transactions (a replica set, as with MongoDB Atlas).
- Once the first admin exists, the CLI does not need to be run again and refuses to overwrite or reset existing accounts.

### 4. Run Locally

Start the backend API server (in `server/`, requires valid `MONGO_URI` and `JWT_SECRET`):

```bash
npm --prefix server run dev
```

Or without `nodemon`:

```bash
npm --prefix server start
```

Start the frontend Vite development server in a second terminal:

```bash
npm --prefix client run dev
```

Verify `GET http://localhost:5001/api/health` returns `200 OK`, then open `http://localhost:5173` in your browser.

---

## Testing & Build Verification

### Backend Tests

```bash
npm --prefix server test
```

Runs `node --test src/tests/*.test.js`. Verified result across the 12 backend test files (`auditLogs`, `auth`, `dashboard`, `db`, `deployments`, `env`, `errorMiddleware`, `incidents`, `models`, `seedAdmin`, `services`, `users`):

- **173 tests passed, 0 failed, 0 skipped across 19 suites** (`node --test`).
- Note: These suites test HTTP endpoints, authorization, validation, serializers, transaction rollback, and concurrency/conflict handling using mocked Mongoose model operations rather than a live MongoDB Atlas cluster.

### Frontend Production Build

```bash
npm --prefix client run build
```

Executes `vite build` into `client/dist/`. Current build artifacts in `client/dist/` (`Vite 8.4.2`):

- **Build output present**: `client/dist/assets/index-DHmucD-i.js` (`554.68 kB` / `554,689` bytes) and `client/dist/assets/index-DjSiiNwg.css` (`36.02 kB` / `36,020` bytes).
- Because the minified JavaScript bundle exceeds Vite's default `500 kB` threshold, Vite emits an advisory chunk-size warning only; this is not a functional failure or runtime error.

---

## API Overview

| Group | Base Path | Endpoints | Access |
| :--- | :--- | :--- | :--- |
| **Health** | `/api/health` | `GET /` | Public (excluded from general `/api` limiter) |
| **Auth** | `/api/auth` | `POST /register`, `POST /login`, `GET /me` | Public (`register`/`login` rate-limited); authenticated for `/me` |
| **Dashboard** | `/api/dashboard` | `GET /summary` | Authenticated (`admin`, `developer`, `viewer`) |
| **Services** | `/api/services` | `GET /`, `GET /:id`, `POST /`, `PATCH /:id`, `PATCH /:id/deactivate` | Authenticated; read for all roles, write for `admin` & `developer` (owner-restricted) |
| **Deployments** | `/api/deployments` | `GET /`, `GET /:id`, `POST /`, `PATCH /:id/status` | Authenticated; `admin` global, `developer` owner-scoped, `viewer` read-only |
| **Incidents** | `/api/incidents` | `GET /`, `GET /:id`, `POST /`, `PATCH /:id`, `PATCH /:id/status`, `POST /:id/comments`, `POST /:id/link-deployment` | Authenticated; `admin` global, `developer` owner-scoped, `viewer` read-only |
| **Audit Logs** | `/api/audit-logs` | `GET /` | Authenticated `admin` only (`403` for `developer` & `viewer`) |
| **Users** | `/api/users` | `GET /developers` | Authenticated `admin` only (`403` for `developer` & `viewer`) |

---

## AI Development Experience — Code0

Code0 (CodeZero) was used strictly as an AI design and code-review assistant across three focused read-only sessions rather than as an autonomous code generator. Each recommendation and finding was evaluated independently before deciding whether to implement a fix, clarify documentation, or accept the trade-off as a known MVP boundary.

### 1. REST API Design and Backend Review

Reviewed the Express/Mongoose REST API architecture, authorization rules, JWT configuration, error handling, and remaining edge cases across controllers, services, and middleware:

- [01 — REST API review prompt](docs/code0-evidence/01-rest-api-review-prompt.jpeg)
- [02 — Authorization alignment findings](docs/code0-evidence/02-authorization-findings.jpeg)
- [03 — JWT security and auth lifecycle findings](docs/code0-evidence/03-jwt-security-review.jpeg)
- [04 — MVP limitations and prioritized improvements](docs/code0-evidence/04-remaining-improvements.jpeg)
- [05 — Overall Code0 MVP assessment](docs/code0-evidence/05-code0-project-assesement.jpeg)

### 2. MongoDB Schema Design

Evaluated proposed Mongoose schemas, field constraints, `ObjectId` references versus embedded documents, indexing strategies, and pre-implementation verification checks for `User`, `Service`, `Deployment`, `Incident`, `IncidentTimeline`, and `AuditLog`:

- [06 — MongoDB schema design review prompt](docs/code0-evidence/06-mongodb-schema-prompt.jpeg)
- [07 — Collection schema proposals (`User` and `Service`)](docs/code0-evidence/07-database-schema.jpeg)
- [08 — Collection relationships and index recommendations](docs/code0-evidence/08-schema-relationships-indexes.jpeg)
- [09 — Pre-implementation checklist and design trade-offs](docs/code0-evidence/09-schema-design-explanations.jpeg)

### 3. Authentication and RBAC Security Review

Audited JWT generation/verification, password hashing, `authenticate`/`authorize` middleware, service-ownership enforcement, Zod input validation, rate limiting, and remaining medium-severity security limitations:

- [10 — Authentication and RBAC security review prompt](docs/code0-evidence/10-auth-rbac-security-review.jpeg)
- [11 — Verified authentication and RBAC controls](docs/code0-evidence/11-auth-rbac-security-review.jpeg)
- [12 — Confirmed medium-severity security limitations](docs/code0-evidence/12-confirmed-security-vulnerabilities.jpeg)

### Implemented Decisions vs. Deferred Findings

- **Implemented and independently tested**: Startup `JWT_SECRET` enforcement (`32+` non-whitespace characters in `server/src/config/env.js`), explicit service-ownership and role checks, normalized `ObjectId`-referenced schemas across the six collections, accurate RBAC documentation, centralized error sanitization, and offline mocked test coverage (`173` passing tests across `19` suites).
- **Evaluated and intentionally deferred (not all findings were fixed)**: The existing developer service-ownership rule for incident status transitions was retained and documented rather than restricting status changes to assignees only; likewise, per-account login lockout, server-side JWT revocation/blacklisting, refresh tokens, password reset/MFA, and character-class password complexity rules remain documented MVP limitations rather than implemented features.

---

## Security Measures Implemented

- **Password Security**: `bcryptjs` (`10` salt rounds), minimum `8`-character password validation, `select: false` on `User.passwordHash`, and explicit DTO serialization excluding credentials.
- **JWT Hardening**: Tokens pinned to `HS256` on signing and verification, `30m` default expiration, `JWT_SECRET` startup check enforcing at least `32` non-whitespace characters, and active-account verification on login and every authenticated request.
- **Authorization & Input Validation**: Route-level `authenticate` and `authorize(...)` middleware paired with service-layer ownership verification; Zod schema validation on bodies, params, and query strings (`.strict()` rejects unknown fields on core create/update/status/comment/link-deployment bodies and dashboard/audit-log queries, while Zod object parsing strips unknown keys on auth bodies, list queries, and `:id` param schemas); and regex metacharacter escaping for search queries.
- **HTTP Hardening & Rate Limiting**: `helmet` security headers, explicit `CLIENT_URL` CORS configuration, `authRateLimiter` (`20` req / `15` min) on `/api/auth/register` and `/api/auth/login`, and `apiRateLimiter` (`300` req / `15` min) on `/api` (excluding `/api/health`).
- **Audit Trail Safeguards**: `AuditLog` entries enforce `immutable: true` and block update/delete hooks at the Mongoose application layer, and `auditLogSerializer.js` recursively strips sensitive metadata keys (`password`, `token`, `secret`, `apiKey`, `privateKey`, `mongoUri`, `connectionString`, etc.) before returning DTOs to Admins.
- **Frontend Safety**: Admin route and sidebar checks prevent non-admin UI requests to `/api/audit-logs`, `AbortController` + request ID guards prevent stale responses, and audit metadata renders strictly as text via `JSON.stringify` inside `<pre>` without `dangerouslySetInnerHTML`.

---

## Known Limitations

- **Simulated deployment lifecycle**: Deployment status transitions update MongoDB records only; there is no integration with AWS, Azure, GCP, Kubernetes, or external CI/CD runners.
- **Mocked backend tests**: Backend unit/HTTP tests use mocked Mongoose operations; live end-to-end tests against a real MongoDB Atlas database are not automated in the suite.
- **No automated frontend test suite**: `client/package.json` includes `dev`, `build`, and `preview` scripts only (no Vitest/React Testing Library tests or ESLint script configured yet).
- **Application-level audit immutability**: `AuditLog` append-only protections operate inside Express/Mongoose middleware rather than cryptographic hash-chaining or database-level WORM storage rules.
- **No refresh tokens or password reset**: Sessions rely on short-lived HS256 JWTs (`30m` default) stored in browser `sessionStorage`, without refresh tokens or self-service password reset.

---

## Future Improvements

- Add automated frontend unit/component tests (Vitest + React Testing Library) and optional end-to-end Playwright coverage.
- Split the Vite frontend bundle via route-based lazy loading (`React.lazy`) to bring initial chunk sizes below `500 kB`.
- Connect deployment state transitions to webhook or CI/CD runner integrations for real infrastructure pipelines.
