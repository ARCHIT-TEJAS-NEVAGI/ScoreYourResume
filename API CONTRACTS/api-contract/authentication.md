# Authentication API

**Contract Version:** `1.0.0`

Authentication uses **Google OAuth (ID token exchange)**. The Lovable frontend runs the Google Sign-In flow with the **Google Identity Services (GIS)** library and obtains a Google ID token. That token is exchanged with the backend for a session. The backend always verifies the ID token against Google's published certificate chain — profile fields received from the client are never trusted.

## Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/api/auth/google` | Google ID token | Exchange Google ID token for a session. |
| `GET` | `/api/auth/me` | Bearer token | Return the authenticated user's profile. |
| `POST` | `/api/auth/logout` | Bearer token | Revoke the session and clear the refresh cookie. |

## Token Model

| Token | Transport | Lifetime | Storage |
|---|---|---|---|
| **Access token** (JWT) | `Authorization: Bearer <token>` | 15 minutes | Frontend memory only |
| **Refresh token** | Cookie `refresh_token` | 30 days | `httpOnly`, `Secure`, `SameSite=Lax` |

- Access tokens are **never** persisted in `localStorage`/`sessionStorage` (XSS risk). Store in memory.
- The refresh token is invisible to JavaScript and is used to silently renew access tokens.
- Renewal is handled by the n8n gateway; the frontend transparently re-invokes the failed request after refresh.

---

## 1. `POST /api/auth/google`

Exchange a Google ID token for an access token, refresh token, and user profile.

### Request

| Property | Value |
|---|---|
| Method | `POST` |
| URL | `/api/auth/google` |
| Auth | None (the Google ID token is the credential) |
| Content-Type | `application/json` |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Content-Type` | Yes | `application/json` |
| `Accept` | Yes | `application/json` |
| `X-Request-Id` | Recommended | Correlation ID |

#### Body

```json
{
  "idToken": "<google_id_token>"
}
```

| Field | Type | Required | Rules |
|---|---|---|---|
| `idToken` | string | Yes | The Google ID token from Google Identity Services. Non-empty. Max 10,000 chars. |

> The backend decodes and verifies the token (signature, issuer `accounts.google.com` / `https://accounts.google.com`, `aud` = configured Google client ID, expiry). All profile data (email, name, picture) is derived from the verified token payload, **not** from the request body.

#### Example Request

```bash
curl -X POST "https://api.atsresumegen.com/api/auth/google" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -H "X-Request-Id: 8f14e45f-ceea-4fce-a94b-4ce4f0a27e1e" \
  -d '{
    "idToken": "eyJhbGciOiJSUzI1NiIsImtpZCI6Ij..."
  }'
```

### Response — `200 OK`

```json
{
  "success": true,
  "accessToken": "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyX2FiYzEyM2RlZjQ1Njc4OTBhIiwiaWF0IjoxNzE1MDAwMDAwLCJleHAiOjE3MTUwMDA5MDB9.abc123...",
  "expiresIn": 900,
  "isNewUser": false,
  "user": {
    "id": "user_abc123def4567890a",
    "email": "archit@example.com",
    "name": "Archit Nevagi",
    "picture": "https://lh3.googleusercontent.com/a/...",
    "plan": "free",
    "createdAt": "2026-08-01T10:00:00.000Z"
  }
}
```

> The **refresh token is delivered in an `httpOnly` cookie** (`refresh_token`) set by the `Set-Cookie` header on this response; it is not present in the JSON body.

| Field | Type | Description |
|---|---|---|
| `success` | boolean | Always `true`. |
| `accessToken` | string | JWT for authenticated requests. |
| `expiresIn` | integer | Access token lifetime in seconds (900 = 15 min). |
| `isNewUser` | boolean | `true` when this email was just registered. |
| `user.id` | string | `user_…` identifier. |
| `user.email` | string | Verified Google email. |
| `user.name` | string | Display name. |
| `user.picture` | string | Avatar URL. |
| `user.plan` | enum | `free` \| `pro`. |
| `user.createdAt` | string | ISO 8601 UTC. |

#### Inline Schema

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "GoogleAuthResponse",
  "type": "object",
  "required": ["success", "accessToken", "expiresIn", "isNewUser", "user"],
  "additionalProperties": false,
  "properties": {
    "success": { "const": true },
    "accessToken": { "type": "string", "minLength": 1 },
    "expiresIn": { "type": "integer", "minimum": 1 },
    "isNewUser": { "type": "boolean" },
    "user": { "$ref": "#/definitions/user" }
  },
  "definitions": {
    "user": {
      "type": "object",
      "required": ["id", "email", "name", "picture", "plan", "createdAt"],
      "properties": {
        "id": { "type": "string", "pattern": "^user_[a-z0-9]{16,}$" },
        "email": { "type": "string", "format": "email" },
        "name": { "type": "string" },
        "picture": { "type": "string", "format": "uri" },
        "plan": { "enum": ["free", "pro"] },
        "createdAt": { "type": "string", "format": "date-time" }
      }
    }
  }
}
```

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | Token verified, session created. | — | — |
| `400` | Malformed JSON or missing `idToken`. | `INVALID_REQUEST` | `Field "idToken" is required.` |
| `401` | Invalid/expired/forged Google token. | `INVALID_GOOGLE_TOKEN` | `The provided Google ID token could not be verified.` |
| `429` | Rate limit exceeded. | `RATE_LIMITED` | `Too many requests. Retry after 30 seconds.` |
| `500` | Internal pipeline failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. `idToken` is required, non-empty, max 10,000 chars.
2. The token must verify against Google's JWKS (issuer, audience, expiry).
3. The verified email must be non-empty.
4. On success, `Set-Cookie: refresh_token=…; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000` is returned.

---

## 2. `GET /api/auth/me`

Return the currently authenticated user's profile.

### Request

| Property | Value |
|---|---|
| Method | `GET` |
| URL | `/api/auth/me` |
| Auth | Bearer token |
| Content-Type | `application/json` |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Accept` | Yes | `application/json` |
| `X-Request-Id` | Recommended | Correlation ID |

#### Example Request

```bash
curl -X GET "https://api.atsresumegen.com/api/auth/me" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..." \
  -H "Accept: application/json"
```

### Response — `200 OK`

```json
{
  "success": true,
  "user": {
    "id": "user_abc123def4567890a",
    "email": "archit@example.com",
    "name": "Archit Nevagi",
    "picture": "https://lh3.googleusercontent.com/a/...",
    "plan": "free",
    "createdAt": "2026-08-01T10:00:00.000Z"
  }
}
```

#### Inline Schema

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "MeResponse",
  "type": "object",
  "required": ["success", "user"],
  "additionalProperties": false,
  "properties": {
    "success": { "const": true },
    "user": {
      "type": "object",
      "required": ["id", "email", "name", "picture", "plan", "createdAt"],
      "properties": {
        "id": { "type": "string", "pattern": "^user_[a-z0-9]{16,}$" },
        "email": { "type": "string", "format": "email" },
        "name": { "type": "string" },
        "picture": { "type": "string", "format": "uri" },
        "plan": { "enum": ["free", "pro"] },
        "createdAt": { "type": "string", "format": "date-time" }
      }
    }
  }
}
```

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | User found. | — | — |
| `401` | Missing/invalid/expired token. | `UNAUTHORIZED` | `Authentication required.` |
| `404` | Token valid but user record missing. | `USER_NOT_FOUND` | `User not found.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. `Authorization` header is required and must be a valid, unexpired JWT.
2. The token subject (`user_…`) must resolve to a user in MongoDB.

---

## 3. `POST /api/auth/logout`

Revoke the current session and clear the refresh cookie.

### Request

| Property | Value |
|---|---|
| Method | `POST` |
| URL | `/api/auth/logout` |
| Auth | Bearer token |
| Content-Type | `application/json` |

#### Headers

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <accessToken>` |
| `Accept` | Yes | `application/json` |
| `X-Request-Id` | Recommended | Correlation ID |

#### Body

None required. An optional body is accepted and ignored.

#### Example Request

```bash
curl -X POST "https://api.atsresumegen.com/api/auth/logout" \
  -H "Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9..." \
  -H "Accept: application/json"
```

### Response — `200 OK`

```json
{
  "success": true,
  "message": "Logged out successfully."
}
```

Response also clears the refresh cookie via `Set-Cookie: refresh_token=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`.

### Status Codes

| Code | When | `error.code` | Example message |
|---|---|---|---|
| `200` | Session revoked. Idempotent — safe to call when already logged out. | — | — |
| `401` | Missing/invalid token. | `UNAUTHORIZED` | `Authentication required.` |
| `500` | Internal failure. | `INTERNAL_ERROR` | `An unexpected error occurred.` |

### Validation Rules

1. `Authorization` header must be a valid JWT (may already be expired — revocation is best-effort and returns `200`).
2. The refresh token is invalidated server-side and the cookie is cleared.
3. After logout, the frontend must discard its in-memory access token.

---

## General Notes

- **Refresh flow:** when an API call returns `401`, the frontend should silently refresh the access token (using the `refresh_token` cookie via `POST /api/auth/google`-style renewal endpoint internal to the gateway) and retry once. If refresh fails → force re-login.
- **CORS:** allow origin(s) of the Lovable deployment; credentials (`Set-Cookie`) require `Access-Control-Allow-Credentials: true`.
- **Rate limits:** apply to all three endpoints (see README §7.8).
- **Error responses** for all status codes above follow the standard envelope in [`errors.md`](./errors.md) and validate against [`schemas/error.schema.json`](./schemas/error.schema.json).
