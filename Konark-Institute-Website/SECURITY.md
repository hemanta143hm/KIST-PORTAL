# KIST Digital College Portal Pro — Security Policy & RBAC

---

## 1. Authentication & Authorization
- Passwords are securely hashed.
- JWT tokens expire after 24 hours.
- Backend RBAC verifies user roles (`OWNER`, `ADMIN`, `FACULTY`, `STUDENT`) on every protected request.

## 2. Secrets Management
- All integration secrets, Google Drive refresh tokens, and API keys are stored encrypted and as Cloudflare Worker Secrets (`wrangler secret put`).
- Secrets are never exposed to frontend JavaScript or API response bodies.

## 3. Data Protection
- SQL injection protection via parameterized D1 queries (`.bind()`).
- Path traversal and file upload validation enforced.

## Authentication Architecture

The portal uses server-side authentication for protected API operations. Login credentials are verified by the backend; passwords must be stored as one-way password hashes and must never be returned by APIs. Authenticated sessions use signed bearer tokens. Clients should keep tokens out of URLs, logs, page markup, and public assets. Protected endpoints must reject missing, invalid, expired, or revoked credentials. Logout and password-reset flows should invalidate applicable sessions or tokens.

## Role-Based Access Control

Authorization is enforced by the backend on every protected route; hiding a button or page is not an access-control boundary. The application distinguishes OWNER/ADMIN, FACULTY/TEACHER, and STUDENT capabilities. Each route must explicitly allow only the roles required for that operation. Public admission submission is intentionally separate from private admission-management operations.

## Data Isolation & IDOR Defense

Every request that reads or changes a user-owned record must derive the authenticated user identity from the verified session and enforce ownership in the database query. Do not authorize access solely because a caller supplied a record ID. Administrative cross-user access must be explicitly role-gated and limited to the intended administrative workflow. Return a denial when ownership or authorization cannot be established.

## Rate Limiting

Apply server-side rate limits to authentication, password recovery, chat, and other abuse-prone endpoints. Rate-limit bypasses must never be controlled by arbitrary client-supplied headers in production. Return HTTP 429 when a request exceeds the configured limit, and avoid exposing sensitive account-existence details in throttling or recovery responses.

## File Upload

Validate uploaded file size, extension, and actual content type on the server. Generate safe storage names rather than trusting user-supplied paths or filenames. Reject path traversal attempts and disallowed file types, keep private files behind authenticated authorization checks, and do not expose storage credentials or private file URLs in public responses.


## JWT Token Validation Hardening (Patch 05)

- Reject oversized tokens and malformed compact-JWT/base64url segments before decoding.
- Require the HS256 algorithm and JWT type header.
- Require non-empty user, session, and token identifiers plus integer issue/expiry timestamps.
- Reject tokens issued too far in the future, expired tokens, and lifetimes longer than 24 hours.
- Retain signature verification, canonical active-user lookup, and the live, unrevoked D1 session check on every authenticated request.


## Patch 06 — Student self-service role and status boundary

- `/api/students/me` and `/api/students/me/profile` are restricted to authenticated `STUDENT` accounts.
- Self-profile reads and writes resolve only the authenticated `user_id` and require both student profile status fields to be `ACTIVE`.
- Administrative student access remains on the separately authorized `/api/students/:id` routes.
- No D1 schema, data, migration, or deployment changes are included.


## Request Body Limits

The Cloudflare Worker rejects oversized write requests before route handlers parse them. JSON and other non-multipart write bodies are limited to 1 MiB; multipart requests are limited to 26 MiB to preserve the existing 25 MiB Drive file allowance plus multipart overhead. The Worker checks declared Content-Length and also counts streamed bytes, so requests without a trustworthy length are bounded. Oversized requests receive HTTP 413.


## Session Management

Authenticated users may list only their own active sessions, revoke an individual session, or revoke all other active sessions while retaining the current session. Every session query and update is scoped by the verified canonical user ID; client-supplied user IDs are never used for authorization. Session revocation is recorded in the security-event log. Session inventory is bounded to the 25 most recent active sessions.


## Session Center UI

The Student, Teacher/Faculty and Owner portals expose a role-protected Active Sessions page. The page calls only the authenticated session endpoints and renders session metadata as text, never as HTML. Individual revocation requires confirmation and is available only for non-current sessions. The revoke-others action requires confirmation and preserves the current session. UI contract tests do not replace authenticated browser testing against a deployed Worker.

## Academic Event Notifications (Patch 11)
Assignment publication, assignment submission, assignment evaluation and result publication can create authenticated in-app notifications. Recipients are selected from canonical active student/faculty user IDs. Existing system-notification preferences are respected; missing preference rows retain the existing default-enabled behavior. Assignment publication notifications are deduplicated per recipient and assignment action URL. Notification failures are isolated from the underlying academic write.
