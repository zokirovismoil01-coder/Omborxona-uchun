#!/usr/bin/env node
/*
 * Ekin rejasi — markaziy server.
 *
 * Fermerlar e'lon qilgan ekin rejalarini yig'adi, umumlashtirilgan statistika
 * (talab-taklif balansi) beradi, xaridorlar talabini va davlat dasturlarini yuritadi.
 * Tashqi kutubxonalarsiz: Node.js 22+ (node:http, node:sqlite).
 *
 * Muhit o'zgaruvchilari:
 *   PORT        — port (standart 8080)
 *   DB_PATH     — SQLite fayli (standart server/data/ekin.db)
 *   GOV_CODE    — "Davlat" roli uchun kirish kodi (bo'lmasa, bu rol yopiq)
 *   DEMO=1      — namuna ma'lumotlarni haqiqiy ma'lumotlarga qo'shib ko'rsatish (taqdimot uchun)
 *   TRUST_PROXY=1 — teskari proksi (nginx) ortida ishlaganda mijoz IP manzilini X-Forwarded-For'dan olish
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const D = require('../web/js/data.js');
const E = require('../web/js/engine.js');
const Demo = require('../web/js/demo.js');

const WEB_DIR = path.join(__dirname, '..', 'web');
const CROP_IDS = new Set(D.CROPS.map((c) => c.id));
const REGION_IDS = new Set(D.REGIONS.map((r) => r.id));
const ROLES = new Set(['farmer', 'buyer', 'gov']);
const FARM_TYPES = new Set(D.FARM_TYPES.map((f) => f.id));
const PROGRAM_TYPES = new Set(Object.keys(D.PROGRAM_TYPES));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
  name TEXT NOT NULL, phone TEXT, region TEXT, district TEXT, farm_type TEXT,
  land REAL DEFAULT 0, water INTEGER DEFAULT 2, org TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS intentions (
  user_id TEXT NOT NULL, season INTEGER NOT NULL, crop TEXT NOT NULL,
  takroriy INTEGER NOT NULL DEFAULT 0, area REAL NOT NULL, month INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, season, crop, takroriy)
);
CREATE INDEX IF NOT EXISTS idx_int_season ON intentions(season);
CREATE TABLE IF NOT EXISTS demands (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, season INTEGER NOT NULL, crop TEXT NOT NULL,
  region TEXT NOT NULL, tonnes REAL NOT NULL, price REAL NOT NULL, period TEXT, note TEXT,
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dem_season ON demands(season, active);
CREATE TABLE IF NOT EXISTS interests (
  demand_id TEXT NOT NULL, user_id TEXT NOT NULL, tonnes REAL, share_contact INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, PRIMARY KEY (demand_id, user_id)
);
CREATE TABLE IF NOT EXISTS programs (
  id TEXT PRIMARY KEY, season INTEGER NOT NULL, crop TEXT NOT NULL, type TEXT NOT NULL,
  amount REAL NOT NULL, volume REAL, region TEXT NOT NULL DEFAULT 'all', note TEXT,
  created_by TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS crop_params (
  season INTEGER NOT NULL, crop TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (season, crop)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const bad = (msg) => new HttpError(400, msg);
const uid = () => crypto.randomBytes(9).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---------- Tekshiruv yordamchilari ----------

function str(v, max, required, label) {
  const s = v == null ? '' : String(v).trim();
  if (required && !s) throw bad(label + ' kiritilmagan');
  if (s.length > max) throw bad(label + ' juda uzun');
  return s;
}

function numIn(v, min, max, label, required) {
  if ((v == null || v === '') && !required) return null;
  const n = Number(v);
  if (!isFinite(n) || n < min || n > max) throw bad(label + " noto'g'ri");
  return n;
}

function phoneOf(v) {
  const s = String(v || '').replace(/[\s\-()]/g, '');
  if (!s) return '';
  if (!/^\+?998\d{9}$/.test(s)) throw bad("Telefon raqami +998XXXXXXXXX ko'rinishida bo'lishi kerak");
  return s.startsWith('+') ? s : '+' + s;
}

function dateStr(v) {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) throw bad("Sana YYYY-OO-KK ko'rinishida bo'lishi kerak");
  return s;
}

// ---------- Ilova ----------

function createApp(options) {
  const opt = Object.assign(
    {
      dbPath: process.env.DB_PATH || path.join(__dirname, 'data', 'ekin.db'),
      govCode: process.env.GOV_CODE || '',
      demo: process.env.DEMO === '1',
      trustProxy: process.env.TRUST_PROXY === '1',
      now: () => new Date(),
      rateLimit: true,
    },
    options
  );
  if (opt.dbPath !== ':memory:') fs.mkdirSync(path.dirname(opt.dbPath), { recursive: true });
  const db = new DatabaseSync(opt.dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

  const q = {};
  const prep = (name, sql) => { q[name] = db.prepare(sql); };
  prep('getSetting', 'SELECT value FROM settings WHERE key = ?');
  prep('setSetting', 'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  prep('userByToken', 'SELECT * FROM users WHERE token_hash = ?');
  prep('insertUser', `INSERT INTO users(id, token_hash, role, name, phone, region, district, farm_type, land, water, org, created_at, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  prep('updateUser', `UPDATE users SET name = ?, phone = ?, region = ?, district = ?, farm_type = ?, land = ?, water = ?, org = ?, updated_at = ? WHERE id = ?`);
  prep('deleteUser', 'DELETE FROM users WHERE id = ?');
  prep('myIntentions', 'SELECT crop, area, takroriy, month, updated_at FROM intentions WHERE user_id = ? AND season = ? ORDER BY takroriy, crop');
  prep('deleteIntentions', 'DELETE FROM intentions WHERE user_id = ? AND season = ?');
  prep('deleteAllIntentions', 'DELETE FROM intentions WHERE user_id = ?');
  prep('insertIntention', 'INSERT INTO intentions(user_id, season, crop, takroriy, area, month, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)');
  prep('cells', `SELECT u.region AS region, i.crop AS crop, SUM(i.area) AS area,
      SUM(CASE WHEN i.takroriy = 1 THEN i.area ELSE 0 END) AS tak, COUNT(DISTINCT i.user_id) AS farmers
    FROM intentions i JOIN users u ON u.id = i.user_id WHERE i.season = ? GROUP BY u.region, i.crop`);
  prep('regionFarmers', `SELECT u.region AS region, COUNT(DISTINCT i.user_id) AS n
    FROM intentions i JOIN users u ON u.id = i.user_id WHERE i.season = ? GROUP BY u.region`);
  prep('cropParams', 'SELECT crop, json FROM crop_params WHERE season = ?');
  prep('setCropParams', 'INSERT INTO crop_params(season, crop, json) VALUES(?, ?, ?) ON CONFLICT(season, crop) DO UPDATE SET json = excluded.json');
  prep('deleteCropParams', 'DELETE FROM crop_params WHERE season = ? AND crop = ?');
  prep('programs', 'SELECT id, crop, type, amount, volume, region, note, created_at FROM programs WHERE season = ? ORDER BY created_at DESC');
  prep('insertProgram', 'INSERT INTO programs(id, season, crop, type, amount, volume, region, note, created_by, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  prep('deleteProgram', 'DELETE FROM programs WHERE id = ?');
  prep('demands', `SELECT d.id, d.crop, d.region, d.tonnes, d.price, d.period, d.note, d.created_at, d.user_id,
      COALESCE(NULLIF(u.org, ''), u.name) AS org,
      (SELECT COUNT(*) FROM interests x WHERE x.demand_id = d.id) AS interested
    FROM demands d JOIN users u ON u.id = d.user_id WHERE d.season = ? AND d.active = 1 ORDER BY d.created_at DESC`);
  prep('demandById', 'SELECT * FROM demands WHERE id = ?');
  prep('countMyDemands', 'SELECT COUNT(*) AS n FROM demands WHERE user_id = ? AND active = 1');
  prep('insertDemand', 'INSERT INTO demands(id, user_id, season, crop, region, tonnes, price, period, note, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  prep('closeDemand', 'UPDATE demands SET active = 0 WHERE id = ?');
  prep('interestedIn', `SELECT u.name, u.region, u.district, x.tonnes, x.created_at,
      CASE WHEN x.share_contact = 1 THEN u.phone ELSE NULL END AS phone
    FROM interests x JOIN users u ON u.id = x.user_id WHERE x.demand_id = ? ORDER BY x.created_at DESC`);
  prep('upsertInterest', `INSERT INTO interests(demand_id, user_id, tonnes, share_contact, created_at) VALUES(?, ?, ?, ?, ?)
    ON CONFLICT(demand_id, user_id) DO UPDATE SET tonnes = excluded.tonnes, share_contact = excluded.share_contact`);
  prep('deleteInterest', 'DELETE FROM interests WHERE demand_id = ? AND user_id = ?');
  prep('deleteMyInterests', 'DELETE FROM interests WHERE user_id = ?');
  prep('myInterests', 'SELECT demand_id, tonnes, share_contact FROM interests WHERE user_id = ?');
  prep('counts', `SELECT (SELECT COUNT(*) FROM users WHERE role = 'farmer') AS farmers,
      (SELECT COUNT(*) FROM users WHERE role = 'buyer') AS buyers`);

  // ---------- Sozlamalar ----------

  function season() {
    const v = q.getSetting.get('season');
    return v ? Number(v.value) : E.defaultSeason(opt.now());
  }
  function deadline() {
    const v = q.getSetting.get('deadline');
    return v ? v.value : E.defaultDeadline(season());
  }
  function deadlinePassed() {
    const left = E.daysLeft(deadline(), opt.now());
    return left != null && left < 0;
  }
  function seasonParam(url) {
    const s = Number(url.searchParams.get('season'));
    return Number.isInteger(s) && s > 2000 && s < 2200 ? s : season();
  }

  function overrides(s) {
    const ov = {};
    q.cropParams.all(s).forEach((r) => {
      try { ov[r.crop] = JSON.parse(r.json); } catch (e) { /* buzilgan yozuvni e'tiborsiz qoldiramiz */ }
    });
    return ov;
  }
  const cropsFor = (s) => E.mergeCrops(D.CROPS, overrides(s));

  function programsFor(s) {
    const rows = q.programs.all(s).map((p) => Object.assign({}, p));
    return opt.demo ? rows.concat(Demo.programs(s)) : rows;
  }

  function demandsFor(s) {
    const rows = q.demands.all(s).map((d) => {
      const o = Object.assign({}, d);
      delete o.user_id;
      return o;
    });
    return opt.demo ? rows.concat(Demo.demands(s)) : rows;
  }

  // ---------- Statistika (kesh bilan) ----------

  const statsCache = new Map();
  const invalidate = () => statsCache.clear();

  function statsFor(s) {
    const hit = statsCache.get(s);
    if (hit && Date.now() - hit.at < 60000) return hit.value;

    let cells = q.cells.all(s).map((c) => Object.assign({}, c));
    const regionFarmers = {};
    q.regionFarmers.all(s).forEach((r) => { regionFarmers[r.region] = r.n; });
    if (opt.demo) {
      const dm = Demo.cells(D, E, s);
      cells = cells.concat(dm.cells);
      Object.keys(dm.regionFarmers).forEach((k) => { regionFarmers[k] = (regionFarmers[k] || 0) + dm.regionFarmers[k]; });
    }
    const crops = cropsFor(s);
    const bal = E.balance({ crops, regions: D.REGIONS, cells, regionFarmers, demands: demandsFor(s) });

    // Maxfiylik: kam fermerli kataklar va hududlar raqamlari yashiriladi
    const min = E.OPTS.minCell;
    const cellFarmers = {};
    cells.forEach((c) => { cellFarmers[c.region + '|' + c.crop] = (cellFarmers[c.region + '|' + c.crop] || 0) + c.farmers; });
    bal.rows.forEach((row) => {
      row.byRegion.forEach((b) => {
        const n = cellFarmers[b.region + '|' + row.crop] || 0;
        b.farmers = n;
        if (n > 0 && n < min) {
          b.declared = null;
          b.est = null;
          b.hidden = true;
        }
      });
    });
    bal.regions.forEach((r) => {
      if (r.farmers > 0 && r.farmers < min) {
        r.declared = null;
        r.declaredBase = null;
        r.cov = null;
        r.w = null;
        r.hidden = true;
      }
    });
    const value = { season: s, demo: opt.demo, generatedAt: Date.now(), balance: bal };
    statsCache.set(s, { at: Date.now(), value });
    return value;
  }

  // ---------- So'rovlarni cheklash ----------

  const buckets = new Map();
  function limit(ip, key, max, windowMs) {
    if (!opt.rateLimit) return;
    const k = key + '|' + ip;
    const now = Date.now();
    let b = buckets.get(k);
    if (!b || b.reset < now) {
      b = { n: 0, reset: now + windowMs };
      buckets.set(k, b);
    }
    if (++b.n > max) throw new HttpError(429, "So'rovlar juda ko'p. Birozdan keyin urinib ko'ring");
    if (buckets.size > 50000) buckets.clear();
  }

  function clientIp(req) {
    if (opt.trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
    return req.socket.remoteAddress || '';
  }

  // ---------- Avtorizatsiya ----------

  function auth(req, roles) {
    const h = String(req.headers.authorization || '');
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!token) throw new HttpError(401, 'Avval ro\'yxatdan o\'ting');
    const u = q.userByToken.get(sha(token));
    if (!u) throw new HttpError(401, "Kirish kaliti yaroqsiz. Ilovada qayta ro'yxatdan o'ting");
    if (roles && !roles.includes(u.role)) throw new HttpError(403, "Bu amal sizning rolingiz uchun ruxsat etilmagan");
    return u;
  }

  function profileFrom(body, role) {
    const p = {
      name: str(body.name, 80, true, 'Ism'),
      phone: phoneOf(body.phone),
      region: str(body.region, 10, role !== 'gov', 'Hudud'),
      district: str(body.district, 60, false, 'Tuman'),
      farmType: str(body.farmType, 20, false, "Xo'jalik turi"),
      land: numIn(body.land, 0, 100000, 'Yer maydoni', role === 'farmer') || 0,
      water: numIn(body.water, 1, 3, "Suv ta'minoti") || 2,
      org: str(body.org, 120, role === 'buyer', 'Tashkilot nomi'),
    };
    if (p.region && !REGION_IDS.has(p.region)) throw bad("Hudud noto'g'ri");
    if (p.farmType && !FARM_TYPES.has(p.farmType)) throw bad("Xo'jalik turi noto'g'ri");
    if (role === 'farmer' && !(p.land > 0)) throw bad("Yer maydonini kiriting");
    return p;
  }

  const publicUser = (u) => ({
    id: u.id, role: u.role, name: u.name, phone: u.phone, region: u.region, district: u.district,
    farmType: u.farm_type, land: u.land, water: u.water, org: u.org,
  });

  // ---------- Marshrutlar ----------

  const routes = [];
  const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern + '$'), fn });

  route('GET', '/api/health', () => ({ ok: true, time: new Date().toISOString() }));

  route('GET', '/api/meta', ({ url }) => {
    const s = seasonParam(url);
    const c = q.counts.get();
    return {
      season: season(),
      requestedSeason: s,
      deadline: deadline(),
      deadlinePassed: deadlinePassed(),
      demo: opt.demo,
      govEnabled: !!opt.govCode || opt.demo,
      crops: cropsFor(s),
      programs: programsFor(s),
      counts: { farmers: c.farmers, buyers: c.buyers },
    };
  });

  route('GET', '/api/stats', ({ url }) => statsFor(seasonParam(url)));

  route('POST', '/api/register', ({ body, ip }) => {
    limit(ip, 'register', 20, 3600000);
    const role = String(body.role || '');
    if (!ROLES.has(role)) throw bad("Rol noto'g'ri");
    if (role === 'gov') {
      if (!opt.govCode && !opt.demo) throw new HttpError(403, "Serverda davlat roli yoqilmagan (GOV_CODE o'rnatilmagan)");
      if (opt.govCode && String(body.govCode || '') !== opt.govCode) throw new HttpError(403, "Kirish kodi noto'g'ri");
    }
    const p = profileFrom(body, role);
    const id = uid();
    const token = crypto.randomBytes(24).toString('base64url');
    const now = Date.now();
    q.insertUser.run(id, sha(token), role, p.name, p.phone, p.region, p.district, p.farmType, p.land, p.water, p.org, now, now);
    return { token, user: publicUser(q.userByToken.get(sha(token))) };
  });

  route('GET', '/api/me', ({ req, url }) => {
    const u = auth(req);
    const s = seasonParam(url);
    return { user: publicUser(u), season: s, intentions: q.myIntentions.all(u.id, s).map((r) => Object.assign({}, r, { takroriy: !!r.takroriy })) };
  });

  route('PUT', '/api/me', ({ req, body }) => {
    const u = auth(req);
    const p = profileFrom(body, u.role);
    q.updateUser.run(p.name, p.phone, p.region, p.district, p.farmType, p.land, p.water, p.org, Date.now(), u.id);
    invalidate();
    return { user: publicUser(q.userByToken.get(u.token_hash)) };
  });

  route('DELETE', '/api/me', ({ req }) => {
    const u = auth(req);
    db.exec('BEGIN');
    try {
      q.deleteAllIntentions.run(u.id);
      q.deleteMyInterests.run(u.id);
      db.prepare('DELETE FROM interests WHERE demand_id IN (SELECT id FROM demands WHERE user_id = ?)').run(u.id);
      db.prepare('DELETE FROM demands WHERE user_id = ?').run(u.id);
      q.deleteUser.run(u.id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    invalidate();
    return { ok: true };
  });

  route('PUT', '/api/intentions', ({ req, body }) => {
    const u = auth(req, ['farmer']);
    const s = Number(body.season) || season();
    if (s !== season()) throw new HttpError(409, s + '-yil mavsumi uchun qabul yopilgan. Joriy mavsum: ' + season());
    if (deadlinePassed()) throw new HttpError(409, "E'lon qilish muddati tugagan (" + deadline() + ')');
    const items = Array.isArray(body.items) ? body.items : null;
    if (!items || items.length > 40) throw bad("Ekinlar ro'yxati noto'g'ri");
    const seen = new Set();
    let main = 0;
    let tak = 0;
    const clean = items.map((it) => {
      const crop = String(it.crop || '');
      if (!CROP_IDS.has(crop)) throw bad("Noma'lum ekin: " + crop);
      const takroriy = it.takroriy ? 1 : 0;
      const key = crop + '|' + takroriy;
      if (seen.has(key)) throw bad('Bir ekin ikki marta kiritilgan: ' + crop);
      seen.add(key);
      const area = numIn(it.area, 0.01, 100000, 'Maydon', true);
      const month = numIn(it.month, 1, 12, 'Ekish oyi');
      if (takroriy) tak += area;
      else main += area;
      return { crop, takroriy, area, month };
    });
    const land = Number(u.land) || 0;
    if (main > land * 1.05 + 0.01) throw new HttpError(422, 'Asosiy ekinlar maydoni (' + main + ' ga) yer maydoningizdan (' + land + " ga) ko'p");
    if (tak > land * 1.05 + 0.01) throw new HttpError(422, "Takroriy ekinlar maydoni yer maydoningizdan ko'p");
    const now = Date.now();
    db.exec('BEGIN');
    try {
      q.deleteIntentions.run(u.id, s);
      clean.forEach((it) => q.insertIntention.run(u.id, s, it.crop, it.takroriy, it.area, it.month, now));
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    invalidate();
    return { ok: true, season: s, count: clean.length, savedAt: now };
  });

  route('GET', '/api/demands', ({ url }) => ({ season: seasonParam(url), demands: demandsFor(seasonParam(url)) }));

  route('POST', '/api/demands', ({ req, body, ip }) => {
    const u = auth(req, ['buyer', 'gov']);
    limit(ip, 'demand', 60, 3600000);
    if (q.countMyDemands.get(u.id).n >= 30) throw bad("Faol talablar soni 30 tadan oshmasligi kerak");
    const crop = String(body.crop || '');
    if (!CROP_IDS.has(crop)) throw bad("Ekin noto'g'ri");
    const region = String(body.region || 'all');
    if (region !== 'all' && !REGION_IDS.has(region)) throw bad("Hudud noto'g'ri");
    const d = {
      id: uid(),
      tonnes: numIn(body.tonnes, 1, 1e7, 'Hajm', true),
      price: numIn(body.price, 1, 1e6, 'Narx', true),
      period: str(body.period, 40, false, 'Muddat'),
      note: str(body.note, 200, false, 'Izoh'),
    };
    q.insertDemand.run(d.id, u.id, season(), crop, region, d.tonnes, d.price, d.period, d.note, Date.now());
    invalidate();
    return { ok: true, id: d.id };
  });

  route('DELETE', '/api/demands/([\\w-]+)', ({ req, m }) => {
    const u = auth(req, ['buyer', 'gov']);
    const d = q.demandById.get(m[1]);
    if (!d || d.user_id !== u.id) throw new HttpError(404, 'Talab topilmadi');
    q.closeDemand.run(d.id);
    invalidate();
    return { ok: true };
  });

  route('GET', '/api/my/demands', ({ req, url }) => {
    const u = auth(req, ['buyer', 'gov']);
    const s = seasonParam(url);
    const rows = db.prepare('SELECT * FROM demands WHERE user_id = ? AND season = ? AND active = 1 ORDER BY created_at DESC').all(u.id, s);
    return {
      demands: rows.map((d) => ({
        id: d.id, crop: d.crop, region: d.region, tonnes: d.tonnes, price: d.price, period: d.period, note: d.note,
        created_at: d.created_at, farmers: q.interestedIn.all(d.id).map((x) => Object.assign({}, x)),
      })),
    };
  });

  route('POST', '/api/demands/([\\w-]+)/interest', ({ req, body, m }) => {
    const u = auth(req, ['farmer']);
    const d = q.demandById.get(m[1]);
    if (!d || !d.active) throw new HttpError(404, 'Talab topilmadi yoki yopilgan');
    if (body.remove) {
      q.deleteInterest.run(d.id, u.id);
      return { ok: true, removed: true };
    }
    const share = body.share ? 1 : 0;
    if (share && !u.phone) throw bad("Aloqa uchun profilingizga telefon raqamini qo'shing");
    q.upsertInterest.run(d.id, u.id, numIn(body.tonnes, 0, 1e7, 'Hajm'), share, Date.now());
    return { ok: true };
  });

  route('GET', '/api/my/interests', ({ req }) => {
    const u = auth(req, ['farmer']);
    return { interests: q.myInterests.all(u.id).map((x) => ({ demandId: x.demand_id, tonnes: x.tonnes, share: !!x.share_contact })) };
  });

  // --- Davlat ---

  route('POST', '/api/gov/programs', ({ req, body }) => {
    const u = auth(req, ['gov']);
    const crop = String(body.crop || '');
    const type = String(body.type || '');
    if (!CROP_IDS.has(crop)) throw bad("Ekin noto'g'ri");
    if (!PROGRAM_TYPES.has(type)) throw bad("Dastur turi noto'g'ri");
    const region = String(body.region || 'all');
    if (region !== 'all' && !REGION_IDS.has(region)) throw bad("Hudud noto'g'ri");
    const max = { subsidy: 1e9, guarantee: 1e6, credit: 100, insurance: 100 }[type];
    const amount = numIn(body.amount, 0, max, 'Miqdor', true);
    const volume = type === 'guarantee' ? numIn(body.volume, 0, 1e8, 'Hajm') : null;
    const id = uid();
    q.insertProgram.run(id, season(), crop, type, amount, volume, region, str(body.note, 200, false, 'Izoh'), u.id, Date.now());
    invalidate();
    return { ok: true, id };
  });

  route('DELETE', '/api/gov/programs/([\\w-]+)', ({ req, m }) => {
    auth(req, ['gov']);
    q.deleteProgram.run(m[1]);
    invalidate();
    return { ok: true };
  });

  route('PUT', '/api/gov/crops/(\\w+)', ({ req, body, m }) => {
    auth(req, ['gov']);
    const crop = m[1];
    if (!CROP_IDS.has(crop)) throw new HttpError(404, 'Ekin topilmadi');
    const s = season();
    const o = {};
    E.EDITABLE.forEach((k) => {
      if (body[k] != null && body[k] !== '') o[k] = numIn(body[k], 0.0001, 1e12, k, true);
    });
    const note = str(body.note, 300, false, 'Tavsiya matni');
    if (note) o.note = note;
    if (Object.keys(o).length) q.setCropParams.run(s, crop, JSON.stringify(o));
    else q.deleteCropParams.run(s, crop);
    invalidate();
    return { ok: true, crop: cropsFor(s).find((c) => c.id === crop) };
  });

  route('PUT', '/api/gov/settings', ({ req, body }) => {
    auth(req, ['gov']);
    if (body.season != null) {
      const s = numIn(body.season, 2020, 2100, 'Mavsum', true);
      if (!Number.isInteger(s)) throw bad("Mavsum noto'g'ri");
      q.setSetting.run('season', String(s));
    }
    if (body.deadline != null) q.setSetting.run('deadline', dateStr(body.deadline));
    invalidate();
    return { ok: true, season: season(), deadline: deadline() };
  });

  route('GET', '/api/gov/report.csv', ({ req, url }) => {
    auth(req, ['gov']);
    const s = seasonParam(url);
    const st = statsFor(s);
    return { raw: E.reportCsv(st.balance, cropsFor(s), s), type: 'text/csv; charset=utf-8', name: 'ekin-rejasi-' + s + '.csv' };
  });

  // ---------- HTTP ----------

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 64 * 1024) {
          reject(new HttpError(413, "So'rov hajmi juda katta"));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(v && typeof v === 'object' ? v : {});
        } catch (e) {
          reject(bad("JSON noto'g'ri"));
        }
      });
      req.on('error', reject);
    });
  }

  function cors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '86400');
  }

  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  }

  function serveStatic(req, res, pathname) {
    if (pathname === '/config.js') {
      // Server orqali ochilgan veb-ilova shu serverning API'sidan foydalanadi
      res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-cache' });
      res.end("window.EKIN_CONFIG = { serverUrl: location.origin, hosted: true };\n");
      return;
    }
    let rel = decodeURIComponent(pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.normalize(path.join(WEB_DIR, rel));
    if (!file.startsWith(WEB_DIR + path.sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Topilmadi');
        return;
      }
      const ext = path.extname(file);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      if (req.method === 'HEAD') res.end();
      else fs.createReadStream(file).pipe(res);
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        res.end();
        return;
      }
      serveStatic(req, res, pathname);
      return;
    }
    cors(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const ip = clientIp(req);
    try {
      limit(ip, 'all', 600, 300000);
      let match = null;
      let found = null;
      for (const r of routes) {
        const m = r.re.exec(pathname);
        if (!m) continue;
        match = m;
        if (r.method === req.method) {
          found = r;
          break;
        }
      }
      if (!found) throw new HttpError(match ? 405 : 404, match ? 'Usul ruxsat etilmagan' : 'Topilmadi');
      const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : {};
      const out = await found.fn({ req, res, url, body, m: match, ip });
      if (out && out.raw != null) {
        res.writeHead(200, {
          'Content-Type': out.type,
          'Content-Disposition': 'attachment; filename="' + out.name + '"',
          'Cache-Control': 'no-store',
        });
        res.end(out.raw);
      } else sendJson(res, 200, out);
    } catch (e) {
      if (e instanceof HttpError) sendJson(res, e.status, { error: e.message });
      else {
        console.error(e);
        sendJson(res, 500, { error: 'Serverda xatolik yuz berdi' });
      }
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) sendJson(res, 500, { error: 'Serverda xatolik yuz berdi' });
    });
  });

  return { server, db, handle, close: () => new Promise((r) => server.close(() => { db.close(); r(); })) };
}

module.exports = { createApp };

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  const app = createApp();
  app.server.listen(port, () => {
    console.log('Ekin rejasi serveri: http://localhost:' + port);
    if (process.env.DEMO === '1') console.log("DEMO rejimi: namuna ma'lumotlar qo'shib ko'rsatiladi");
    if (!process.env.GOV_CODE) console.log("Eslatma: GOV_CODE o'rnatilmagan — 'Davlat' roli bilan ro'yxatdan o'tish yopiq");
  });
  const stop = () => app.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
