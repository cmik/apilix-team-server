'use strict';

const ROLE_RANK = { viewer: 0, editor: 1, owner: 2 };

function requireRole(minRole) {
  return function (req, res, next) {
    const memberRole = req.memberRole;
    if (!memberRole || (ROLE_RANK[memberRole] === undefined)) {
      return res.status(403).json({ error: `Requires role: ${minRole}` });
    }
    if (ROLE_RANK[memberRole] < ROLE_RANK[minRole]) {
      return res.status(403).json({ error: `Requires role: ${minRole}` });
    }
    next();
  };
}

module.exports = { ROLE_RANK, requireRole };
