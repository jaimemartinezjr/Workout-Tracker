# Strength & Performance Tracker

A personal training log for strength workouts and runs. The app uses Clerk for sign-up, sign-in, and sign-out, and keeps each signed-in user's records private.

## What the app does

- Create, view, edit, and delete strength and running workouts.
- Reorder strength exercises while logging or editing a session using mouse/touch dragging or up/down controls, without changing the source template.
- Set lift goals for weight and reps, and running goals for distance and pace.
- Create reusable strength and running templates, including templates saved from a workout, and star templates for quick access.
- Search, filter, and sort workout history.
- View training charts and summary stats, including workouts this week, heaviest set, and longest run.

See [schema.md](schema.md) for the database tables, columns, relationships, and differences from the planned schema.

## Live URL

Production URL supplied by the project owner: https://workout-tracker-jaimemartinez80.replit.app/. Deployment status should be verified in Replit before release.

## Tools used

- **React and TypeScript** for the interface.
- **Node.js and Express** for the server and API.
- **Clerk** for authentication.
- **Replit-managed PostgreSQL** for persistent data.
- **Recharts** for progress charts.
- **Vite** for development and production builds.
- **Node's test runner and Playwright** for automated tests.
- **Replit** for the development workspace and deployment.

## Database setup

Replit provides a managed PostgreSQL database for development and supplies its private `DATABASE_URL` to the server. On startup in development, the server creates the `users` table if it is missing and applies the idempotent migrations in `server/migrations/` for workouts, goals, templates, stars, fractional-second goal pace, and optional run calories.

Production startup checks that the expected tables and fractional-precision goal pace column exist; it never applies migrations. For production schema changes, merge the code so the development schema is current, then use Replit's Publish flow to review and apply its development-to-production schema diff before the updated app is released. Do not connect a development process to production or copy a development database URL into production.

For local development outside Replit, provide your own PostgreSQL connection string as `DATABASE_URL`.

## Run locally

1. Install Node.js and npm.
2. Install dependencies with `npm install`.
3. Create a Clerk application, copy `.env.example` to `.env`, and provide the Clerk keys and a PostgreSQL `DATABASE_URL`. Do not commit `.env`.
4. Start the app with `npm run dev`.

Vite serves the interface on port 5000 and forwards `/api` requests to the Express server on port 3000. In Replit, the managed development database supplies `DATABASE_URL` to the server automatically. On startup, the development server creates the `users` table and applies the SQL files in `server/migrations/`.

Every authenticated data endpoint derives ownership from the server-verified Clerk session; the browser never supplies an owner ID. Keep `DATABASE_URL` server-side and private.

## Data-isolation test

Run `npm run test:data-isolation`. It starts the real Express workout router against a temporary in-memory SQL test double, not the configured development or production database, and sends requests as two separate authenticated test users. The test confirms the second user gets an empty list and a `404` for the first user's known workout ID. For example, removing `AND user_id = $1` from the list query or `AND user_id = $2` from the detail query would make the corresponding assertion fail. The injected test identity header exists only in this test harness; production continues to use Clerk's verified session.

## Environment

- `VITE_CLERK_PUBLISHABLE_KEY`: public key used by the React Clerk provider.
- `CLERK_PUBLISHABLE_KEY`: Clerk publishable key used by the Express middleware.
- `CLERK_SECRET_KEY`: private Clerk server key.
- `DATABASE_URL`: PostgreSQL connection string.
- `PORT`: optional server port (defaults to 3000).

## Training tools (draft upgrade)

Workout drafts can be recovered in the same browser session, scoped to the signed-in account. Calendar plans are stored on the current browser only, not synchronized to the database. The exercise library suggests common and historical names; aliases are used for previous-session references and advanced analytics without rewriting historical data. CSV export includes canonical kg/km and protects spreadsheet cells against formula injection. Expand a strength entry into individual sets to adjust weight and reps independently. Existing grouped logging remains available.

GitHub Actions runs the build and all test files; its runner replaces Replit-internal registry URLs with public npm registry URLs in its temporary checkout while keeping locked versions and integrity hashes. The production lockfile is unchanged. No production migration or deployment is performed by the workflow.

### Optional AI planner

The free suggestion engine runs locally without an API key. To enable the optional OpenAI Responses API integration, configure server-only Replit secrets `OPENAI_API_KEY`, `AI_PLANNER_MODEL` (a model available to your API project with structured output support), and `AI_PLANNER_ALLOWED_USER_IDS` (comma-separated Clerk account IDs). Never commit keys or expose them with a VITE_ prefix. Configure API project spending limits as well. The authenticated endpoint is deny-by-default and limited to 10 requests per day per allowed user and one request per 30 seconds per running server instance; that in-memory limit resets on restart and is not a global billing cap. Users must explicitly approve sending a minimal seven-day baseline (exercise names, suggested loads and distances, selected goal/readiness) to OpenAI; the app does not send notes, email, account IDs, or raw history, and requests `store: false`. The generated plan is an editable preview and is not saved without approval. No OpenAI key is needed for automated tests, which use an injected fake provider. Actual API generation and deployment must be validated separately before release.

### AI coaching and memberships (optional)
Migration 009 creates two additive tables for membership and usage metadata. Production startup verifies the schema but does not migrate production. Review the Replit publish diff; never overwrite production data. AI is disabled unless `AI_COACH_ENABLED=true`, a model and server-only API key are configured and at least one verified Clerk user ID is in `AI_COACH_OWNER_IDS`. The legacy AI planner endpoint is retired; the free rule-based planner is unchanged. Configure owner IDs from the verified Clerk dashboard, not email addresses. Owners can grant/revoke complimentary, manually assigned premium and time-limited beta membership without payment. Billing is not implemented.
Free accounts get ten lifetime attempts when AI_COACH_FREE_TRIALS_ENABLED=true; public trials are off by default for private beta. Otherwise only owner and explicitly granted accounts may use AI. premium/complimentary/beta default to 500 per UTC month; owners default to 1500, adjustable up to 5000. Accounts are limited to 50 attempts per UTC day (owners 150), one new request per two seconds, and one active request per account across server instances (a 120-second stale reservation expires for concurrency only). Global defaults are 500 attempts/month, 150/day and 20 million reserved tokens/month; each attempt reserves 40,000 conservative token units, including screening and output review. Set lower global limits for beta. Zero disables the relevant budget. Reservations count even for off-topic requests and provider errors; they survive restarts and are serialized across instances with a PostgreSQL transaction lock. Reserved units are conservative estimates, not exact provider token charges or guaranteed monetary caps. Provider-reported usage is recorded when available, using required configured input/output prices for estimates; failed/aborted responses may have unknown charges. Per-account estimated monthly budgets default to $2.50 ($5 owner) and the global estimated monthly budget defaults to $5; owner can customize member budgets in the dashboard. Completed requests use reported tokens; unresolved and failed requests keep the full conservative reservation at the higher configured token rate. Prices must match the selected model and are applied to monthly totals; changing rates/models mid-month can distort estimates. These are application-side estimates, not hard provider billing caps. General questions skip training history and have a shorter answer budget, with the same screening and review. A single model is used for now. Use independent provider spending controls and alerts.
Chat questions and up to four short prior turns are sent to OpenAI with explicit user consent; recent owned workout data and goals are supplied for generation only. The app sends no email, account IDs or workout notes automatically, but user text and exercise names may contain personal data. No conversation content is persisted by this feature; refresh clears the chat. Provider data handling is governed by applicable API terms/settings; store:false is not a zero-retention guarantee. The coach has no tools, web access or autonomous writes. Fitness-only input screening and output review are probabilistic, not guaranteed. Plans require review. Only server-side owner IDs can access membership and usage administration; administrators see account email and usage metadata, not private conversations or training data. This release is for private testing, not yet a public paid launch. Before public launch add privacy notices, deletion workflows, payment verification, monitoring and operational abuse controls.

Screening classifies fitness intent separately from safety review, with explicit positive and negative examples. Malformed or incomplete provider responses are counted as technical failures, not off-topic decisions. GPT-5.4 mini/nano use explicit no-reasoning mode and screening/review have bounded 600-token outputs. The chat displays each submitted question immediately and retains visible notices even if allowance refresh fails. Only successful exchanges are sent as conversational history. All attempted requests still count toward limits and spending safeguards; the dashboard separately reports answered, rejected and technical failure totals. No prompts, responses, or secrets are logged; provider HTTP status and coarse failure types may be logged.

Personalized history is retrieved by exercise as well as recency. The server matches known exercise names and common aliases from the question or recent user turns, queries up to three sessions per matched name over owned historical dates, and prioritizes those sets over generic recent data in a bounded context. A representative latest set per exercise also helps general progress questions. Explicit history questions cannot be routed as general questions merely by the classifier. The assistant is instructed to identify the sample limitation and distinguish exercise variants. The name catalog is bounded to 300 recent distinct logged names; targeted results, overview and recent samples have row/byte limits. This is not a full-history statistical engine. No schema change or extra provider call is needed.

The output reviewer receives bounded workout evidence, prior turns and the UTC reference date so it can evaluate grounded, conservative fitness advice. It returns an allow/block decision plus a fixed diagnostic reason code (no raw prompts, generated answers, or medical details are logged). If it blocks a personalized history question with one matched exercise, a deterministic notice may display the retrieved dated sets only; the rejected model answer and its recommendations are never returned. The request remains blocked and counted. No new database schema or provider call is required. Real-model behavior still requires manual beta testing.

Private beta quality pass: provider-bound workout evidence is converted to account-preferred units without altering canonical stored metric data. AI week selection and optional frequency controls are validated and browser-local, with an explicit rest-day constraint. Coaching instructions account for stale logs, readiness and conservative loading. Owner read-only requests have visible loading and a 15-second timeout (including token retrieval); no automatic paid-call retries. The original live dashboard failure remains unconfirmed. No migration or new model stage.
