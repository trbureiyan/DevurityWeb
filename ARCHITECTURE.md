# Architecture

## Status

Active. This document reflects the architecture implemented in the current repository. Production-specific behavior must be verified against the deployed target branch and environment.

## Institutional Context & Purpose

**DevurityWeb** is the official web platform for the **Semillero de Investigación Devurity** (Cybersecurity & Software Engineering Research Seedbed) at **Universidad Surcolombiana** (Neiva, Colombia).

It fulfills two core operational needs:
1. **Public Information**: Institutional presentation, project portfolio catalog, news/events feed, gallery, and public member profiles.
2. **Internal Management**: Institutional member onboarding, dynamic QR-based attendance tracking, project traceability, profile editing, and role-based administration.

DevurityWeb also serves as the formal graduation thesis (*modalidad de grado*) for the core engineering team. The development scope is structured across two active workstreams:
- **Plataforma Web del Semillero**
- **Módulo de Trazabilidad de Proyectos**

## Tech Stack Overview

| Layer | Technology | Version | Purpose / Notes |
|---|---|---|---|
| Framework | Next.js (App Router) | 15.5.28 | RSC, Server Actions, Route Handlers |
| UI Library | React | 19.3.1 | Server & Client components |
| Language | TypeScript | 5.9.3 | Strict mode |
| Styling | Tailwind CSS | 4.3.3 | Configured via `@tailwindcss/postcss` |
| ORM | Prisma | 6.19.3 | Custom output path `lib/generated/prisma` |
| Database | PostgreSQL | 16+ | Relational datastore |
| Password Hashing | `bcryptjs` | 3.0.3 | Pure JavaScript wrapper (`lib/bcrypt.ts`) |
| Auth JWT (Node.js) | `jsonwebtoken` | 9.0.3 | Node.js route handlers (`lib/jwt.ts`) |
| Auth JWT (Edge) | Web Crypto API | Native | Edge Middleware (`lib/auth/jwt-edge.ts`) |
| Animations | Framer Motion | 14.6.0 | UI transitions (`LazyMotion` domAnimation) |
| Icons | Heroicons | 2.2.0 | Micro-icons via `components/icons/` |
| Attendance QR | `html5-qrcode` & `qrcode` | 2.3.8 / 1.5.4 | Camera scanning and QR rendering |
| Email Service | Nodemailer | 10.2.1 | Verification and password reset emails |
| Testing | node:test | Built-in | Node.js native test runner (`tests/*.node-test.ts`) |

## High-Level Architecture

```mermaid
graph TD
    Browser["Browser / Client"] -->|"HTTPS Request"| Edge["Vercel Edge Layer"]
    Edge --> MW["middleware.ts\n(Edge Runtime: Security, CSRF, RBAC, Path Traversal)"]

    MW -->|"Public Page"| RSC_PUBLIC["Server Component (RSC)\n(landing, about, gallery, projects)"]
    MW -->|"Protected Page"| RSC_PROTECTED["Server Component / Client Component\n(admin, profile, attendance)"]
    MW -->|"API Request"| RH["Route Handler\n(app/api/**)"]

    RSC_PUBLIC -->|"fetch cached"| DATA["lib/data/\n(landing, projects, updates)"]
    RSC_PROTECTED -->|"fetch data"| DATA
    RH -->|"business logic"| DATA

    DATA -->|"Queries"| REPO["repositories/\n(users, admin, skills, programs, updates)"]
    REPO -->|"Prisma Client Singleton"| DRIVER["lib/postgresDriver.ts"]
    DRIVER -->|"TCP Connection"| PG[("PostgreSQL Database")]

    RSC_PROTECTED -->|"Client State"| CTX["AuthContext (useAuth)"]
    CTX -->|"API Call"| RH

    RH -->|"JWT Node Sign/Verify"| JWT_NODE["lib/jwt.ts (jsonwebtoken)"]
    MW -->|"JWT Edge Verify"| JWT_EDGE["lib/auth/jwt-edge.ts (crypto.subtle HS256)"]
    RH -->|"CSRF Token Helper"| CSRF["lib/csrf.ts"]
    CTX -->|"CSRF Header Injection"| CSRF_HOOK["hooks/useCsrf.ts"]
```

## Layer Details

### 1. Middleware (`middleware.ts`)

Executes on every request before reaching page components or API handlers (excluding static assets, `_next`, images, and metadata files). Workflow:

1. **Active Session Check**: If `auth_token` cookie is present and user accesses `/auth/login`, decode token via Edge JWT and redirect to `/profile/[id]`.
2. **Path Normalization & Redirect Map**: Normalize trailing slashes; map `/auth`, `/login`, and `/register` to standard auth paths.
3. **Path Traversal & Fragment Hardening**: Block requests containing `..`, `%2e%2e`, `.env`, `.git`, `package.json`, `tsconfig`, `next.config`.
4. **Auth Guard**: Unauthenticated requests to protected paths (`/admin`, `/content_manager`, `/leader_proyect`, `/profile`, `/attendance`) redirect to `/auth/login` (pages) or return 401 JSON (APIs).
5. **RBAC Guard**: Enforces `role === "admin"` in the JWT payload for `/admin` and `/api/admin` routes. It also applies role-specific checks to `/content_manager` and `/leader_proyect` via `checkUserRoleAllowed()`.
6. **CSRF Validation**: State-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) verify matching `x-csrf-token` header and `csrf_token` cookie using constant-time comparison (`timingSafeEqual`). Exempt public routes bypass check.
7. **Auth Middleware Delegate**: Delegates fine-grained protected path verification to `lib/auth/middleware.ts`.

### 2. Route Handlers (`app/api/`)

Standard Next.js App Router REST route handlers:

- **Auth Endpoints** (`app/api/auth/`): `login`, `register`, `logout`, `refresh`, `me`, `csrf-token`, `forgot-password`, `reset-password`, `profile`, `skills`, `users`, `programs`, `verify-role`, `is-admin`.
- **Admin Endpoints** (`app/api/admin/`): `users` (paginated list, search, role/status update, delete), `attendances`, `dashboard`.
- **Domain Endpoints**: `/api/asistencia`, `/api/qr-dinamico`, `/api/contact`, `/api/skills`, `/api/team`, `/api/projects`, `/api/updates`.

**[DECISION]** Auth token set as `auth_token` in HttpOnly cookie with `SameSite=Strict` and `Secure` in production. Token subject (`sub`) contains BigInt user ID converted to string.

### 3. Business Logic & Caching Layer (`lib/data/`)

Server-side data fetchers wrapping repository calls with Next.js caching strategies:

| Module | Scope / Functionality | Caching Strategy |
|---|---|---|
| `landing.ts` | Quick nav, featured projects and gallery preview | Static previews are memoized per request; landing news comes from `lib/data/updates.ts` |
| `projects.ts` | Project catalog and category filters | `unstable_cache` on `getProjectsCatalog` (300s / 5 min) |
| `updates.ts` | News & announcements feed and landing news | `getUpdatesFeed` and `getLatestNewsForLanding`: 300s / 5 min. Both use the `updates` tag and never cache a failed query; development disables time-based expiration via `activeTTL()`. The management client reads fresh data through `GET /api/updates`. |
| `admin.ts` | Admin dashboard statistics | Dynamic / No cache (real-time query) |

*Note*: `app/page.tsx` explicitly sets `export const dynamic = "force-dynamic"` to guarantee fresh server rendering and avoid build-time database connection locks during production deployment.

The landing events section uses `getLatestNewsForLanding(3)` from `lib/data/updates.ts`. Its cache key is versioned as `latest-news-landing-v2`, and database failures are re-thrown instead of being cached as an empty list. Update mutations invalidate the shared `updates` tag.

The public updates feed and the management list intentionally use different read paths. Public pages may serve cached published updates, while authenticated administrators and content managers refresh the management list from the database to avoid editing stale IDs. The legacy `/content_manager` page redirects to `/updates` and no longer maintains a separate localStorage-based update source.

### 4. Data Access Layer (`repositories/`)

Isolated database access layer using the Prisma Client.

| Repository | Scope / Methods |
|---|---|
| `users/users.repositories.ts` | `findByEmailWithRole`, `findByUsername`, `findByIdWithFullProfile`, `createUser` (transactional), `updateUserProfile` (transactional profile/skills/links update), `existUserByEmail`, `activateUser`, `deleteInactiveUser` |
| `admin/users.repositories.ts` | `getAdminUsersPaginated` (search, role, status filters), `updateUserRole`, `updateUserStatus`, `deleteUserCompletely` |
| `skills/skills.repositories.ts` | Skill querying and creation |
| `programs/programs.repositories.ts` | Academic programs listing |
| `updates/updates.repositories.ts` | `getPublishedUpdates`, `getLatestUpdates` |

**BigInt Serialization Rule**: Prisma uses native `BigInt` for primary and foreign keys. JavaScript `JSON.stringify` cannot serialize BigInt. All repository and route handler functions **must** convert BigInt values using `.toString()` before returning response payloads. Never use `toBigInt()` for serialization — it converts toward BigInt, not away from it.

### 5. Database Layer (Prisma + PostgreSQL)

Prisma ORM mapping to 12 models. The domain models use `@default(autoincrement())` BigInt primary keys; `rate_limits` is a standalone table of expiring attempt counters keyed by an HMAC:

```mermaid
erDiagram
    users ||--o{ attendances : "logs"
    users ||--o{ user_skills : "has"
    users ||--o{ user_platforms : "links"
    users ||--o{ user_projects : "assigned"
    users }o--|| roles : "has role"
    users }o--o| programs : "enrolled in"
    skills ||--o{ user_skills : "belongs"
    platforms ||--o{ user_platforms : "belongs"
    projects ||--o{ user_projects : "belongs"

    users {
        BigInt id PK
        String email UK
        String password
        String name
        String last_name
        String username UK
        DateTime username_last_changed
        String personal_email
        Boolean is_active
        BigInt role_id FK
        BigInt program_id FK
        String motivation
        Int semester
        DateTime joined_at
    }

    roles {
        BigInt id PK
        String name UK
    }

    programs {
        BigInt id PK
        String name UK
    }

    skills {
        BigInt id PK
        String name UK
    }

    projects {
        BigInt id PK
        String slug UK
        String title
        String description
        String stage
        String[] focus_areas
        String[] stack
        String hero_image
        String cta_label
        String cta_href
        DateTime start_date
        Boolean is_archived
        DateTime created_at
        DateTime updated_at
    }

    updates {
        BigInt id PK
        String slug UK
        String title
        String description
        String display_date
        DateTime published_at
        String[] tags
        String border_color
        String href
        Boolean is_featured
        String status
        DateTime created_at
        DateTime updated_at
    }

    attendances {
        BigInt id PK
        DateTime attendance_date
        BigInt user_id FK
    }

    user_skills {
        BigInt id PK
        BigInt skill_id FK
        BigInt user_id FK
    }

    user_platforms {
        BigInt id PK
        String link
        BigInt platform_id FK
        BigInt user_id FK
    }

    user_projects {
        BigInt id PK
        BigInt project_id FK
        BigInt user_id FK
        String project_role
        Boolean is_active
    }
```

- **Cascade Deletes**: `attendances` -> `users` and `user_skills` -> `users` use `onDelete: Cascade`.
- **Manual Deletes**: `user_platforms` and `user_projects` use `onDelete: NoAction` and require explicit transaction cleanup inside `deleteUserCompletely` and `updateUserProfile`.
- **Custom Output Path**: Prisma client generated at `lib/generated/prisma/` via `prisma/schema.prisma`.

### 6. Client Layer & Hooks

- **AuthContext** (`contexts/AuthContext.tsx`): React Context providing `user`, `isAuthenticated`, `isLoading`, `login`, `logout`, `hasRole`, and `isAdmin` to all client components.
- **Custom Hooks**:
  - `useCsrf`: Fetches CSRF token from `/api/auth/csrf-token` and provides mutation helper `fetchWithCsrf`.
  - `useAuth`: Authentication actions plus initial and focus-triggered refresh synchronization through `/api/auth/refresh`.
  - `useProfileData`: Profile fetching and updating.
  - Data hooks: `usePrograms`, `useProjects`, `useUpdates`, `useAvailableSkills`, `useSkillObjects`, `useTokenValidation`.

## Security Architecture

### Dual JWT Verification Strategy

Edge Middleware cannot execute Node.js native modules (`jsonwebtoken`). The project uses two complementary implementations sharing `JWT_SECRET`:

| Context | Implementation | Target Module |
|---|---|---|
| Route Handlers (Node.js) | `jsonwebtoken` library | `lib/jwt.ts` |
| Edge Middleware (V8 Isolates) | Web Crypto API (`crypto.subtle` HS256) | `lib/auth/jwt-edge.ts` |

`/api/auth/refresh` validates the current cookie, loads the active user and current role from PostgreSQL, then issues a new four-hour JWT. This keeps role changes effective after refresh without trusting the stale role claim from the previous token. `/api/auth/me` uses `Cache-Control: private, no-store` because it returns session-specific data.

### Double-Submit Cookie CSRF Protection

1. Client fetches CSRF token from `GET /api/auth/csrf-token`.
2. Token stored in `csrf_token` cookie and returned in body.
3. Client includes token in `x-csrf-token` header on state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`).
4. Middleware validates token header against cookie using `timingSafeEqual` (`lib/csrf.ts`).

Exempt endpoints bypass CSRF checks: `/api/auth/login`, `/api/auth/register`, `/api/auth/logout`, `/api/auth/refresh`, `/api/auth/is-admin`, `/api/auth/forgot-password`, `/api/auth/reset-password`, `/api/qr-dinamico`, `/api/admin/attendances`. Note: `/api/asistencia` is exempt in middleware but validates CSRF internally in its route handler (`app/api/asistencia/route.ts`), so it is not listed as a public exception.

## Deployment & CI/CD Pipeline

- **Target Platform**: Vercel Serverless (Region `cle1` Cleveland, next to the database in `us-east-2`).
- **Vercel Build Command**: `prisma generate && prisma migrate deploy && next build`. Migrations use `DATABASE_URL_UNPOOLED` (direct connection); the app uses `DATABASE_URL` (pooled). The build does not run the seed.
- **CI Workflow** (`.github/workflows/ci.yml`):
  1. Setup Node.js 24.22.1 + pnpm 12.15.0.
  2. Install dependencies with `pnpm install --frozen-lockfile`.
  3. `npx prisma generate`.
  4. Typecheck: `npx tsc --noEmit`.
  5. Lint: `pnpm run lint`.
  6. Build: `pnpm run build`.

### Supply Chain Security

`pnpm-workspace.yaml` enforces supply chain hardening:

- **`allowBuilds`**: only whitelisted packages run install scripts (`@prisma/client`, `@prisma/engines`, `esbuild`, `prisma`, `sharp`, `unrs-resolver`).
- **`minimumReleaseAge: 1440`**: blocks packages published less than 24 hours ago.
- **`minimumReleaseAgeIgnoreMissingTime: true`**: skips the check gracefully when npm registry metadata lacks a `time` field.

Dependencies are pinned with exact versions (no `^` or `~`). The lockfile (`pnpm-lock.yaml`) is committed and used with `--frozen-lockfile` in CI.

## Known Limitations & Technical Debt

| Area | Issue | Impact | Mitigation / Status |
|---|---|---|---|
| Rate Limiting | Fixed-window counters in PostgreSQL (`rate_limits`) | One query per counter, plus a refund when a second counter rejects; up to twice the limit can pass across a window boundary; fails open if the table is unreachable | Limits in `lib/rateLimit.ts`; Redis only if the extra query becomes a cost |
| Automated Testing | Suite operational with node:test | Nine test files cover auth refresh, CSRF, JWT, profiles, projects, QR attendance, regex, updates, and URL validation; `tests/unit/` and `tests/integration/` remain empty | Extend coverage to `lib/` and `repositories/` |
| Auth Role Propagation | Existing JWTs retain their role claim until refresh | The client refreshes during initial synchronization and window focus; other clients keep the old claim until they refresh | Add persistent session revocation/versioning if immediate invalidation across clients becomes a requirement |
| BigInt Serialization | Manual `.toString()` requirement | Unhandled BigInts cause runtime `JSON.stringify` failure | Strict repository conversion convention |

## Verification Command Checklist

Before committing architectural or code changes:

1. `pnpm lint` — ESLint validation
2. `npx tsc --noEmit` — TypeScript strict typecheck
3. `pnpm test` — node:test runner execution
4. `pnpm build` — Production build compilation
