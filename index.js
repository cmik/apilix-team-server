'use strict';

require('dotenv').config();

const path = require('path');
const crypto = require('crypto');
const os = require('os');
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

let bcrypt;
try {
  bcrypt = require('bcryptjs');
} catch {
  bcrypt = null;
}

const { signToken, requireAuth } = require('./auth');
const { requireRole } = require('./rbac');
const TeamStore = require('./store');

// ── Configuration ─────────────────────────────────────────────────────────────

const PORT = parseInt(process.env.TEAM_PORT || '3003', 10);
const DATA_DIR = process.env.TEAM_DATA_DIR
  ? path.resolve(process.env.TEAM_DATA_DIR)
  : path.join(os.homedir(), '.apilix-team');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// ── Password helpers ──────────────────────────────────────────────────────────

function hashPassword(password) {
  if (bcrypt) {
    return bcrypt.hashSync(password, 12);
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.createHash('sha512').update(salt + password).digest('hex');
  return `sha512:${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (stored.startsWith('sha512:')) {
    const parts = stored.split(':');
    if (parts.length !== 3) return false;
    const [, salt, expectedHash] = parts;
    const actualHash = crypto.createHash('sha512').update(salt + password).digest('hex');
    const a = Buffer.from(actualHash, 'hex');
    const b = Buffer.from(expectedHash, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
  if (bcrypt) {
    return bcrypt.compareSync(password, stored);
  }
  return false;
}

// ── Workspace ID validation ───────────────────────────────────────────────────

const WORKSPACE_ID_RE = /^[a-f0-9]+$/i;

function validateWorkspaceId(req, res, next) {
  if (!WORKSPACE_ID_RE.test(req.params.id)) {
    return res.status(400).json({ error: 'Invalid workspace id' });
  }
  next();
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────

const store = new TeamStore(DATA_DIR);

if (ADMIN_EMAIL && ADMIN_PASSWORD) {
  const existing = store.getUserByEmail(ADMIN_EMAIL);
  if (!existing) {
    const adminUser = {
      id: crypto.randomBytes(8).toString('hex'),
      name: 'Admin',
      email: ADMIN_EMAIL,
      passwordHash: hashPassword(ADMIN_PASSWORD),
      role: 'admin',
    };
    store.saveUser(adminUser);
    console.log(`[team] Bootstrap admin created: ${ADMIN_EMAIL}`);
  }
}

// ── Express app ───────────────────────────────────────────────────────────────

const app = express();

// CORS
const corsOrigins = CORS_ORIGIN === '*'
  ? '*'
  : CORS_ORIGIN.split(',').map((o) => o.trim());
app.use(cors({ origin: corsOrigins }));

// Body parsing
app.use(express.json({ limit: '50mb' }));

// Rate limiter for auth routes
const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({ error: 'Too many requests, please try again later.' });
  },
});

// ── Health ────────────────────────────────────────────────────────────────────

app.get('/health', (req, res) => {
  res.json({ status: 'ok', version: '1.0.0' });
});

// ── Auth ──────────────────────────────────────────────────────────────────────

app.post('/auth/login', authLimiter, (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'email and password required' });
  }
  const user = store.getUserByEmail(email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const token = signToken({ sub: user.id, role: user.role }, DATA_DIR);
  return res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});

app.post('/auth/register', authLimiter, (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'name, email and password required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  if (store.getUserByEmail(email)) {
    return res.status(409).json({ error: 'Email already in use' });
  }
  const user = {
    id: crypto.randomBytes(8).toString('hex'),
    name,
    email,
    passwordHash: hashPassword(password),
    role: 'user',
  };
  store.saveUser(user);
  return res.status(201).json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});

// ── Workspace middleware ───────────────────────────────────────────────────────

function membershipGuard(req, res, next) {
  const wsId = req.params.id;
  const ws = store.getWorkspace(wsId);
  if (!ws) {
    return res.status(404).json({ error: 'Not found' });
  }
  // Admins bypass membership check with implicit owner rights
  if (req.user.role === 'admin') {
    req.memberRole = 'owner';
    req.workspaceMeta = ws;
    return next();
  }
  const role = store.getMemberRole(wsId, req.user.sub);
  if (!role) {
    return res.status(403).json({ error: 'No access' });
  }
  req.memberRole = role;
  req.workspaceMeta = ws;
  next();
}

// ── Workspaces ────────────────────────────────────────────────────────────────

const wsAuth = requireAuth(DATA_DIR);

app.get('/workspaces', wsAuth, (req, res) => {
  let workspaces;
  if (req.user.role === 'admin') {
    workspaces = store.getAllWorkspaces();
  } else {
    workspaces = store.getWorkspacesForUser(req.user.sub);
  }
  const result = workspaces.map((ws) => ({
    id: ws.id,
    name: ws.name,
    ownerId: ws.ownerId,
    createdAt: ws.createdAt,
    role: req.user.role === 'admin'
      ? (store.getMemberRole(ws.id, req.user.sub) || 'admin')
      : store.getMemberRole(ws.id, req.user.sub),
    membersCount: Object.keys(ws.members || {}).length,
  }));
  res.json({ workspaces: result });
});

app.post('/workspaces', wsAuth, (req, res) => {
  const { name } = req.body || {};
  if (!name) {
    return res.status(400).json({ error: 'name is required' });
  }
  const ws = {
    id: crypto.randomBytes(8).toString('hex'),
    name,
    ownerId: req.user.sub,
    createdAt: new Date().toISOString(),
    members: {},
  };
  store.saveWorkspace(ws);
  return res.status(201).json({ workspace: ws });
});

app.get('/workspaces/:id', wsAuth, validateWorkspaceId, membershipGuard, (req, res) => {
  res.json({ workspace: { ...req.workspaceMeta, role: req.memberRole } });
});

app.delete('/workspaces/:id', wsAuth, validateWorkspaceId, membershipGuard, (req, res) => {
  const ws = req.workspaceMeta;
  if (req.memberRole !== 'owner') {
    return res.status(403).json({ error: 'Owner only' });
  }
  store.deleteWorkspace(ws.id);
  res.json({ ok: true });
});

// ── Members ───────────────────────────────────────────────────────────────────

app.put('/workspaces/:id/members', wsAuth, validateWorkspaceId, membershipGuard, (req, res) => {
  if (req.memberRole !== 'owner') {
    return res.status(403).json({ error: 'Owner only' });
  }
  const { userId, role } = req.body || {};
  if (!userId || !['editor', 'viewer'].includes(role)) {
    return res.status(400).json({ error: 'userId and role (editor|viewer) required' });
  }
  const ws = req.workspaceMeta;
  ws.members = ws.members || {};
  ws.members[userId] = role;
  store.saveWorkspace(ws);
  res.json({ ok: true });
});

app.delete('/workspaces/:id/members/:uid', wsAuth, validateWorkspaceId, membershipGuard, (req, res) => {
  if (req.memberRole !== 'owner') {
    return res.status(403).json({ error: 'Owner only' });
  }
  const { uid } = req.params;
  const ws = req.workspaceMeta;
  if (uid === ws.ownerId) {
    return res.status(400).json({ error: 'Cannot remove the owner' });
  }
  ws.members = ws.members || {};
  delete ws.members[uid];
  store.saveWorkspace(ws);
  res.json({ ok: true });
});

// ── Workspace data ────────────────────────────────────────────────────────────

app.head('/workspaces/:id/data', wsAuth, validateWorkspaceId, membershipGuard, requireRole('viewer'), (req, res) => {
  const meta = store.getWorkspaceDataMeta(req.params.id);
  if (!meta) {
    return res.status(404).end();
  }
  res.set('X-Last-Modified', meta.lastModified);
  res.status(200).end();
});

app.get('/workspaces/:id/data', wsAuth, validateWorkspaceId, membershipGuard, requireRole('viewer'), (req, res) => {
  const record = store.getWorkspaceData(req.params.id);
  if (!record) {
    return res.status(404).json({ error: 'No data yet' });
  }
  res.set('X-Last-Modified', record.lastModified);
  res.json({ data: record.data });
});

app.put('/workspaces/:id/data', wsAuth, validateWorkspaceId, membershipGuard, requireRole('editor'), (req, res) => {
  const { data } = req.body || {};
  if (data === undefined || data === null) {
    return res.status(400).json({ error: 'data is required' });
  }
  const lastModified = store.saveWorkspaceData(req.params.id, data);
  res.json({ ok: true, lastModified });
});

// ── Admin ─────────────────────────────────────────────────────────────────────

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin only' });
  }
  next();
}

app.get('/admin/users', wsAuth, requireAdmin, (req, res) => {
  const users = store.listUsers().map(({ id, name, email, role }) => ({ id, name, email, role }));
  res.json({ users });
});

app.put('/admin/users/:uid/role', wsAuth, requireAdmin, (req, res) => {
  const { role } = req.body || {};
  if (!['admin', 'user'].includes(role)) {
    return res.status(400).json({ error: 'role must be admin or user' });
  }
  const user = store.getUser(req.params.uid);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  user.role = role;
  store.saveUser(user);
  res.json({ ok: true });
});

app.delete('/admin/users/:uid', wsAuth, requireAdmin, (req, res) => {
  const user = store.getUser(req.params.uid);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  store.deleteUser(req.params.uid);
  res.json({ ok: true });
});

// ── Global error handler ──────────────────────────────────────────────────────

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (IS_PRODUCTION) {
    res.status(status).json({ error: err.message || 'Internal server error' });
  } else {
    res.status(status).json({ error: err.message || 'Internal server error', stack: err.stack });
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`[team] Apilix Team Server listening on port ${PORT}`);
  console.log(`[team] Data directory: ${DATA_DIR}`);
});

module.exports = app;
