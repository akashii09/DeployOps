# DeployOps — Cloud Deployment & Incident Management System

DeployOps is a MERN-stack Cloud Deployment and Incident Management MVP designed to manage services, track simulated deployment lifecycles, coordinate operational incidents, and enforce role-based access control with append-only audit logging.

---

## Implemented Features

- **Authentication & Security**
  - JWT authentication (HS256) with `bcryptjs` password hashing and explicit `passwordHash` exclusion from API serialization.
  - Public registration (`POST /api/auth/register`) always assigns the read-only `viewer` role.
  - Rate limiting on authentication routes (`20` requests / `15` min) and general `/api` routes (`300` requests / `15` min), with `/api/health` excluded from the general API limiter.
- **Role-Based Access Control (RBAC)**
  - **Admin**: Global read/write access across services, deployments, incidents, and the dashboard.
  - **Developer**: Shared read access to the service catalog; can create services and edit/deactivate services they own. Deployment and incident operations are restricted by service ownership (developers can change incident status when they own the associated service; assignment alone does not grant that permission).
  - **Viewer**: Global read-only access across the dashboard, service catalog, deployments, and incidents.
- **Operations Dashboard (`/dashboard`, `GET /api/dashboard/summary`)**
  - Environment-filterable KPIs (`development`, `staging`, `production`), deployment success rate, status/severity breakdowns, and recent deployments and incidents scoped by role.
- **Service Catalog (`/services`, `/services/:id`, `/api/services`)**
  - Paginated search, filtering, and sorting; service creation, editing, and soft-deactivation (`isActive`); and protection against changing a service's `environment` after deployments exist.
- **Deployment Lifecycle Tracking (`/deployments`, `/deployments/:id`, `/api/deployments`)**
  - Create pending deployment records (`version`, `commitSha`, `branch`, `releaseNotes`) for active services and transition them through the simulated lifecycle (`pending` -> `in_progress` -> `successful` / `failed`).
  - **Note on simulation**: Deployments represent tracked workflow state transitions in MongoDB. DeployOps does **not** provision infrastructure or trigger real deployments on AWS, Azure, GCP, or Kubernetes.
- **Incident Management & Timeline (`/incidents`, `/incidents/:id`, `/api/incidents`)**
  - Paginated incident listing with search, multi-field filtering, and sorting; incident creation linked to active services and optional deployments; chronological read-only timeline (API-capped at `100` events); and status lifecycle transitions (`open` -> `acknowledged` / `investigating` -> `resolved` -> `open` / `closed`) requiring a `resolutionSummary` upon resolution.
- **Append-Only Audit Logs (`AuditLog` model)**
  - Records user/system events (`auth`, `service`, `deployment`, `incident`, and `timeline` mutations) in a separate append-only collection.

---

## Tech Stack & Architecture

- **Frontend (`client/`)**: React 19, Vite 8, React Router 7, Axios, Lucide React
- **Backend (`server/`)**: Node.js, Express 5, Mongoose 9, Zod 4, `jsonwebtoken`, `bcryptjs`, `helmet`, `cors`, `express-rate-limit`
- **Database**: MongoDB Atlas (via Mongoose)

### Architecture Overview

Requests flow through a layered client-server pipeline:

```text
React + React Router
  → Axios API client
  → Express REST API
  → Authentication, RBAC, Zod validation and error-handling middleware
  → Controllers and business services
  → Mongoose models
  → MongoDB Atlas
```

At startup, the backend validates required environment configuration and connects to MongoDB before starting its HTTP listener. Data persistence is structured across six Mongoose models: `User`, `Service`, `Deployment`, `Incident`, `IncidentTimeline`, and `AuditLog`.

```text
DeployOps/
├── client/                  # React + Vite frontend
│   ├── src/
│   │   ├── components/      # Shared UI, modals (services, deployments, incidents)
│   │   ├── context/         # AuthContext session management
│   │   ├── hooks/           # Custom hooks (useAuth)
│   │   ├── layouts/         # AuthLayout and responsive DashboardLayout
│   │   ├── pages/           # Dashboard, Services, Deployments, Incidents, Auth pages
│   │   ├── services/        # Axios client & API modules
│   │   └── utils/           # Constants, formatters, API error helpers
├── server/                  # Express + Mongoose REST API
│   ├── src/
│   │   ├── config/          # Environment loader (env.js) & MongoDB connection (db.js)
│   │   ├── controllers/     # HTTP request handlers
│   │   ├── middleware/      # Auth, RBAC, Zod validation, rate limits, error handling
│   │   ├── models/          # User, Service, Deployment, Incident, IncidentTimeline, AuditLog
│   │   ├── routes/          # Express routers mounted under /api/*
│   │   ├── services/        # Business logic & ownership enforcement
│   │   ├── tests/           # Node test runner suites (node --test)
│   │   └── utils/           # Serializers, constants, ApiError
└── docs/                    # Project documentation directory
```

---

## Local Setup

### Prerequisites
- Node.js (v20+ recommended for native `node --test` and `fetch`)
- npm
- A MongoDB Atlas cluster URI (or local MongoDB URI)

### 1. Install Dependencies
```bash
npm --prefix server install
npm --prefix client install
```

### 2. Configure Environment Variables
Copy the backend environment template and fill in your local values:
```bash
cp server/.env.example server/.env
```

Edit `server/.env` with your own credentials:
- `PORT` — API port (defaults to `5001`)
- `NODE_ENV` — environment name (`development`)
- `MONGO_URI` — MongoDB connection string targeting the `deployops` database
- `JWT_SECRET` — secret string used to sign HS256 JWT tokens; required for server startup, must contain at least `32` non-whitespace characters, and is validated during startup (never commit or expose an actual secret)
- `JWT_EXPIRES_IN` — JWT lifetime (`30m` by default)
- `CLIENT_URL` — allowed CORS origin (defaults to `http://localhost:5173`)

Optional frontend environment override:
- By default, `client/src/services/axiosClient.js` targets `http://localhost:5001/api`. You can override this with `VITE_API_BASE_URL` in a `client/.env` file if needed.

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
Start the backend API server (requires a valid `MONGO_URI` and `JWT_SECRET` in `server/.env`):
```bash
npm --prefix server run dev
```
Or run without nodemon:
```bash
npm --prefix server start
```

Start the frontend Vite development server in a second terminal:
```bash
npm --prefix client run dev
```

Confirm the API health endpoint responds on `GET /api/health` (port `5001` by default) and open `http://localhost:5173` in your browser.

---

## Testing & Build Verification

Run the backend test suite:
```bash
npm --prefix server test
```
*(Executes `node --test src/tests/*.test.js`.)*

Run the frontend production build:
```bash
npm --prefix client run build
```
*(Executes `vite build` into `client/dist/`.)*

### Testing Evidence

- **Backend (`npm --prefix server test`)**: `110` tests passed, `0` failed, across `15` suites using Node's built-in test runner (`node --test`). These suites use mocked Mongoose operations rather than running against a live MongoDB Atlas instance.
- **Frontend (`npm --prefix client run build`)**: Production build succeeded using `Vite 8.4.2` (`2310` modules transformed). Vite emits a bundle-size warning because the minified JavaScript bundle (`500.33 kB`) is slightly above Vite's `500 kB` warning threshold. There is no automated frontend test suite.

---

## Code0 AI-Assisted Development

Code0 was used as a development and review assistant during key design and audit checkpoints. The implementation and verification were independently carried out by the developer:

1. **MongoDB Schema Design Review**: Code0 assisted with reviewing schema structure, relationships, validation rules, and indexes. The developer independently implemented and verified the resulting application behavior.
2. **REST API Design Review**: Code0 assisted with reviewing REST API contracts, request/response structures, validation, and endpoint behavior. The developer independently verified the implementation through backend tests and application workflows.
3. **Authentication and RBAC Security Audit**: Code0 assisted with reviewing JWT authentication, password handling, role permissions, ownership checks, and security controls. The developer independently verified the implementation through tests and role-based browser workflows.
4. **Incident Lifecycle Architecture Review**: Code0 assisted with reviewing incident transitions, authorization rules, timeline events, and resolution/reopening behavior. The developer independently verified the implemented lifecycle through browser workflows and backend tests.

---

## Repository and Screenshots

- **GitHub repository**: https://github.com/akashii09/DeployOps
- **Application screenshots**: To be added.

---

## Known Limitations

- **Simulated deployment lifecycle**: Deployment status changes update MongoDB workflow state only and do not provide real cloud provider (AWS, Azure, GCP) or CI/CD deployment integration.
- **Mocked backend tests**: The suites under `server/src/tests/` use mocked Mongoose operations for offline HTTP/unit testing rather than running against a live MongoDB Atlas instance.
- **No automated frontend test suite**: `client/package.json` includes dev/build/preview scripts only; there are no automated Vitest/React Testing Library tests or lint scripts configured yet.
- **Remaining incident UI controls**: Backend endpoints exist for incident editing/assignment (`PATCH /api/incidents/:id`), adding comments (`POST /api/incidents/:id/comments`), and linking deployments after creation (`POST /api/incidents/:id/link-deployment`), but these actions are not exposed in the frontend UI yet.
- **No user-directory endpoint**: The backend does not expose an endpoint to list active developers by name or email, so user IDs in resource views appear as `You` or shortened ObjectIds and incident creation omits an assignee dropdown.
- **No password reset or refresh-token mechanism**: Users authenticate with short-lived HS256 JWT tokens (`30m` default) without refresh tokens or self-service password reset flows.
