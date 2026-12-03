# AGENTS.md — Project Coding Standards & Workflow Rules

This document defines mandatory engineering rules for the **Care & Shopping Companion Service** backend (`eldercare-back`). Every contributor and AI coding agent must follow these rules strictly.

## 1. Pre-Work & Progress Tracking Rules
- **Always read `progress.md` first** before writing, refactoring, or modifying any code so existing working modules, schemas, middlewares, and routes are never rewritten, duplicated, or broken.
- **Update `progress.md` immediately** after completing every feature, bug fix, or prompt. Keep the checklists for completed modules, created files, database models, and API endpoints accurate and up to date.

## 2. Module System & Architecture
- **CommonJS only**: Use `require()` and `module.exports` consistently across every `.js` file. Do **not** use ES module syntax (`import` / `export`) or `"type": "module"`.
- **Layered folder structure**:
  - `server.js` — Application entry point, HTTP server + Socket.IO initialization, graceful shutdown.
  - `src/app.js` — Express application configuration, global middleware registration, route mounting, and error handlers.
  - `src/config/` — Environment, database (`db.js`), and third-party configurations.
  - `src/models/` — Mongoose schemas and models.
  - `src/controllers/` — Route handler logic (thin controllers, validation, response formatting).
  - `src/routes/` — Express routers mapping endpoints to controllers and middlewares.
  - `src/middlewares/` — Auth (`auth.middleware.js`), error handling (`error.middleware.js`), and file upload (`upload.middleware.js`).
  - `src/utils/` — Reusable helpers (API response formatter, custom `AppError`, token helpers, etc.).

## 3. Async/Await & Error Handling
- Always use `async/await` for asynchronous operations (database queries, I/O, token signing/verifying, etc.).
- Wrap controller async logic in `try { ... } catch (error) { next(error); }` (or a dedicated async error-forwarding wrapper that delegates cleanly to the global error handler) so unhandled promise rejections never crash the server.
- Never swallow errors silently. Pass operational errors (`AppError`) and unexpected errors to the centralized error-handling middleware in `src/middlewares/error.middleware.js`.

## 4. Standardized JSON API Responses
Every HTTP endpoint must return a consistent JSON payload structure (using `src/utils/apiResponse.js`):

**Success response:**
```json
{
  "success": true,
  "message": "Descriptive human-readable message",
  "data": {}
}
```

**Error response:**
```json
{
  "success": false,
  "message": "Descriptive error message",
  "data": null
}
```
*(In `development` mode, error responses may include an optional `stack` or `errors` field for debugging, never in `production`.)*

## 5. Security & Validation Best Practices
- Keep secrets in `.env` (never hardcode JWT secrets, DB URIs, or API keys). Keep `.env.example` updated whenever new environment variables are introduced.
- Use `helmet` for HTTP security headers, `cors` with explicit origin configuration, and `bcryptjs` for password hashing.
- Validate request payloads and file uploads (type and size limits via `multer`) before persisting data.
- Never expose sensitive fields (e.g., `password`, `__v`, internal tokens) in API responses.
