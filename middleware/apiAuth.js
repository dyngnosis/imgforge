'use strict';

/**
 * API key authentication middleware.
 * Reads the X-API-Key header and validates it against the api_keys table.
 * Attaches the owning user record to req.apiUser on success.
 */
function requireApiKey(db) {
  return function (req, res, next) {
    const key = req.headers['x-api-key'];
    if (!key) {
      return res.status(401).json({ error: 'Missing X-API-Key header' });
    }

    const row = db.prepare(`
      SELECT ak.id AS key_id, ak.user_id, u.username, u.role
      FROM api_keys ak
      JOIN users u ON ak.user_id = u.id
      WHERE ak.key = ? AND ak.revoked = 0
    `).get(key);

    if (!row) {
      return res.status(401).json({ error: 'Invalid or revoked API key' });
    }

    req.apiUser = row;
    next();
  };
}

module.exports = { requireApiKey };
