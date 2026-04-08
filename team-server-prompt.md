# Prompt: Build a Self-Hosted Apilix Team Server

You are an expert Node.js/Express developer. Build a standalone, production-ready self-hosted team collaboration server for the Apilix API testing tool. This is a NEW project — a standalone service, not embedded in any existing codebase.

---

## Project name & purpose

`apilix-team-server`

A lightweight HTTP server that enables Apilix desktop/web clients to share workspaces across a team with role-based access control. Apilix clients connect to it using the "Team Server" sync provider.

---

## Tech stack

- Runtime: Node.js 18+
- Framework: Express 4
- Auth: JSON Web Tokens (`jsonwebtoken`)
- Password hashing: `bcryptjs` (must fall back to `crypto` SHA-512 + random salt if `bcryptjs` is unavailable at runtime)
- Storage: file-based JSON (no database required)
- Config: environment variables

---

## Project structure

```
apilix-team-server/
  index.js               ← entry point, Express app
  auth.js                ← JWT sign/verify + requireAuth middleware
  rbac.js                ← role constants + requireRole middleware
  store.js               ← TeamStore class (file I/O)
  package.json
  .env.example
  Dockerfile
  docker-compose.yml
  nginx.example.conf
  apilix-team.service    ← systemd unit file
```

---

## Environment variables

| Variable        | Default            | Description                                            |
|-----------------|--------------------|--------------------------------------------------------|
| `TEAM_PORT`     | `3003`             | Port to listen on                                      |
| `TEAM_DATA_DIR` | `~/.apilix-team`   | Root directory for all persisted data                  |
| `ADMIN_EMAIL`   | *(none)*           | Email of the bootstrap admin (created on first boot)   |
| `ADMIN_PASSWORD`| *(none)*           | Password of the bootstrap admin                        |
| `CORS_ORIGIN`   | `*`                | Allowed CORS origin(s); comma-separated list or `*`    |
| `NODE_ENV`      | `development`      | Set to `production` to suppress stack traces in errors |

---

## Data layout on disk

All files live under `{TEAM_DATA_DIR}/`:

```
{TEAM_DATA_DIR}/
  users.json          ← { [userId]: UserRecord }
  workspaces.json     ← { [workspaceId]: WorkspaceMeta }
  .secret             ← JWT signing secret (auto-generated, file mode 0o600)
  data/
    {workspaceId}.json ← { data: any, lastModified: ISO string }
```

### UserRecord shape

```json
{
  "id": "<hex>",
  "name": "Alice",
  "email": "alice@example.com",
  "passwordHash": "<bcrypt hash or sha512:salt:hash>",
  "role": "user"
}
```

Global `role` is `"admin"` or `"user"`. Admins have implicit owner rights on all workspaces.

### WorkspaceMeta shape

```json
{
  "id": "<hex>",
  "name": "Project Alpha",
  "ownerId": "<userId>",
  "createdAt": "<ISO string>",
  "members": {
    "<userId>": "editor"
  }
}
```

The workspace **creator is automatically added** to `members` as `"owner"`.

---

## auth.js

### JWT signing secret

- On startup, look for `{TEAM_DATA_DIR}/.secret`.
- If missing: generate `crypto.randomBytes(48).toString('hex')`, write with `{ mode: 0o600 }`, then read it back.
- Cache the secret in a module-level variable after first load.

### `signToken(payload, dataDir)`

Signs a JWT with `expiresIn: '30d'`. `payload` contains `{ sub, role }`.

### `requireAuth(dataDir)`

Express middleware. Reads `Authorization: Bearer <token>`, verifies JWT, attaches decoded payload to `req.user`. Returns `401 { "error": "..." }` if missing or invalid.

---

## rbac.js

```js
const ROLE_RANK = { viewer: 0, editor: 1, owner: 2 };

function requireRole(minRole) {
  // Checks req.memberRole (workspace-level role set by membershipGuard)
  // Returns 403 { "error": "Requires role: {minRole}" } if rank too low
}
```

---

## store.js — TeamStore class

Constructor: `(dataDir)`. All methods synchronous. Ensure directories exist on construction.

```
this.base    = dataDir                       ← users.json, workspaces.json live here
this.dataDir = path.join(dataDir, 'data')    ← workspace data files
```

Methods:

| Method                            | Notes                                                              |
|-----------------------------------|--------------------------------------------------------------------|
| `getUser(id)`                     | Returns `UserRecord \| null`                                       |
| `getUserByEmail(email)`           | Case-insensitive match                                             |
| `saveUser(user)`                  | Writes to `users.json`                                             |
| `listUsers()`                     | Returns `UserRecord[]`                                             |
| `getWorkspace(id)`                | Returns `WorkspaceMeta \| null`                                    |
| `saveWorkspace(ws)`               | Writes to `workspaces.json`                                        |
| `deleteWorkspace(id)`             | Removes from `workspaces.json`; deletes `data/{id}.json` if exists |
| `getWorkspacesForUser(userId)`    | Workspaces where user is owner or in members                       |
| `getMemberRole(wsId, userId)`     | `'owner'` if `ownerId`, else `members[userId]` or `null`           |
| `getWorkspaceData(wsId)`          | Returns `{ data, lastModified } \| null`                           |
| `saveWorkspaceData(wsId, data)`   | Writes `{ data, lastModified: new Date().toISOString() }`          |
| `getWorkspaceDataMeta(wsId)`      | Returns `{ lastModified } \| null` (no full data read needed)      |

---

## index.js — Full API spec

### Global middleware

- `express.json({ limit: '50mb' })`
- CORS via the `cors` npm package. Parse `CORS_ORIGIN` env var: split by comma if multiple origins, otherwise pass the string directly. Default `*`.
- In `NODE_ENV=production`, never include stack traces in error responses.

---

### Health

```
GET /health
→ 200 { "status": "ok", "version": "1.0.0" }
```

No auth required.

---

### Authentication

#### Login

```
POST /auth/login
{ "email": "...", "password": "..." }

→ 200 { "token": "<jwt>", "user": { id, name, email, role } }
→ 400 { "error": "email and password required" }
→ 401 { "error": "Invalid credentials" }
```

Apply rate limiting: **10 requests / minute / IP**. Return `429` when exceeded.

Password verification order:
1. If stored hash starts with `sha512:` → split `sha512:salt:hash`, recompute SHA-512, use `crypto.timingSafeEqual`.
2. Otherwise → `bcryptjs.compareSync`.

On success, sign JWT with `{ sub: user.id, role: user.role }`.

#### Register

```
POST /auth/register
{ "name": "...", "email": "...", "password": "..." }

→ 201 { "user": { id, name, email, role: "user" } }
→ 400 { "error": "name, email and password required" }
→ 400 { "error": "Password must be at least 8 characters" }
→ 409 { "error": "Email already in use" }
```

Apply the same rate limit as `/auth/login`. Hash password with `bcryptjs` cost factor 12. Generate hex ID with `crypto.randomBytes(8).toString('hex')`. Do NOT return a token.

---

### Workspace routes — all require `requireAuth`

A helper `membershipGuard()` middleware must run before each workspace data route:
- Loads the workspace, returns `404` if not found.
- Calls `store.getMemberRole(wsId, req.user.sub)` — also grants access if `req.user.role === 'admin'`.
- Returns `403` if `null`.
- Attaches `req.memberRole` and `req.workspaceMeta`.

#### List workspaces

```
GET /workspaces
→ 200 { "workspaces": [{ id, name, ownerId, createdAt, role, membersCount }] }
```

Admin gets all workspaces. Others get workspaces where they are a member.

#### Create workspace

```
POST /workspaces
{ "name": "..." }

→ 201 { "workspace": { id, name, ownerId, createdAt, members } }
→ 400 { "error": "name is required" }
```

Set `ownerId = req.user.sub`. Do NOT add creator to `members` map — owner is identified by `ownerId`.

#### Get workspace

```
GET /workspaces/:id
→ 200 { "workspace": { ...meta, role } }
→ 403 { "error": "No access" }
→ 404 { "error": "Not found" }
```

#### Delete workspace

```
DELETE /workspaces/:id
→ 200 { "ok": true }
→ 403 { "error": "Owner only" }
→ 404 { "error": "Not found" }
```

Owner only (or admin).

---

### Member management — owner only

#### Add or update member

```
PUT /workspaces/:id/members
{ "userId": "<id>", "role": "editor" | "viewer" }

→ 200 { "ok": true }
→ 400 { "error": "userId and role (editor|viewer) required" }
→ 403 { "error": "Owner only" }
→ 404 workspace not found
```

`role` must be `"editor"` or `"viewer"` — `"owner"` is not transferable via this endpoint.

#### Remove member

```
DELETE /workspaces/:id/members/:uid
→ 200 { "ok": true }
→ 400 { "error": "Cannot remove the owner" }
→ 403 { "error": "Owner only" }
→ 404 workspace not found
```

---

### Workspace data — this is the Apilix sync contract

`teamAdapter.ts` in the Apilix client calls these exact routes with `Authorization: Bearer <token>`.

#### Timestamp check

```
HEAD /workspaces/:id/data    (viewer+)
→ 200  X-Last-Modified: <ISO string>
→ 403  No access
→ 404  No data yet
```

#### Pull

```
GET /workspaces/:id/data     (viewer+)
→ 200 { "data": <WorkspaceData> }   (+ X-Last-Modified header)
→ 403 No access
→ 404 No data yet
```

#### Push

```
PUT /workspaces/:id/data     (editor+)
{ "data": <WorkspaceData> }

→ 200 { "ok": true, "lastModified": "<ISO string>" }
→ 400 { "error": "data is required" }
→ 403 { "error": "Requires role: editor" }
→ 404 workspace not found
```

---

### Admin routes — `req.user.role === 'admin'` required

Return `403 { "error": "Admin only" }` for non-admins.

#### List users

```
GET /admin/users
→ 200 { "users": [{ id, name, email, role }] }   ← passwordHash OMITTED
```

#### Update user role

```
PUT /admin/users/:uid/role
{ "role": "admin" | "user" }

→ 200 { "ok": true }
→ 400 { "error": "role must be admin or user" }
→ 404 { "error": "User not found" }
```

#### Delete user

```
DELETE /admin/users/:uid
→ 200 { "ok": true }
→ 404 { "error": "User not found" }
```

---

### Bootstrap admin

Before `app.listen`, if `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set:
- Check if user with that email already exists — skip if so.
- Create user with `role: 'admin'` and bcrypt-hashed password.
- Log `[team] Bootstrap admin created: {email}` to stdout.

---

## Security requirements

1. **Input validation** — return `400` with a descriptive message for all missing/invalid inputs.
2. **Path traversal guard** — workspace IDs arrive as URL params and are used to construct file paths. Validate that `req.params.id` matches `/^[a-f0-9]+$/i` before any file access. Return `400 { "error": "Invalid workspace id" }` otherwise.
3. **Rate limiting** — `express-rate-limit`, 10 req/min/IP on `POST /auth/login` and `POST /auth/register`.
4. **No stack trace leakage** — in `NODE_ENV=production`, catch-all error handler must never include `err.stack` or internal paths in the response body.
5. **CORS** — configurable via `CORS_ORIGIN`.
6. **Password length** — reject passwords shorter than 8 characters at registration.
7. **No credential leakage** — never log JWT tokens or passwords; never return `passwordHash` in any API response.

---

## package.json

```json
{
  "name": "apilix-team-server",
  "version": "1.0.0",
  "description": "Self-hosted team collaboration server for Apilix",
  "main": "index.js",
  "scripts": {
    "start": "node index.js",
    "dev": "node --watch index.js"
  },
  "dependencies": {
    "bcryptjs": "^2.4.3",
    "cors": "^2.8.5",
    "express": "^4.18.2",
    "express-rate-limit": "^7.0.0",
    "jsonwebtoken": "^9.0.0"
  }
}
```

---

## .env.example

```dotenv
# Server
TEAM_PORT=3003
NODE_ENV=production

# Data storage (absolute path recommended in production)
TEAM_DATA_DIR=/var/apilix-team

# CORS — comma-separated origins or * for all
CORS_ORIGIN=*

# Bootstrap admin (only used when creating the very first run)
ADMIN_EMAIL=admin@yourcompany.com
ADMIN_PASSWORD=changeme
```

---

## Dockerfile

- Base image: `node:20-alpine`
- Non-root user: `node`
- `WORKDIR /app`
- Copy `package.json` + `package-lock.json`, run `npm ci --omit=dev`
- Copy remaining source files
- Expose port `3003`
- Volume at `/data` for persistence (`TEAM_DATA_DIR` defaults to `/data` in the image via `ENV`)
- `CMD ["node", "index.js"]`

---

## docker-compose.yml

```yaml
version: "3.9"
services:
  apilix-team:
    build: .
    restart: unless-stopped
    ports:
      - "3003:3003"
    volumes:
      - apilix_data:/data
    environment:
      TEAM_DATA_DIR: /data
      TEAM_PORT: 3003
      ADMIN_EMAIL: admin@example.com
      ADMIN_PASSWORD: changeme
      NODE_ENV: production
      CORS_ORIGIN: "*"

volumes:
  apilix_data:
```

---

## nginx.example.conf

Provide a ready-to-use nginx server block with:
- `listen 443 ssl`
- `server_name apilix-team.yourcompany.com` (placeholder)
- Certificate paths as placeholders
- `proxy_pass http://127.0.0.1:3003`
- `proxy_set_header` for `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`
- `proxy_read_timeout 60s`
- `client_max_body_size 55m` (larger than the 50 MB JSON limit)
- Gzip compression on JSON responses
- HTTP → HTTPS redirect block

---

## apilix-team.service (systemd)

Provide a complete unit file that:
- Runs as a dedicated `apilixteam` system user
- Loads env vars from `EnvironmentFile=/etc/apilix-team.env`
- `WorkingDirectory=/opt/apilix-team-server`
- `ExecStart=/usr/bin/node /opt/apilix-team-server/index.js`
- `Restart=on-failure`, `RestartSec=5`
- `StandardOutput=journal`, `StandardError=journal`
- `[Install] WantedBy=multi-user.target`

---

## Deliverables

Generate ALL files completely — no stubs, no `// TODO` placeholders in implementation code. The server must start with `node index.js` and be immediately usable.

Files to generate:
1. `package.json`
2. `index.js`
3. `auth.js`
4. `rbac.js`
5. `store.js`
6. `Dockerfile`
7. `docker-compose.yml`
8. `nginx.example.conf`
9. `apilix-team.service`
10. `.env.example`
