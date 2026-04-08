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

The server listens on port `3003` by default. On first boot, if `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set, a bootstrap admin account is created automatically.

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
