# PCPC Build Your PC

To continue development, read [the project handoff](docs/HANDOFF.md) for the current chapter, next prompt and verification record.

## Main Features

- Budget-aware automatic builds from the catalogue, with optional AI-assisted preference intake.
- Step-by-step manual component selection.
- Compatibility filtering for CPU sockets, RAM generations, motherboard form factors, PSU wattage, GPU size and storage connections.
- Build validation before a configuration is accepted.
- Component replacement with compatible alternatives.
- Session-based build storage without registration or login.
- Component CRUD and search endpoints.
- MongoDB query caching for repeated component searches.
- Scheduled cleanup of old cached queries and expired data.

## Architecture

```mermaid
flowchart LR
    Browser[React + TypeScript frontend]
    API[Express + TypeScript REST API]
    Rules[Compatibility validation]
    AI[Optional ChatGPT intake]
    DB[(MongoDB)]

    Browser -->|HTTP / JSON| API
    API --> Rules
    API -->|Interpret preferences| AI
    API -->|Mongoose| DB
```

The frontend communicates with the backend through JSON-based REST endpoints. The backend coordinates catalogue selection, validation and persistence. ChatGPT can propose editable requirements. MongoDB stores components, offers, session builds and cached search results.

## Technology Stack

### Backend

- Node.js and TypeScript
- Express
- MongoDB and Mongoose
- Joi request validation
- Optional Sign in with ChatGPT and Responses API
- Axios
- CORS
- `node-cron`
- UUID session and build identifiers

### Frontend

- React 19
- TypeScript
- Vite
- React Router
- Axios
- CSS Modules

## Repository Structure

```text
PCPCBUILDYOURPC/
├── PCPC_BuildYourPC_Backend-main/
│   ├── src/
│   │   ├── config/          MongoDB configuration
│   │   ├── controllers/     HTTP translation and service delegation
│   │   ├── middleware/      Request validation
│   │   ├── models/          Mongoose models
│   │   ├── routes/          Express API routes
│   │   ├── schemas/         Joi validation schemas
│   │   ├── services/        Application workflows and cleanup
│   │   ├── repositories/    Persistence and plain-record mapping
│   │   ├── domain/          Pure compatibility rules
│   │   ├── integrations/    Optional ChatGPT and catalogue integrations
│   │   ├── jobs/            Explicit hourly scheduling
│   │   ├── errors/          Application errors and HTTP mapping
│   │   ├── app.ts           Side-effect-free Express construction
│   │   └── server.ts        HTTP readiness, rollback and shutdown
│   ├── .env.example
│   ├── package.json
│   └── tsconfig.json
│
└── PCPC_BuildYourPc_Frontend-main/
    ├── src/
    │   ├── components/      Reusable UI components
    │   ├── navigation/      Client-side routes
    │   └── screens/         Home, manual, automatic and saved-build views
    ├── package.json
    └── vite.config.ts
```

## Prerequisites

Install the following before running the project:

- Node.js 26 LTS (26.13.0 or newer within Node 26; see [`.nvmrc`](.nvmrc)) and npm 11
- MongoDB Atlas or a local MongoDB server

The supported runtime is also declared in each package's `engines` field.

Manual selection uses the component catalogue. Automatic selection also needs covered compatibility specs and fresh, in-stock RON retailer offers for a complete build. See [the catalogue setup and import workflow](docs/chapters/05-import-and-review.md).

## Environment Configuration

The backend reads its configuration from a `.env` file. Enter the backend directory and create it from the example:

```bash
cd PCPC_BuildYourPC_Backend-main
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Edit `.env`:

```dotenv
PORT=3000
MONGO_URI=mongodb://127.0.0.1:27017/pcpc-build-your-pc
FRONTEND_ORIGIN=http://localhost:5173
AI_INTAKE_ENABLED=false
# CHATGPT_MODEL=your_model_slug
```

For MongoDB Atlas, replace `MONGO_URI` with the connection string supplied by Atlas. `FRONTEND_ORIGIN` accepts a comma-separated list of allowed frontend origins; it defaults to `http://localhost:5173`, and a wildcard `*` is rejected because requests carry credentials.

Both origin settings accept HTTP(S) origins only. A trailing slash is normalized; paths, query strings, fragments, embedded credentials and wildcard hosts are rejected. Duplicate normalized `FRONTEND_ORIGIN` entries are rejected. Validation errors identify the setting without echoing its value.

The frontend reads its backend address from `VITE_API_BASE_URL` in `PCPC_BuildYourPc_Frontend-main/.env` (create it from the `.env.example` there). It must be the backend origin without the `/api` prefix; it defaults to `http://localhost:3000`. Vite embeds `VITE_*` variables into the browser bundle, so no secrets belong in that file.

`MONGO_URI` is required. Manual builds, automatic selection and saved builds
are available with `AI_INTAKE_ENABLED=false`.

### Optional ChatGPT intake

1. Set `AI_INTAKE_ENABLED=true` and `CHATGPT_MODEL` to an eligible model slug
   available to your ChatGPT account.
2. Run the backend and frontend on the same machine. Open the configured
   loopback frontend origin, such as `http://localhost:5173`.
3. Open **Automatic Build**, choose **Connect ChatGPT** and grant permission
   to use your ChatGPT plan. The browser returns through
   `http://127.0.0.1:<backend-port>/auth/callback`.
4. Enter a free-text request, answer any clarifying questions and review
   the proposed requirements. Apply the proposal and select **Find Builds**.

The ChatGPT connection is for local use and uses the consenting user's plan.
The default credential file is `PCPC_BuildYourPC_Backend-main/.runtime/chatgpt-credentials.json`.
Keep any custom `CHATGPT_CREDENTIALS_PATH` outside versioned directories.
The browser journey uses a simulated provider. See [Chapter 9 for the test
commands and live authorization status](docs/chapters/09-ai-build-intake.md#prompt-4-evidence).

Keep `.env`, database credentials and OAuth tokens out of Git. The backend ignores `.env` and `.runtime/`.

## Run the Backend

Open a terminal in the backend directory:

```bash
cd PCPC_BuildYourPC_Backend-main
npm install
npm run dev
```

The backend starts on:

```text
http://localhost:3000
```

Check that it is running:

```bash
curl http://localhost:3000/
```

Expected response:

```text
PCPC-Build-Your-PC Backend is Running
```

### Production Build

```bash
npm run build
npm start
```

`npm run build` compiles TypeScript into `dist/`, and `npm start` runs `dist/server.js` (the executable entry point that owns database connection, job registration and shutdown).

### Backend Tests

```bash
npm test
```

The backend suite uses simulated OpenAI responses. Persistence tests use disposable MongoDB data and skip with an explanation when MongoDB is unreachable. The [Chapter 9 browser journey](docs/chapters/09-ai-build-intake.md#prompt-4-evidence) uses a controlled in-memory catalogue.

## Run the Frontend

Keep the backend running and open a second terminal:

```bash
cd PCPC_BuildYourPc_Frontend-main
npm install
npm run dev
```

Vite starts the frontend on:

```text
http://localhost:5173
```

The current frontend configuration sends API requests to `http://localhost:3000`, so the backend must use port `3000` during local development.

### Frontend Production Build

```bash
npm run build
npm run preview
```

## Recommended Demo Flow

1. Start MongoDB or make sure the MongoDB Atlas cluster is available.
2. Start the backend on port `3000`.
3. Start the frontend on port `5173`.
4. Open **Automatic Build**.
5. Enter a budget and structured preferences. If ChatGPT intake is enabled,
   you can start with a free-text request and apply the reviewed proposal.
6. Select **Find Builds**, preview a compatible swap and save a candidate.
7. Open **Session Builds** to view the saved snapshot and current prices.
8. Use **Manual Build** to create a fresh session or select parts in an existing one.

## API Overview

Base URL:

```text
http://localhost:3000
```

### Components

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/components` | Return all components. |
| `GET` | `/api/components/search` | Find components compatible with the current session build. |
| `GET` | `/api/components/search-without-compatibility` | Search components using filters without a session compatibility check. |
| `GET` | `/api/components/compatible-motherboards` | Return motherboards compatible with the selected CPU and RAM. |
| `POST` | `/api/components` | Create a component after request validation. |
| `PUT` | `/api/components/:id` | Update an existing component. |
| `DELETE` | `/api/components/:id` | Delete a component. |

Example component search:

```http
GET /api/components/search-without-compatibility?type=CPU&minPrice=100&maxPrice=400
```

### Automatic Builds

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/automatic-builds/select` | Rank complete builds under a budget in integer RON bani. |
| `POST` | `/api/automatic-builds/preview-swaps` | Preview compatible replacements for one category in a signed quote. |
| `POST` | `/api/automatic-builds/explain` | Explain a signed quote using catalogue and price facts. |
| `POST` | `/api/automatic-builds/save` | Revalidate a signed quote and save a price snapshot. |
| `POST` | `/api/ai-intake` | Optionally propose requirements or ask clarifying questions from free text. |

Example request to `POST /api/automatic-builds/select` with a budget of 4,000 RON:

```json
{
  "budgetBani": 400000,
  "requirements": {
    "profile": "gaming",
    "priorities": ["price"]
  }
}
```

Selection returns ranked candidates with signed quotes, or a specific
no-solution or search-limit result. Save creates or updates the browser's
session and can ask the user to confirm a new quote after a price change.

### Session Builds

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/session-builds/:sessionId/builds` | Return all builds from a session. |
| `GET` | `/api/session-builds/:sessionId/builds/:buildId` | Return one saved build. |
| `POST` | `/api/session-builds/:sessionId/builds` | Create or update a build. |
| `DELETE` | `/api/session-builds/:sessionId/builds/:buildId` | Delete a build. |
| `POST` | `/api/session-builds/:sessionId/builds/validate` | Validate a complete build. |
| `POST` | `/api/session-builds/:sessionId/builds/step/validate` | Validate a component during manual selection. |
| `POST` | `/api/session-builds/replace-component` | Replace one component and recalculate the total price. |

## Compatibility Rules

The compatibility engine checks the following facts from the catalogue:

- CPU and motherboard socket compatibility.
- RAM and motherboard memory-generation compatibility.
- PSU capacity compared with CPU and GPU power requirements.
- GPU length compared with case clearance.
- Motherboard and case form factor.
- SATA and NVMe storage availability.

The backend validates the proposed budget, profile and priorities before returning them for user review. The selector checks compatibility and budget using catalogue data and current offers.

## Session and Cache Behavior

- No account is required.
- The browser stores a generated `sessionId` in `localStorage`.
- Manual and automatic builds are associated with that session in MongoDB.
- Builds include creation and expiration timestamps.
- Repeated component searches can be served from a MongoDB cache.
- A scheduled backend task periodically removes old cached queries and expired data.

## Security Notes

- Secrets are loaded from environment variables.
- `.env` is excluded from Git.
- CORS allows explicit origins configured via the backend's `FRONTEND_ORIGIN` (default `http://localhost:5173`); a wildcard is rejected because requests carry credentials.
- The project is designed for local development and demonstration. Production deployment should add stricter validation, authentication, rate limiting and centralized error handling.

## Available Commands

### Root

| Command | Description |
| --- | --- |
| `npm run verify` | Runs backend tests and build, then frontend tests, build and lint. The same checks run in [GitHub Actions](.github/workflows/verify.yml) without any credentials. |

### Backend

| Command | Description |
| --- | --- |
| `npm run dev` | Run the TypeScript backend with Nodemon. |
| `npm run build` | Compile the backend to `dist/`. |
| `npm start` | Run the compiled backend. |
| `npm run migrate:data-model` | Data-model migration: dry-run by default; add `-- --write` to apply after reviewing the dry-run result and backing up (`mongodump`). |
| `npm run import:csv` | Catalogue import from CSV: preview by default; `-- <file> --stage` stages, `--publish` publishes exact matches. See `examples/`. |
| `npm run import:evomag` | Import evoMAG offers from an explicit URL manifest (`-- <manifest.json> [--stage\|--publish]`). |
| `npm run import:icecat` | Import free Open Icecat specifications (`-- <manifest.json> [--stage\|--publish]`). |
| `npm run import:review` | Review staged candidates: `list`, `show <id>`, `approve <id>`, `reject <id> <reason>`, `publish [id]`. |
| `npm run refresh:offers` | One-off offer refresh (`-- --components id1,id2` to scope); scheduled refreshing requires `IMPORT_JOBS_ENABLED=true`. |
| `npm test` | Run the backend test suite (no OpenAI calls; MongoDB-backed persistence checks skip with an explanation when no database is reachable). |
| `npm run format` | Format backend files with Prettier. |

### Frontend

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server. |
| `npm run build` | Type-check and build the frontend. |
| `npm run preview` | Preview the production build. |
| `npm test` | Test the frontend API origin parser with Node's built-in runner; no browser, server or new test dependency is needed. |
| `npm run lint` | Run ESLint. |

## Project Purpose

This project was developed as a bachelor thesis and demonstrates full-stack TypeScript development, REST API design, third-party API integration, structured AI output handling, MongoDB persistence, input validation, session-oriented workflows and domain-specific compatibility rules.
