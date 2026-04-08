'use strict';

const fs = require('fs');
const path = require('path');

class TeamStore {
  constructor(dataDir) {
    this.base = dataDir;
    this.dataDir = path.join(dataDir, 'data');
    fs.mkdirSync(this.base, { recursive: true });
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  // ── Internal helpers ──────────────────────────────────────────────────────

  _readJson(filePath) {
    if (!fs.existsSync(filePath)) return {};
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      return {};
    }
  }

  _writeJson(filePath, data) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  }

  _usersPath() {
    return path.join(this.base, 'users.json');
  }

  _workspacesPath() {
    return path.join(this.base, 'workspaces.json');
  }

  _workspaceDataPath(wsId) {
    return path.join(this.dataDir, `${wsId}.json`);
  }

  // ── Users ─────────────────────────────────────────────────────────────────

  getUser(id) {
    const users = this._readJson(this._usersPath());
    return users[id] || null;
  }

  getUserByEmail(email) {
    const users = this._readJson(this._usersPath());
    const lower = email.toLowerCase();
    for (const user of Object.values(users)) {
      if (user.email.toLowerCase() === lower) return user;
    }
    return null;
  }

  saveUser(user) {
    const users = this._readJson(this._usersPath());
    users[user.id] = user;
    this._writeJson(this._usersPath(), users);
  }

  listUsers() {
    const users = this._readJson(this._usersPath());
    return Object.values(users);
  }

  deleteUser(id) {
    const users = this._readJson(this._usersPath());
    delete users[id];
    this._writeJson(this._usersPath(), users);
  }

  // ── Workspaces ────────────────────────────────────────────────────────────

  getWorkspace(id) {
    const workspaces = this._readJson(this._workspacesPath());
    return workspaces[id] || null;
  }

  saveWorkspace(ws) {
    const workspaces = this._readJson(this._workspacesPath());
    workspaces[ws.id] = ws;
    this._writeJson(this._workspacesPath(), workspaces);
  }

  deleteWorkspace(id) {
    const workspaces = this._readJson(this._workspacesPath());
    delete workspaces[id];
    this._writeJson(this._workspacesPath(), workspaces);
    const dataFile = this._workspaceDataPath(id);
    if (fs.existsSync(dataFile)) {
      fs.unlinkSync(dataFile);
    }
  }

  getWorkspacesForUser(userId) {
    const workspaces = this._readJson(this._workspacesPath());
    return Object.values(workspaces).filter((ws) => {
      return ws.ownerId === userId || (ws.members && ws.members[userId]);
    });
  }

  getAllWorkspaces() {
    const workspaces = this._readJson(this._workspacesPath());
    return Object.values(workspaces);
  }

  getMemberRole(wsId, userId) {
    const ws = this.getWorkspace(wsId);
    if (!ws) return null;
    if (ws.ownerId === userId) return 'owner';
    return (ws.members && ws.members[userId]) || null;
  }

  // ── Workspace data ────────────────────────────────────────────────────────

  getWorkspaceData(wsId) {
    const filePath = this._workspaceDataPath(wsId);
    if (!fs.existsSync(filePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      return null;
    }
  }

  saveWorkspaceData(wsId, data) {
    const filePath = this._workspaceDataPath(wsId);
    const record = { data, lastModified: new Date().toISOString() };
    this._writeJson(filePath, record);
    return record.lastModified;
  }

  getWorkspaceDataMeta(wsId) {
    const filePath = this._workspaceDataPath(wsId);
    if (!fs.existsSync(filePath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return { lastModified: raw.lastModified };
    } catch {
      return null;
    }
  }
}

module.exports = TeamStore;
