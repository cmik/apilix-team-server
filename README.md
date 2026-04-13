# apilix-team-server

A lightweight self-hosted team collaboration server for [Apilix](https://apilix.app). Enables Apilix desktop/web clients to share workspaces across a team with role-based access control.

## Features

- Workspace sync for Apilix clients via the built-in "Team Server" provider
- Role-based access control: `owner`, `editor`, `viewer`
- JWT authentication (30-day tokens)
- File-based JSON storage — no database required
- Bootstrap admin on first boot
- Rate limiting on auth endpoints
- Docker-ready with a named volume for persistence

## Requirements

- Node.js 18+

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
# edit .env — set ADMIN_EMAIL, ADMIN_PASSWORD, etc.

# 3. Start
npm start
```

The server listens on port `3003` by default (override with `TEAM_PORT` in `.env`). On first boot, if `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set, a bootstrap admin account is created automatically.

## How to use

### Step 1 — Start the server

```bash
npm install
cp .env.example .env
# edit .env: set TEAM_PORT, ADMIN_EMAIL, ADMIN_PASSWORD
npm start
```

### Step 2 — Create user accounts

The bootstrap admin is created automatically on first boot from `ADMIN_EMAIL`/`ADMIN_PASSWORD`.  
Additional users can self-register or be created by an admin:

```bash
# Self-register
curl -s -X POST http://localhost:3090/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Alice","email":"alice@example.com","password":"secret123"}'
```

### Step 3 — Create a workspace

```bash
# Log in to get a token
TOKEN=$(curl -s -X POST http://localhost:3090/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@apilix.app","password":"yourpassword"}' | jq -r .token)

# Create a workspace
curl -s -X POST http://localhost:3090/workspaces \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"My Team"}' | jq .workspace
```

Note the `id` returned — this is your **Workspace ID**.

### Step 4 — Invite team members

```bash
# Get the user ID of a member
curl -s http://localhost:3090/admin/users \
  -H "Authorization: Bearer $TOKEN" | jq '.users[] | {id, email}'

# Add them to the workspace (role: editor or viewer)
curl -s -X PUT http://localhost:3090/workspaces/<workspace-id>/members \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"userId":"<user-id>","role":"editor"}'
```

### Step 5 — Connect Apilix

Each team member opens Apilix, navigates to **Team Server** settings, and fills in:

| Field | Value |
|-------|-------|
| **Server URL** | `http://your-host:3090` |
| **JWT Token** | Output of `POST /auth/login` for their account |
| **Server Workspace ID** | The workspace `id` from Step 3 |

---

## Connecting from Apilix

The Apilix app requires three values to connect to your team server:

### 1. Server URL

The base URL of your running server, e.g. `http://localhost:3090` or `https://team.example.com`.

### 2. JWT Token

Obtain a token by logging in:

```bash
curl -s -X POST http://localhost:3090/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@apilix.app","password":"yourpassword"}' \
  | jq .token
```

Copy the returned token string.

### 3. Server Workspace ID

First list your workspaces (or create one):

```bash
# List workspaces
curl -s http://localhost:3090/workspaces \
  -H "Authorization: Bearer <your-token>" | jq '.workspaces[] | {id, name}'

# Or create a new workspace
curl -s -X POST http://localhost:3090/workspaces \
  -H "Authorization: Bearer <your-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"My Team Workspace"}' | jq '.workspace.id'
```

Use the `id` value from the response as the **Server Workspace ID** in Apilix.

## Environment variables

| Variable          | Default             | Description                                              |
|-------------------|---------------------|----------------------------------------------------------|
| `TEAM_PORT`       | `3003`              | Port to listen on                                        |
| `TEAM_DATA_DIR`   | `~/.apilix-team`    | Root directory for all persisted data                    |
| `ADMIN_EMAIL`     | *(none)*            | Email of the bootstrap admin (created on first boot)     |
| `ADMIN_PASSWORD`  | *(none)*            | Password of the bootstrap admin                          |
| `CORS_ORIGIN`     | `*`                 | Allowed CORS origin(s); comma-separated list or `*`      |
| `NODE_ENV`        | `development`       | Set to `production` to suppress stack traces in errors   |

## Docker

### Build & run with Docker Compose

```bash
docker compose up -d
```

Data is persisted in the `apilix_data` named volume. To change the admin credentials, edit `docker-compose.yml` before the first run.

### Build manually

```bash
docker build -t apilix-team-server .
docker run -d \
  -p 3003:3003 \
  -v apilix_data:/data \
  -e TEAM_DATA_DIR=/data \
  -e ADMIN_EMAIL=admin@example.com \
  -e ADMIN_PASSWORD=changeme \
  -e NODE_ENV=production \
  apilix-team-server
```

## Production deployment

### nginx (reverse proxy + TLS)

Copy `nginx.example.conf` to `/etc/nginx/sites-available/apilix-team`, update `server_name` and certificate paths, then enable the site:

```bash
ln -s /etc/nginx/sites-available/apilix-team /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

### systemd

```bash
# Create a dedicated system user
sudo useradd --system --no-create-home apilixteam

# Copy files
sudo cp -r . /opt/apilix-team-server
sudo chown -R apilixteam:apilixteam /opt/apilix-team-server

# Create the environment file
sudo cp .env.example /etc/apilix-team.env
sudo chmod 600 /etc/apilix-team.env
# edit /etc/apilix-team.env

# Install and start the service
sudo cp apilix-team.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now apilix-team
```

Check logs:

```bash
journalctl -u apilix-team -f
```

## API overview

### Public

| Method | Path            | Description           |
|--------|-----------------|-----------------------|
| GET    | `/health`       | Health check          |
| POST   | `/auth/login`   | Obtain a JWT token    |
| POST   | `/auth/register`| Create a user account |

### Workspaces (requires auth)

| Method | Path                            | Min role | Description                    |
|--------|---------------------------------|----------|--------------------------------|
| GET    | `/workspaces`                   | any      | List accessible workspaces     |
| POST   | `/workspaces`                   | any      | Create a workspace             |
| GET    | `/workspaces/:id`               | viewer   | Get workspace metadata         |
| DELETE | `/workspaces/:id`               | owner    | Delete a workspace             |
| PUT    | `/workspaces/:id/members`       | owner    | Add or update a member         |
| DELETE | `/workspaces/:id/members/:uid`  | owner    | Remove a member                |
| HEAD   | `/workspaces/:id/data`          | viewer   | Check last-modified timestamp  |
| GET    | `/workspaces/:id/data`          | viewer   | Pull workspace data            |
| PUT    | `/workspaces/:id/data`          | editor   | Push workspace data            |

### Admin (requires `role: admin`)

| Method | Path                      | Description          |
|--------|---------------------------|----------------------|
| GET    | `/admin/users`            | List all users       |
| PUT    | `/admin/users/:uid/role`  | Update a user's role |
| DELETE | `/admin/users/:uid`       | Delete a user        |

## Data layout

```
{TEAM_DATA_DIR}/
  users.json           ← user records
  workspaces.json      ← workspace metadata
  .secret              ← JWT signing secret (auto-generated, mode 0600)
  data/
    {workspaceId}.json ← workspace payload + lastModified timestamp
```

## Roles

| Role     | Pull data | Push data | Manage members | Delete workspace |
|----------|-----------|-----------|----------------|-----------------|
| `viewer` | ✓         |           |                |                 |
| `editor` | ✓         | ✓         |                |                 |
| `owner`  | ✓         | ✓         | ✓              | ✓               |
| `admin`  | ✓         | ✓         | ✓              | ✓               |

Global admins have implicit owner rights on all workspaces.

## Security notes

- Passwords are hashed with bcrypt (cost 12). Falls back to SHA-512 + random salt if `bcryptjs` is unavailable at runtime.
- JWTs expire after 30 days and are signed with a randomly generated 48-byte secret stored in `{TEAM_DATA_DIR}/.secret`.
- Auth endpoints are rate-limited to 10 requests per minute per IP.
- Workspace IDs are validated against `/^[a-f0-9]+$/i` before any file I/O to prevent path traversal.
- Stack traces are never included in responses when `NODE_ENV=production`.
- `passwordHash` is never returned in any API response.

## License

MIT
