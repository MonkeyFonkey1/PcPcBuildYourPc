# Chapter 2 — Technical foundation

Status: complete; review corrections verified 2026-11-27. Documentation-only Chapter 1 preceded this; no later chapter was started.

## Scope completed

A maintained, configurable and reproducible technical baseline for the existing React/TypeScript/Vite frontend and Express/TypeScript/Mongoose backend, preserving existing behaviour and the layered folder structure.

## Runtime decision

- Standard runtime: **Node.js 26 LTS ("Lithium", Active LTS since 2026-10-28, EOL 2029-04-30)**, npm 11. Verified locally as Node v26.13.0 / npm 11.20.0; CI installs exactly 26.13.0.
- Declared in root `.nvmrc` (26.13.0) and `"engines"` in all three package manifests (`>=26.13.0 <27`, npm `>=11`). No competing version files.
- Rationale: matches the development machine, is the newest LTS line, and outlives Node 24's maintenance window.

## Dependency decisions

Backend (`PCPC_BuildYourPC_Backend-main`):

| Change | Reason |
| --- | --- |
| Removed `puppeteer`, `cheerio`, `git-filter-repo`, `axios` | Verified unused: zero references in source, tests or config. Install shrank from ~520 to 188 packages; all production `axios` advisories disappeared with it. |
| Removed `@types/express-session` and its `tsconfig.json` types entry | `express-session` is neither a dependency nor imported anywhere. |
| `express` ^4.21.1 → ^4.22.3, `@types/express` ^5.0.0 → ^4.17.25 | Resolves the runtime/types mismatch. Express 4 retained per documentation preference; Express 5 migration remains a later, deliberate decision. |
| `mongoose` ^8.8.1 → ^8.24.11 | Minor-line update. Mongoose 9 is a major upgrade, deferred. |
| `openai` ^4.86.1 → ^4.104.0 | Latest v4 line. SDK v7 is a major upgrade tied to the Chapter 9 provider review (see open questions); not attempted here because its behaviour cannot be verified without paid API calls. |
| `node-cron` ^3.0.3 → ^4.6.0 | Deliberate major upgrade: v3 nested an outdated `uuid` with a known advisory. Only one call site (hourly cleanup) and the behaviour is unchanged. |
| `typescript` ^5.6.3 → ^5.9.3; `@types/node` → ^26 line | Matched to the selected runtime. TypeScript 7 (the native rewrite) deliberately not adopted. |
| `ts-node` retained | Deprecated upstream but functional with TypeScript 5.9; all 17 tests and the build pass. Replacement (e.g. `tsx`) is proposed for Chapter 3's structural work. |
| `cors`, `dotenv` 16, `joi` 17, `uuid` 11, `nodemon`, `prettier` | Bumped within current majors; major bumps deferred (dotenv 18, joi 18, uuid 14). |
| `tsconfig.json` target ES6 → ES2022 | Required by existing `.at()` usage once newer type packages stopped supplying it; fully supported by Node 26. |

Frontend (`PCPC_BuildYourPc_Frontend-main`):

| Change | Reason |
| --- | --- |
| All dependencies bumped within current majors (Vite 6.4.6, React 19.3.1, React Router 7.18.7, TS ~5.9.3, axios 1.21.1, toolchain plugins) | Clears every advisory (`npm audit` was 22 findings, now 0) while staying on the installed majors. |
| ESLint 9.22 → 10.15, `@eslint/js` → 10, `eslint-plugin-react-hooks` 5.2 → 7.1, `globals` 15 → 17 | ESLint 9 no longer receives maintenance. All remaining plugins declare ESLint 10 peers. `react-hooks` 7's new `set-state-in-effect` rule surfaces a pre-existing synchronous-setState pattern in the manual-build screen; downgraded to `warn` with the repair assigned to the manual-build chapter instead of disabling it. |
| Removed `eslint-plugin-react`, `eslint-plugin-import` | Neither was referenced in the ESLint configuration; their removal does not remove active rules. |
| Vite 8 major deferred | Work without need; migration is a deliberate later decision. |

A source-level type migration accompanied the upgrades: `.lean()` result casts in `componentsController.ts` and `sessionBuildsController.ts` now go through `unknown` (Mongoose 8.24 lean types no longer overlap directly with the domain `IComponent`), and two `Array.find` callbacks received explicit parameter types. No runtime behaviour changed.

## Configuration centralization

Backend — new `src/config/env.ts`:

- `parseConfig(env)` (pure, unit-tested): `PORT` (default 3000, integer 1–65535), `FRONTEND_ORIGIN` (default `http://localhost:5173`, comma-separated list, wildcard rejected because requests carry credentials), `MONGO_URI` (optional at parse level), `OPENAI_API_KEY`/`OPENAI_MODEL` optional.
- `getRequiredMongoUri()`: fails startup with the established clear message when `MONGO_URI` is missing; `connectDB` calls it.
- `app.ts` and `db.ts` read no `process.env` directly anymore; `chatgptService.ts` reads key/model from config. Missing AI configuration still starts the server and still returns `503` on the automatic-build endpoint.
- CORS applies explicit origins only, now registered before all routes including the `/` health endpoint (previously the health route was registered before CORS and skipped its headers — reviewed and corrected as part of centralization).
- `FRONTEND_ORIGIN` entries are validated as origins: `normalizeOrigin()` accepts only `scheme://host[:port]`, normalizes casing/default ports/trailing slash through `new URL().origin`, and rejects paths, query strings, hashes, credentials, non-HTTP schemes, wildcard hosts and duplicates after normalization. Supplied syntax is checked before accepting URL-parser repairs such as missing slashes or `/a/..`. Errors do not echo rejected values, which may contain credentials. Without normalization, a configured value such as `https://pcpc.example.com/` would never authorize the browser's `https://pcpc.example.com` origin. Regression tests cover parsing plus authorization through the actual CORS middleware, without opening a port.
- `.env.example` documents all settings; the real `.env` was not modified.

Frontend — new `src/api/client.ts`:

- One Axios instance; base URL from `VITE_API_BASE_URL` (default `http://localhost:3000`, optional trailing slash normalized), `withCredentials: true`.
- Convention: the configured base is the backend origin **without** `/api`; request paths include `/api`. Documented in `client.ts`, `vite-env.d.ts` and `.env.example`.
- The configured base is validated with the same origin rules as the backend (no path, query, hash, credentials or non-HTTP scheme; trailing slash normalized). A malformed value throws a clear error when the app loads instead of failing CORS at request time.
- All four screens use the client; endpoint paths, payloads, credential behaviour and response handling are unchanged. `VITE_*` variables are public by design; no secrets are exposed there.
- `src/api/config.ts` contains the actual frontend parser, independent of Axios and Vite. Six direct tests use Node 26's built-in test runner and TypeScript stripping; no new test dependency or UI framework was added. They cover defaults, normalization, invalid settings, URL-parser repairs and credential-safe errors.

## Automated checks

- One command, from the repository root: `npm run verify` — backend `npm test && npm run build`, then frontend `npm test && npm run build && npm run lint`.
- `.github/workflows/verify.yml`: Node 26.13.0, `npm ci` in both packages, then `npm run verify`. No MongoDB, OpenAI, paid services or retailer access required.
- Backend `tests/config.test.ts` has 15 cases covering defaults, explicit configuration, malformed `PORT`, origin normalization/rejection, duplicate origins, safe error messages, actual CORS authorization and missing `MONGO_URI`. Together with the existing 11 cases, the backend has 26 cases. Frontend `tests/apiConfig.test.mjs` adds six cases for the actual frontend parser. Node's isolated reporter may summarize these as file-level results.

## Review correction verification (2026-11-27)

- `npm ls --depth=0` in the frontend confirmed installed ESLint 10.15.0 and compatible peer dependencies.
- Root `npm run verify` passed backend tests/build and frontend tests/build/lint.
- Lint reported zero errors and one pre-existing `react-hooks/set-state-in-effect` warning, still assigned to Chapter 7. No additional rules were weakened in this correction.
- The origin regression tests cover the reported trailing-slash CORS failure, malformed/path URLs, duplicate origins and rejected credentials without echoing secrets.
- No dependencies or lockfiles needed changing in this correction: the checkout already contained the ESLint 10 upgrade. No database, live retailer or paid API was accessed.

## Verification performed (2026-11-26)

| Check | Result |
| --- | --- |
| Baseline before changes: backend tests, backend build, frontend build, frontend lint | All passed |
| `npm run verify` from root after changes | Exit 0 |
| `npm ci` clean install, backend then frontend, plus test/build/lint | All passed |
| `npm audit` (backend and frontend, full and production-only) | 0 vulnerabilities (baseline: 27 backend production + 22 frontend) |
| `PORT=abc` startup | Clear `ConfigurationError` message |
| `MONGO_URI` empty at startup | `Backend startup failed: MONGO_URI is missing. Add it to the backend .env file.`, exit 1 |
| `FRONTEND_ORIGIN="*"` startup | Clear rejection referencing credentials |
| Non-default `PORT=3100` + `FRONTEND_ORIGIN=https://pcpc.example.com`, live | Preflight and simple requests return `Access-Control-Allow-Origin` + `Access-Control-Allow-Credentials`; a foreign origin receives none |
| Reproduced correction: `FRONTEND_ORIGIN=https://pcpc.example.com/`, request `Origin: https://pcpc.example.com`, live | Now authorized (`Access-Control-Allow-Origin: https://pcpc.example.com` on simple and preflight requests); previously no header was sent |
| Default URLs live (backend :3000, frontend :5173) | Both serving on the updated code |
| Hardcoded origins in request code | None remain; only documented defaults in `api/client.ts` and `config/env.ts` |

Not performed: an interactive browser walkthrough of the build flows (no browser automation was part of this chapter; the live checks above were HTTP-level). Backend tests remain isolated from MongoDB/OpenAI by design.

## Remaining limitations and deferred items

- Backend still starts the server inside `src/app.ts` (app/server split) and has no lint script — Chapter 3 / later.
- `ts-node` is deprecated; swap proposed during Chapter 3 refactoring.
- Express 5, Mongoose 9, OpenAI SDK v7, dotenv 18, joi 18, uuid 14, Vite 8 upgrades deliberately deferred; the OpenAI provider/model choice (including the retired `gpt-3.5-turbo` default) belongs to Chapter 9.
- `react-hooks/set-state-in-effect` is set to `warn` (one pre-existing finding in `ManualBuildScreen.tsx`); restructuring that fetch flow belongs to the manual-build chapter (7). The rule is not disabled.
- The two-validator split, catalogue provenance and manual-build session gaps are untouched (Chapters 6–7).
- Frontend `.env` is git-ignored; backend `.gitignore` now also excludes `*.log`.
