'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

let cachedSecret = null;

function loadSecret(dataDir) {
  if (cachedSecret) return cachedSecret;
  const secretPath = path.join(dataDir, '.secret');
  if (!fs.existsSync(secretPath)) {
    const secret = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(secretPath, secret, { mode: 0o600 });
  }
  cachedSecret = fs.readFileSync(secretPath, 'utf8').trim();
  return cachedSecret;
}

function signToken(payload, dataDir) {
  const secret = loadSecret(dataDir);
  return jwt.sign(payload, secret, { expiresIn: '30d' });
}

function requireAuth(dataDir) {
  return function (req, res, next) {
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authorization header missing or malformed' });
    }
    const token = authHeader.slice(7);
    const secret = loadSecret(dataDir);
    try {
      const decoded = jwt.verify(token, secret);
      req.user = decoded;
      next();
    } catch (err) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
  };
}

module.exports = { signToken, requireAuth, loadSecret };
