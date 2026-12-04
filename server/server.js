'use strict';
/*
 * Orbit Hopper leaderboard API (Node + PostgreSQL).
 *
 * Why this exists: a browser (and an Edge Computing worker) cannot speak the PostgreSQL
 * wire protocol, and ArvanCloud Cloud Database exposes no HTTP/REST API. So this small
 * process sits next to the DB and exposes three JSON endpoints. The DB credentials live
 * ONLY here (DATABASE_URL env var) - never in the game or in the edge worker.
 *
 * Endpoints
 *   GET  /api/health
 *   GET  /api/leaderboard          (optional header X-Player-Id -> adds "me")
 *   POST /api/score {id, username, score, duration}
 *
 * Tables used: players, games, player_records (see database.txt). The trigger
 * trg_update_player_best_score keeps player_records.best_score up to date, so this
 * code only INSERTs into games.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 2048;
const TOP_N = 20;
const MAX_SCORE = 100000;
const MAX_RATE = 12;         // generous upper bound of points per second a human can earn
const MIN_GAP_MS = 2000;     // min time between two submissions of the same player
const IP_LIMIT = 40;         // submissions per IP per minute

// Same ordering everywhere: best score desc, earliest to reach it first, then id.
const RANK_SQL = `
  SELECT r.best_score, p.username,
    (SELECT COUNT(*) + 1 FROM player_records o
      WHERE o.best_score > r.best_score
         OR (o.best_score = r.best_score AND (o.updated_at < r.updated_at
             OR (o.updated_at = r.updated_at AND o.player_id < r.player_id)))) AS rank
  FROM player_records r JOIN players p ON p.id = r.player_id
  WHERE r.player_id = $1`;

function cleanName(v) {
  if (typeof v !== 'string') return null;
  // drop control chars and bidi/zero-width tricks, collapse whitespace
  const s = v.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/\s+/g, ' ').trim();
  const len = Array.from(s).length;
  return len >= 2 && len <= 30 ? s : null;
}

function createHandler(pool, opts = {}) {
  const origin = opts.allowedOrigin || '*';
  const lastByPlayer = new Map();
  const ipHits = new Map();
  let lbCache = { at: 0, rows: null };

  setInterval(() => {
    const now = Date.now();
    for (const [k, t] of lastByPlayer) if (now - t > 60000) lastByPlayer.delete(k);
    for (const [k, v] of ipHits) if (now - v.start > 60000) ipHits.delete(k);
  }, 30000).unref();

  const send = (res, code, obj) => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Content-Type, X-Player-Id',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    res.end(JSON.stringify(obj));
  };

  const readJson = (req) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (e) { reject(Object.assign(new Error('bad json'), { code: 400 })); }
    });
    req.on('error', reject);
  });

  async function leaderboard(req, res) {
    const now = Date.now();
    if (!lbCache.rows || now - lbCache.at > 4000) {
      const r = await pool.query(
        `SELECT p.username, r.best_score FROM player_records r
         JOIN players p ON p.id = r.player_id
         WHERE r.best_score > 0
         ORDER BY r.best_score DESC, r.updated_at ASC, r.player_id ASC LIMIT $1`, [TOP_N]);
      lbCache = { at: now, rows: r.rows.map((x, i) => ({ rank: i + 1, name: x.username, score: x.best_score })) };
    }
    let me = null;
    const pid = req.headers['x-player-id'];
    if (typeof pid === 'string' && UUID_RE.test(pid)) {
      const r = await pool.query(RANK_SQL, [pid.toLowerCase()]);
      if (r.rows[0] && r.rows[0].best_score > 0) {
        me = { rank: Number(r.rows[0].rank), name: r.rows[0].username, score: r.rows[0].best_score };
      }
    }
    send(res, 200, { top: lbCache.rows, me });
  }

  async function submit(req, res) {
    const ip = req.socket.remoteAddress || '?';
    const hit = ipHits.get(ip) || { start: Date.now(), n: 0 };
    if (Date.now() - hit.start > 60000) { hit.start = Date.now(); hit.n = 0; }
    if (++hit.n > IP_LIMIT) { ipHits.set(ip, hit); return send(res, 429, { error: 'rate_limited' }); }
    ipHits.set(ip, hit);

    const b = await readJson(req);
    const id = typeof b.id === 'string' && UUID_RE.test(b.id) ? b.id.toLowerCase() : null;
    const name = cleanName(b.username);
    const score = b.score, dur = b.duration;
    if (!id) return send(res, 400, { error: 'bad_id' });
    if (!name) return send(res, 400, { error: 'bad_username' });
    if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE) return send(res, 400, { error: 'bad_score' });
    if (!Number.isInteger(dur) || dur < 0 || dur > 86400) return send(res, 400, { error: 'bad_duration' });
    // basic sanity filter, not real anti-cheat: nobody scores faster than MAX_RATE points/second
    if (score > (dur + 1) * MAX_RATE + 20) return send(res, 422, { error: 'implausible' });
    const last = lastByPlayer.get(id);
    if (last && Date.now() - last < MIN_GAP_MS) return send(res, 429, { error: 'too_fast' });
    lastByPlayer.set(id, Date.now());

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO players (id, username) VALUES ($1, $2)
         ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username`, [id, name]);
      await client.query(
        'INSERT INTO games (player_id, score, duration_seconds) VALUES ($1, $2, $3)', [id, score, dur]);
      const r = await client.query(RANK_SQL, [id]);   // trigger already refreshed player_records
      await client.query('COMMIT');
      lbCache.at = 0;
      const row = r.rows[0] || {};
      send(res, 200, { ok: true, best: row.best_score ?? score, rank: row.rank ? Number(row.rank) : null });
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
      throw e;
    } finally {
      client.release();
    }
  }

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://x');
      if (req.method === 'OPTIONS') return send(res, 204, {});
      if (url.pathname === '/api/health' && req.method === 'GET') {
        await pool.query('SELECT 1');
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/leaderboard' && req.method === 'GET') return await leaderboard(req, res);
      if (url.pathname === '/api/score' && req.method === 'POST') return await submit(req, res);
      if (opts.staticFile && req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(fs.readFileSync(opts.staticFile));
      }
      send(res, 404, { error: 'not_found' });
    } catch (e) {
      if (e && e.code && Number.isInteger(e.code) && e.code < 500) return send(res, e.code, { error: e.message });
      console.error('[api]', e && e.message);
      send(res, 500, { error: 'server_error' });
    }
  };
}

module.exports = { createHandler, cleanName };

if (require.main === module) {
  const { Pool } = require('pg');
  // Either DATABASE_URL, or the standard libpq variables read by `pg`:
  // PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE (no URL-encoding of the password needed).
  if (!process.env.DATABASE_URL && !process.env.PGHOST) {
    console.error('Set PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE (or DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/default)');
    process.exit(1);
  }
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL || undefined,
    max: 5,
    connectionTimeoutMillis: 5000,
    ssl: process.env.PGSSL === '1' ? { rejectUnauthorized: false } : undefined,
  });
  pool.on('error', (e) => console.error('[pg]', e.message));
  const handler = createHandler(pool, {
    allowedOrigin: process.env.ALLOWED_ORIGIN || '*',
    staticFile: process.env.SERVE_HTML ? path.resolve(process.env.SERVE_HTML) : null,
  });
  // PORT may be a comma-separated list (e.g. "80,8080,8024") so the app answers on whichever
  // port the platform's gateway forwards to.
  const ports = String(process.env.PORT || '8080').split(',').map((s) => Number(s.trim())).filter(Boolean);
  const server = http.createServer(handler);
  for (const port of ports) {
    const s = port === ports[0] ? server : http.createServer(handler);
    s.on('error', (e) => console.error('[listen :' + port + ']', e.message));
    s.listen(port, () => console.log('Leaderboard API on :' + port));
  }
}
