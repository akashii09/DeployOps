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
  - **Developer**: Shared read access to the service catalog; read/write access to deployments and incidents strictly scoped to services they own.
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
- `JWT_SECRET` — secret string used to sign HS256 JWT tokens (required for startup)
- `JWT_EXPIRES_IN` — JWT lifetime (backend defaults to `30m`)
- `CLIENT_URL` — allowed CORS origin (defaults to `http://localhost:5173`)

Optional frontend environment override:
- By default, `client/src/services/axiosClient.js` targets `http://localhost:5001/api`. You can override this with `VITE_API_BASE_URL` in a `client/.env` file if needed.

### 3. Run Locally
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

---

## Known Limitations

- **Mocked backend tests**: The suites under `server/src/tests/` use mocked Mongoose operations for offline HTTP/unit testing rather than running against a live MongoDB Atlas instance.
- **No automated frontend test suite**: `client/package.json` includes dev/build/preview scripts only; there are no automated Vitest/React Testing Library tests or lint scripts configured yet.
- **Simulated deployment lifecycle**: Deployment status changes update MongoDB workflow state only and do not connect to external cloud providers (AWS, Azure, GCP) or CI/CD runners.
- **Remaining incident UI controls**: Backend endpoints exist for incident editing/assignment (`PATCH /api/incidents/:id`), adding comments (`POST /api/incidents/:id/comments`), and linking deployments after creation (`POST /api/incidents/:id/link-deployment`), but frontend UI controls for those three actions are not implemented yet.
- **No user-directory endpoint**: The backend does not expose an endpoint to list active developers by name or email, so user IDs in resource views appear as `You` or shortened ObjectIds and incident creation omits an assignee dropdown.
