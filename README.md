# FeastWeave Server

The Express 5 and TypeScript API for [FeastWeave](https://github.com/engr-billalhossain/FeastWeave-Client). The API exposes liveness and database readiness. The [MongoDB layer](src/db) implements catalogue storage, immutable booking snapshots, payment attempts, reviews, notifications and audit logs. [Better Auth](src/modules/auth) runs on Express for email/password and Google sign-in. The [booking HTTP routes](#booking-requests) expose requests and state transitions. Sandbox SSLCOMMERZ checkout, IPN verification and reconciliation use the persistent payment ledger.

## Local development

Use Node.js 22.18 or later and npm. From this repository, run

```sh
npm ci
npm run dev:local
```

For a self-contained development environment, `dev:local` starts a loopback MongoDB replica set, applies the domain schema, and stores its data in the ignored `.local/` directory. This command always uses the local database, even when a MongoDB URI is configured. The first run downloads a MongoDB binary if needed. Use `npm run dev` for a separately configured database.

`dev:local` reuses `.local/auth-secret` when present so Better Auth can read the local database's encrypted signing key even after you add a different `BETTER_AUTH_SECRET` to `.env`. If the file is absent, it uses `BETTER_AUTH_SECRET` or generates and saves a local secret when unset. Keep the secret with its database and keep `.local/` private.

Start the client on [localhost:3000](http://localhost:3000) and try [Register](http://localhost:3000/register) or [Login](http://localhost:3000/login). Use the exact configured hostname in the browser.

Open [the health endpoint](http://localhost:5000/api/v1/health) or run `curl http://localhost:5000/health`. Both paths return HTTP 200 with the following JSON and an `X-Request-Id` header.

```json
{ "data": { "status": "ok" } }
```

### Configuration

To override the local defaults, set the variables below in `.env` at the server repository root. Git ignores this local file. Process variables take precedence. The server validates settings before opening the port.

| Variable                    | Default                 | Accepted values                                                            |
| --------------------------- | ----------------------- | -------------------------------------------------------------------------- |
| `NODE_ENV`                  | `development`           | `development`, `test`, `production`                                        |
| `PORT`                      | `5000`                  | Integer from 1 to 65535                                                    |
| `CLIENT_ORIGIN`             | `http://localhost:3000` | Exact HTTP or HTTPS origin of the client, without a path or trailing slash |
| `API_PUBLIC_ORIGIN`         | unset                   | HTTPS API origin for IPN. Local sandbox browser returns can use localhost. |
| `SSLCOMMERZ_ENVIRONMENT`    | `sandbox`               | `sandbox` or `live` (live mode is production-only)                         |
| `SSLCOMMERZ_STORE_ID`       | unset                   | Server-side SSLCOMMERZ store ID                                            |
| `SSLCOMMERZ_STORE_PASSWORD` | unset                   | Server-side SSLCOMMERZ store password                                      |

Credentialed CORS allows the configured origin. If you change the API port, update `NEXT_PUBLIC_API_URL` in the client and restart it.

### Sandbox payments

Leave `SSLCOMMERZ_ENVIRONMENT=sandbox` while validating the integration. Put the sandbox store ID and password in this server's ignored `.env`; never add them to the client or browser variables. Set `API_PUBLIC_ORIGIN` to the API's public HTTPS origin (a secure development tunnel is needed for hosted callbacks; `localhost` is not reachable by SSLCOMMERZ). Configure the same IPN URL in the merchant account if required:

```
https://<public-api-host>/api/v1/payments/sslcommerz/ipn
```

Checkout accepts only an empty body and a customer idempotency key. The server reserves the authenticated owner's full immutable booking amount, initializes one hosted session, and allows only SSLCOMMERZ's sandbox host as the redirect destination. Success returns and IPN notifications are independently checked against the official validation API. Failure/cancellation redirects are not payment evidence; the server queries the merchant transaction and holds uncertain outcomes for scheduled reconciliation. The worker polls due open attempts once per minute and never closes a reservation based on a timeout.

For manual verification, submit a Customer request and accept it through the Manager workflow. The request moves to `Awaiting Payment`; only then can its owner initiate the full payment. A verified successful payment changes it to `Confirmed`, after which the Manager can begin preparation. Use only sandbox payment methods and test credentials from the SSLCOMMERZ account. Verify Customer, Manager and Admin booking/payment views update from the persisted result. Retry the IPN to verify idempotency; forged status, amount, or return-URL fields must not change settlement. The client repository's [sandbox walkthrough](https://github.com/engr-billalhossain/FeastWeave-Client#sandbox-payment-verification) lists the paired UI checks.

## Authentication

Next.js proxies `/api/auth/*` to this API. The public application and its session cookies share one origin. Mount the [Express handler](https://better-auth.com/docs/integrations/express) before the general body parser. Keep the following settings in the **server** environment.

| Variable                                   | Meaning                                                                                                                                                                                 |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLIENT_ORIGIN`                            | Exact public client origin, including port if needed. Used for credentialed CORS, POST origin checks and OAuth return URLs.                                                             |
| `BETTER_AUTH_URL`                          | Public origin for auth. Defaults to `CLIENT_ORIGIN`. Use the public Next.js origin with the supplied rewrite.                                                                           |
| `BETTER_AUTH_SECRET`                       | Stable, high-entropy secret of at least 32 characters. Generate locally with `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"` and store privately. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Set both to enable [Google OAuth](https://better-auth.com/docs/authentication/google). Without them, email/password remains available.                                                  |

In Google Cloud, use a Web application client. Authorize the public web origin and the **exact** redirect URI `http://localhost:3000/api/auth/callback/google` in development or `https://<public-host>/api/auth/callback/google` in production. Restart Express after configuration. Production requires HTTPS for both origins, MongoDB and a stable secret shared across instances. Keep Google credentials, the auth secret and the database URI out of the Next.js environment.

- For `npm run dev`, set MongoDB and `BETTER_AUTH_SECRET`. If either is missing in development the auth routes return 503. Liveness remains available.
- Use the Better Auth client from the configured origin for POST `sign-up/email`, `sign-in/email`, `sign-in/social` and `sign-out` under `/api/auth`. POST bodies accept only allowlisted JSON fields. The browser returns from Google through GET `callback/google`.
- GET `get-session` returns the display identity, expiration and current role, or null for anonymous requests. The server sets a seven-day HttpOnly SameSite=Lax cookie and refreshes it after a day of use. Secure cookies are mandatory in production. Logout revokes the database session.
- A post-creation hook inserts a Customer profile for either provider. Existing roles and suspensions survive sign-in. A missing or inactive profile blocks access. Check for failed provisioning before repairing a missing profile by the verified Better Auth ID.
- GET `token` issues a five-minute, session-bound API token for an active user. GET `jwks` publishes verification keys. Both use the [Better Auth JWT plugin](https://better-auth.com/docs/plugins/jwt).
- `npm run test:db` exercises the actual provider callback with test-only Google token and key responses. A live consent check requires your own credentials.

### Password recovery and photo uploads

Set these values in this server's ignored `.env` file. `npm run dev` watches this file for changes. For other commands, restart the API after editing it. Keep both keys out of the client environment. Each integration can be configured independently.

```dotenv
IMGBB_API_KEY=<ImgBB API key>
RESEND_API_KEY=<Resend sending key>
RESEND_FROM_EMAIL=accounts@yourdomain.com
```

**Resend.** Set both Resend variables together. Create a [sending key](https://resend.com/api-keys) and use a plain sender address on a [verified domain](https://resend.com/domains). With [the testing sender](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain) `onboarding@resend.dev`, only your Resend account email can receive real messages. Use that same address for a FeastWeave test account to open a reset link. [Resend test addresses](https://resend.com/docs/dashboard/emails/send-test-emails) simulate delivery without a real inbox. Match `CLIENT_ORIGIN` to the Next.js origin, including the port.

- `POST /api/auth/request-password-reset` takes only `email`. A missing configuration returns 503. Known and unknown addresses get the same response. Each instance allows three requests per normalized address every 15 minutes. The API logs delivery failures without email addresses or reset tokens.
- The link points to `/reset-password#token=…` on the configured client. `POST /api/auth/reset-password` accepts `token` and `newPassword` of 8–128 characters. Better Auth enforces single use and a 30-minute lifetime and revokes existing sessions. Resend sends a change notice.

**ImgBB.** Generate the key at [ImgBB](https://api.imgbb.com/). With an active account, send one multipart `file` and `purpose` to `POST /api/v1/media` with a bearer token. Customers and managers can upload an `avatar`. Managers can upload `package`, `item` and `business` photos. Admins can upload `category` photos. The API allows 24 requests per profile per minute per instance.

- Send a still JPEG, PNG or WebP up to 10 MiB and 40 million pixels. Sharp auto-rotates, strips metadata and re-encodes as WebP within 640 pixels per side for avatars or 2048 for other photos. Allow room for multipart headers in any upstream request size limit.
- A 201 response contains `data.id`, `data.url`, `data.width` and `data.height`. Supply the media ID when saving. The API checks ownership and purpose again. ImgBB URLs are public. Removing a reference leaves the remote file available to existing links.
- The existing media schema supports these uploads. The provider ID is scoped by purpose and owner. Run `npm run test:db` to check both features against temporary MongoDB and simulated provider responses.

### Protected API requests

Send `Authorization: Bearer <JWT>` on protected requests under `/api/v1`. The [verifier](src/modules/auth/access-token.ts) uses `jose` and reads the public JWKS directly from the plugin, so key rotation takes effect without a server restart. It pins EdDSA, the configured public auth origin and audience `feastweave-api`. It checks expiration, issued time, subject, session ID and authorization version.

The [access middleware](src/middleware/access.ts) checks the live Better Auth session and its owner, looks up the user and profile, and rejects accounts that are inactive or missing. The profile supplies the current role. Invalid or revoked credentials and stale authorization versions return 401. Disabled accounts and forbidden roles return 403. Ownership filters run in MongoDB so missing records and records outside the authorized scope both return 404.

| Route                                       | Access                                                                                                                                    |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/me`                            | Active account. Returns display identity, profile ID, role, active status, version, phone, address and assigned manager business summary. |
| `PATCH /api/v1/me`                          | Customer or Manager. Send `If-Match`, name, phone, address and optional avatar `imageId`. Use null to clear the photo.                    |
| `PATCH /api/v1/me/business`                 | Manager only. Send the business `If-Match`, name, description, phone, address and optional owned business `imageId`.                      |
| `GET /api/v1/notifications`                 | Authenticated account only. Lists recipient-scoped notifications with pagination and optional unread filtering.                           |
| `GET /api/v1/bookings`                      | Customer's bookings only; supports scoped search and status filters.                                                                      |
| `GET /api/v1/bookings/:id`                  | Customer's own booking, assigned Manager's booking or Admin read. Foreign records return 404.                                             |
| `POST /api/v1/bookings/:id/cancel`          | Owning Customer only, Pending or unpaid `Awaiting Payment` state and current `If-Match` version.                                          |
| `POST /api/v1/bookings/:id/checkout`        | Owning Customer only, Manager-accepted unpaid booking, empty body and `Idempotency-Key`; amount comes from the immutable snapshot.        |
| `GET /api/v1/payments`                      | Own Customer attempts, assigned Manager attempts or Admin read, with scoped filters and pagination.                                       |
| `GET /api/v1/payments/:id`                  | Payment detail within the same customer/manager scope; foreign records return 404.                                                        |
| `GET /api/v1/payments/summary`              | Manager/Admin only; verified gross, refunds, successful count and unpaid accepted balances.                                               |
| `POST /api/v1/payments/sslcommerz/ipn`      | Public provider notification; persist and independently validate before acknowledging.                                                    |
| `POST /api/v1/payments/sslcommerz/:outcome` | Public `success`, `failure` or `cancel` return; fixed 303 to the client, with no settlement based on posted fields.                       |
| [Package management](#catering-packages)    | Managers manage their own offers. Admins can inspect packages across businesses.                                                          |
| `PATCH /api/v1/notifications/:id/read`      | Recipient only, including for Admin. Send an empty body. Returns the original read time on subsequent requests.                           |

Run `npm run test:db` for the [integration tests](test/access.integration.ts). They use a temporary replica set and real Better Auth sessions, signing keys and HTTP endpoints. Profile changes use `If-Match`, and booking/payment filters and details keep the authenticated party's ownership scope in the database query.

### Catering packages

Run `npm run db:setup` on an existing database before starting this version. It fills missing availability flags and adds the manager listing index. Local development with `npm run dev:local` includes this step.

- Public `GET /api/v1/packages`, `GET /api/v1/packages?featured=true&pageSize=3` and `GET /api/v1/packages/:id` require a public, available, allowed and unarchived package with an active category, active manager and authorized business.
- Managers can list their own packages and create one at `/api/v1/management/packages`. Only an authorized business can write. Use `GET`, `PATCH` and `DELETE` on `/api/v1/management/packages/:id`. Admins have read access across businesses.
- See the [package request example](https://github.com/engr-billalhossain/FeastWeave-Client/blob/main/docs/engineering/api-contracts.md#package-management). Send positive integer BDT minor units per guest, a whole guest minimum, an active category ID, 1–12 distinct media IDs and 1–100 embedded menu rows. Package and dish images must already belong to the manager and resolve to safe HTTPS URLs. The API rejects raw URLs and file data. Upload images first with `POST /api/v1/media`.
- New offers default to `visibility: "Hidden"` and `available: true`. Publish with `visibility: "Public"` and pause with `available: false`. Managers cannot set moderation or featured status. Use the quoted `ETag` as `If-Match` for changes. A replacement menu keeps rows by `itemId` and assigns IDs to new rows.
- Send an empty DELETE body to archive. Use `?archived=true` on the management list to inspect previous offers. Booking snapshots and media remain intact. Run `npm run test:db` for the [package tests](test/packages.integration.ts).

### Catering categories

Run `npm run db:setup` before starting the updated API on an existing database. Setup fills in slugs and null image references for older icon-only records before creating the unique slug index. `npm run dev:local` runs setup automatically.

- Public `GET /api/v1/categories` ranks active categories by accepted bookings. `GET /api/v1/categories/:key` accepts a slug or ID. The public response includes the resolved HTTPS image URL and icon when available.
- Admins use `GET` and `POST` on `/api/v1/admin/categories`, plus `GET`, `PATCH` and `DELETE` on `/api/v1/admin/categories/:id`. Create with `{"name":"Garden dinner","description":"An outdoor buffet","icon":"trees"}`. An optional slug overrides automatic generation. Use a supported [icon](src/modules/categories/category.validation.ts) or an existing `imageId` owned by the admin. Set `active` to false to hide a category and its packages.
- For changes and deletion send the quoted version from the admin response in `If-Match`. Reassign or archive every unarchived package identified by `packageCount` before deletion. The [category tests](test/categories.integration.ts) cover access, version conflicts, duplicate keys, references and audit records.

## Dashboard analytics

Run `npm run db:setup` before deploying the booking lifecycle validator and date index changes. The [analytics routes](src/modules/analytics/analytics.routes.ts) require an active account and a bearer token. `GET /api/v1/analytics/overview` reports the customer's own activity, the manager's assigned business or the entire platform for an Admin. `GET /api/v1/analytics/payments` returns just the financial totals and scope metadata. Supply optional inclusive local dates, for example `?dateFrom=2026-01-01&dateTo=2026-02-28`. Omitting both selects all time.

[MongoDB pipelines](src/modules/analytics/analytics.service.ts) read one snapshot. Booking cohorts use request creation time, including the currently unpaid completed subset. Revenue uses settlement verification time. Each ever-settled booking contributes its full amount and one success, even after a refund. A verified full reversal contributes once to refunds on its own date. Net equals gross less refunds and can be negative. All reporting days and months use Asia/Dhaka. Aggregate money is serialized as integer strings in BDT minor units.

Run `npm run test:db` for the [seeded analytics comparisons](test/analytics.integration.ts), including both managers, both customers, an Admin, retry attempts, archived packages and a reversal at local midnight.

## MongoDB

Set both variables in this server's ignored `.env` file. Use a transaction-capable deployment such as a local replica set named `rs0` or an Atlas replica set. For example, with a local replica set already initialized, use

```dotenv
MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0
MONGODB_DB=feastweave_dev
```

`MONGODB_DB` explicitly selects the application database. Keep connection strings out of Next.js, logs and commits. Development and test can omit both settings for HTTP health checks. Production requires both.

```sh
npm run db:setup
npm run db:seed
npm run dev
```

`npm run db:seed` adds 12 catering categories with distinct icons. The 30 sample packages have distinct Unsplash food photos and are split evenly between Banquet and Lunch. The command only accepts a development or test database.

For the [120 catering menus](src/db/catering-menus.ts), run `npm run db:menus` after `npm run db:setup` on a development or test database. This independent command adds 10 packages per category with sample BDT prices per guest, minimum guest counts, four dishes, serving details and distinct [Pexels](https://www.pexels.com/) or [Unsplash](https://unsplash.com/) cover photos. The four sample caterers have no login credentials. Existing records are preserved, including any packages from `db:seed`. Repeating the command skips existing menus.

- **Setup** creates collections, updates strict validators with `collMod` and creates missing indexes. It leaves Better Auth collections alone. Resolve conflicting indexes or invalid existing data before rollout. The API verifies schema and index definitions at startup without modifying them. For compiled deployments, run `node dist/db/cli.js setup` with setup privileges before `npm start`.
- **Development seed** includes setup and uses insert-only upserts with fixed IDs in one transaction. It requires development or test mode and a database ending in `_dev`, `_development` or `_test`. The seven reference bookings use two managers, two customers, an admin, three packages and four sandbox attempts. Synthetic profile IDs and placeholder media exercise relationships without creating sign-in credentials or contacting a gateway.
- **Readiness** at [GET /api/v1/ready](http://localhost:5000/api/v1/ready) pings MongoDB. It returns HTTP 503 with code `NOT_READY` when the database is unconfigured or unreachable. The two health routes remain independent.
- **Verification** with `npm run test:db` starts an isolated single-member replica set on loopback. The first run downloads and caches a MongoDB binary unless `MONGOMS_SYSTEM_BINARY` points to a compatible local `mongod`. The tests never use your application URI.

### Storage rules

See the [relationships, indexes and recovery guide](https://github.com/engr-billalhossain/FeastWeave-Client/blob/main/docs/engineering/data-model.md). [Models](src/db/models.ts) use ObjectIds for domain references and a unique, opaque `profiles.userId` for a Better Auth user. The [Better Auth adapter](https://better-auth.com/docs/adapters/mongo) shares the connected database and client. It owns its collections, fields and indexes. Provision the required indexes or grant the adapter permission to create them. Confirm unique email and session token indexes before opening registration.

- [Validators](src/db/validators.ts) and [indexes](src/db/schema.ts) enforce record shape, embedded menu bounds, exact BDT amounts, payment states and uniqueness. Domain collection handles read BSON longs as bigint. Convert bounded amounts to safe integer minor units before JSON serialization.
- [Booking writes](src/db/bookings.ts) take a trusted profile separately from event input. Creation copies the current menu and prices. The only subsequent writes target state, history and payment fields. Use these operations for all changes. Database validation can check a resulting total but cannot compare an edited snapshot with its original.
- [Payment writes](src/db/payments.ts) reserve the full balance for the owner of a completed booking. Only the caller receiving `created: true` may start checkout after commit. A server-side verifier supplies normalized evidence to `applyPaymentResult`. Unknown evidence keeps the attempt open. A failed attempt permits another key. Settlement survives refunds. Keep gateway calls outside transaction callbacks.
- [Activity writes](src/db/activity.ts) record notices and audit entries with the change. Give the runtime account insert-only data access to `auditLogs` plus metadata inspection. Use a separate setup account for schema changes.

## Commands

| Command                                   | Purpose                                                     |
| ----------------------------------------- | ----------------------------------------------------------- |
| `npm run dev`                             | Run the API with file watching                              |
| `npm run build`                           | Compile the server to `dist/`                               |
| `npm start`                               | Run the compiled server after a build                       |
| `npm test`                                | Run HTTP and configuration tests on temporary local ports   |
| `npm run test:db`                         | Run isolated MongoDB integration and concurrency tests      |
| `npm run db:setup`                        | Install or refresh the domain validators and indexes        |
| `npm run db:seed`                         | Initialize development data without replacing existing rows |
| `npm run db:menus`                        | Add 120 sample menus across 12 catering categories          |
| `npm run typecheck`                       | Check the application and tests                             |
| `npm run lint`                            | Run ESLint                                                  |
| `npm run format` / `npm run format:check` | Apply or check Prettier formatting                          |

## Adding a module

Place each feature router under `src/modules/<feature>/` and mount it in `src/app.ts` before the fallback handlers. Keep HTTP adaptation separate from business rules as modules grow. `src/server.ts` loads the environment and starts the listener.

The JSON parser limits bodies to 100 KiB. Middleware in `src/middleware/` logs structured events with Pino. The request ID links the response to its log entry. Only include public messages in `ApiError`. Unknown failures receive a generic 500 response.

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Route not found.",
    "requestId": "example-id"
  }
}
```

## Release installation and first administrator

Copy [.env.example](.env.example) to an ignored local configuration or configure the host environment. Production requires HTTPS origins, a stable Better Auth secret, a MongoDB replica set or sharded database and a Gemini key. Configure the Google, Resend, ImgBB and sandbox checkout credentials for the corresponding features. The client build and the API must agree on the exact browser origin.

1. Run `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db` and `npm run build`. The integration suite creates disposable replica sets. The local Playwright server also uses a temporary database. Only the test launcher provides its randomly generated login fixture secret.
2. Back up the intended database. Review the target and permissions, then run `npm run db:setup` with the migration account before starting the updated build. This version adds private saved packages, notification and account indexes, and compatible profile and review fields. Investigate conflicting indexes or invalid existing data before retrying. Do not reset a shared database. Keep the application identity separate from the migration account.
3. Start the compiled service with `npm start`. Check `/api/v1/health` and `/api/v1/ready`. Keep the interactive setup commands out of web startup and automated deployment. Seed only a disposable development or test target.
4. To enroll the first operator on a fresh installation, register a dedicated Customer and verify the address using Resend or a verified Google identity. Confirm the identity with the operator. Set `BOOTSTRAP_ADMIN_USER_ID` for the single CLI invocation to that Better Auth user ID, a lowercase 24-character hexadecimal value. Use the identity ID, distinct from the domain profile ID. Run `npm run db:admin`, clear the variable and sign in again. The command refuses unverified, inactive or busy accounts and installations with an existing real administrator. Later changes go through the audited Admin dashboard.
5. Before rollout, rehearse hosted login, file upload, verification and password reset, recommendations, callbacks, delayed IPN and reconciliation against sandbox credentials. Keep an earlier compatible build and a tested restore plan. During rollback pause new checkouts, preserve the ledger and reconcile any outstanding attempts before enabling checkout again.

### Deploy the API to Vercel

Use this repository's root as the Vercel project root. [vercel.json](vercel.json) selects the [Express preset](https://vercel.com/docs/frameworks/backend/express), runs `npm run build` and points the builder at `dist`. The default handler in [src/app.ts](src/app.ts) becomes `dist/app.js`. Vercel sends the original path to Express, including `/api/auth/*`. Leave dashboard build and output overrides disabled.

Set `NODE_ENV=production`, `MONGODB_URI`, `MONGODB_DB`, `BETTER_AUTH_SECRET` (at least 32 characters), `GEMINI_API_KEY` and `CLIENT_ORIGIN` in the project's Production environment. With the Next.js auth proxy, use the public HTTPS client origin for both `CLIENT_ORIGIN` and `BETTER_AUTH_URL`, without a trailing slash. Set `API_PUBLIC_ORIGIN` to the HTTPS backend origin if checkout is enabled. Keep credentials in the host environment.

Deploy the updated commit from the production branch. Check `/` for liveness and `/api/v1/ready` for MongoDB readiness. Each warm instance shares a connection pool and checks the existing schema on initialization. A failed check returns 503 and allows a later request to retry. An anonymous `GET /api/auth/get-session` should return 200 with JSON `null`.

The standalone `npm start` process owns the listener and periodic payment reconciliation. If checkout is enabled, keep a persistent process running that reconciliation loop. Vercel's HTTP handler does not run a background timer.

### Authorization and moderation changes

- A role or access change invalidates previous sessions in the same transaction. Resolve open commitments before changing roles. Promoting a customer to Manager creates an unauthorized business. Approve it separately after checking the business.
- The protected profile endpoint updates display fields and contact data atomically. [Identity writes](src/modules/auth/identity.ts) and [directory joins](src/modules/admin/admin.service.ts) depend on the installed Better Auth MongoDB representation. Re-run the auth and administration integration tests on adapter changes. Better Auth manages credentials, OAuth and email changes.
- Customers list and update their own `/api/v1/me/wishlist`. Managers see published feedback on their own paid, completed events. The Admin-only review decision at `PATCH /api/v1/reviews/:id` requires publication consent, a reason and `If-Match`. Catalogue correction preserves embedded item IDs, prices and booked snapshots.
- Verification uses `POST /api/auth/send-verification-email`, `POST /api/auth/change-email` and `POST /api/auth/confirm-email`. Links use a URL fragment with an explicit browser confirmation. Change requests require approvals at both the current and new address. Configure the Resend pair to enable these routes. Keep email links, cookies and request bodies out of logs.
- For operational monitoring, watch readiness failures, request IDs for 5xx responses, database connection saturation, rejected provider requests and the age of unresolved payment attempts. Per-instance request throttling needs a shared limit at the edge when scaling out.
