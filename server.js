import expressPkg from "express";
import syncAndAuthRouter from "./routes/syncAndAuth.mjs";

import express from 'express';
import cors from 'cors';
import pg from 'pg';
import crypto from 'crypto';

const { Pool } = pg;
const app = express();

// === MERI DUKAAN SYNC & AUTH OVERRIDE START ===
app.use((req, res, next) => {
  const reqOrigin = req.headers.origin;
  res.setHeader("Access-Control-Allow-Origin", reqOrigin || "*");
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    req.headers["access-control-request-headers"] || "Content-Type, Authorization, X-Requested-With"
  );
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  return next();
});
app.use(expressPkg.json({ limit: '15mb' }));
app.use(expressPkg.urlencoded({ extended: true, limit: '15mb' }));
app.use("/api", syncAndAuthRouter);
// === MERI DUKAAN SYNC & AUTH OVERRIDE END ===







// === MERI DUKAAN AUTH ROUTE START ===
import authFallbackRouter from "./routes/authFallback.mjs";
if (typeof app !== "undefined" && app && typeof app.use === "function") {
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", req.headers.origin || "*");
    res.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
  app.use("/api/auth", authFallbackRouter);
  app.use("/auth", authFallbackRouter);
}
// === MERI DUKAAN AUTH ROUTE END ===


const PORT = Number(process.env.PORT || 10000);
const DATABASE_URL = process.env.DATABASE_URL || '';

const pool = DATABASE_URL
  ? new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } })
  : null;

const memoryDb = {
  shops: [],
  sessions: new Map(),
  staff_members: [],
  staff_invites: [],
  items: [],
  bills: [],
  returns: [],
  buys: [],
  pays: [],
  otps: new Map()
};

const DEFAULT_PERMISSIONS = {
  sell: true, viewStock: true, editStock: false, buy: false,
  viewKhata: true, addUdhar: true, collect: false, sendKhata: true,
  disc: true, report: false
};

app.use(cors());
app.use(express.json({ limit: '15mb' }));


function isValidTenDigitPhone(raw) {
  const digits = String(raw ?? '').trim();
  return /^\d{10}$/.test(digits);
}

function isStrongPassword(pw) {
  const s = String(pw ?? '');
  if (s.length < 8) return false;
  if (!/[a-z]/.test(s)) return false;
  if (!/[A-Z]/.test(s)) return false;
  if (!/[0-9]/.test(s)) return false;
  if (!/[^A-Za-z0-9]/.test(s)) return false;
  return true;
}

const STRONG_PW_MSG = 'पासवर्ड कम से कम 8 अक्षर का होना चाहिए जिसमें बड़ा अक्षर (A-Z), छोटा अक्षर (a-z), अंक (0-9) और स्पेशल कैरेक्टर (!@#$) शामिल हों।';
const PHONE_10_MSG = 'मोबाइल नंबर ठीक 10 अंकों का होना चाहिए (सिर्फ नंबर, अक्षर नहीं)।';

function normalizePhone(raw) {
  return String(raw || '').replace(/\D/g, '').slice(-10);
}

function getTodayDateKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function initDatabase() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shops (
      id TEXT PRIMARY KEY,
      shop_name TEXT NOT NULL UNIQUE,
      owner_phone TEXT NOT NULL UNIQUE,
      owner_password TEXT NOT NULL,
      upi_id TEXT DEFAULT '',
      owner_pin TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE shops ADD COLUMN IF NOT EXISTS shop_phone TEXT DEFAULT '';
    ALTER TABLE shops ADD COLUMN IF NOT EXISTS shop_whatsapp TEXT DEFAULT '';
    ALTER TABLE shops ADD COLUMN IF NOT EXISTS icon_key TEXT DEFAULT 'store';
    ALTER TABLE shops ADD COLUMN IF NOT EXISTS shop_icon_url TEXT DEFAULT '';
    ALTER TABLE shops ADD COLUMN IF NOT EXISTS qr_data_url TEXT DEFAULT '';
    ALTER TABLE shops ADD COLUMN IF NOT EXISTS shop_phone TEXT DEFAULT '';
    ALTER TABLE shops ADD COLUMN IF NOT EXISTS shop_whatsapp TEXT DEFAULT '';
    ALTER TABLE shops ADD COLUMN IF NOT EXISTS icon_key TEXT DEFAULT 'store';
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      session_data JSONB NOT NULL,
      login_date_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS staff_members (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      password TEXT NOT NULL,
      permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
      max_disc NUMERIC(6, 2) DEFAULT 5,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (shop_id, phone)
    );
    CREATE TABLE IF NOT EXISTS staff_invites (
      code TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      staff_name TEXT NOT NULL,
      staff_phone TEXT NOT NULL,
      permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
      used BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      barcode TEXT DEFAULT '',
      price NUMERIC(12, 2) NOT NULL DEFAULT 0,
      cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
      stock NUMERIC(12, 2) NOT NULL DEFAULT 0,
      low NUMERIC(12, 2) NOT NULL DEFAULT 5,
      variants JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE items ADD COLUMN IF NOT EXISTS supplier_agency TEXT DEFAULT '';
    ALTER TABLE items ADD COLUMN IF NOT EXISTS supplier_person TEXT DEFAULT '';
    ALTER TABLE items ADD COLUMN IF NOT EXISTS supplier_phone TEXT DEFAULT '';
    ALTER TABLE items ADD COLUMN IF NOT EXISTS expiry_date TEXT DEFAULT '';
    CREATE TABLE IF NOT EXISTS bills (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      bill_no INTEGER NOT NULL DEFAULT 1,
      customer_name TEXT NOT NULL DEFAULT '',
      customer_phone TEXT NOT NULL DEFAULT '',
      payment_mode TEXT NOT NULL DEFAULT 'नकद',
      created_by TEXT NOT NULL DEFAULT 'मालिक',
      lines JSONB NOT NULL DEFAULT '[]'::jsonb,
      sub_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
      discount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total NUMERIC(12, 2) NOT NULL DEFAULT 0,
      paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS returns_exchanges (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      return_no TEXT NOT NULL,
      orig_bill_no INTEGER NOT NULL,
      customer_name TEXT DEFAULT '',
      customer_phone TEXT DEFAULT '',
      reason TEXT DEFAULT '',
      returned_lines JSONB NOT NULL DEFAULT '[]'::jsonb,
      exchange_lines JSONB NOT NULL DEFAULT '[]'::jsonb,
      ret_credit NUMERIC(12, 2) NOT NULL DEFAULT 0,
      ex_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
      net_diff NUMERIC(12, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS purchases (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      item_id TEXT,
      item_name TEXT NOT NULL,
      var_label TEXT DEFAULT '',
      qty NUMERIC(12, 2) NOT NULL DEFAULT 0,
      cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
      agency_name TEXT DEFAULT '',
      contact_person TEXT DEFAULT '',
      contact_phone TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS khata_payments (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      party_key TEXT NOT NULL,
      amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function issueSessionToken(sessionPayload) {
  const token = crypto.randomBytes(24).toString('hex');
  const today = getTodayDateKey();
  if (pool) {
    await pool.query(
      'INSERT INTO sessions (token, session_data, login_date_key) VALUES ($1, $2::jsonb, $3)',
      [token, JSON.stringify(sessionPayload), today]
    );
  } else {
    memoryDb.sessions.set(token, { session_data: sessionPayload, login_date_key: today });
  }
  return token;
}

async function resolveSessionFromReq(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return null;
  const today = getTodayDateKey();

  if (pool) {
    const res = await pool.query('SELECT session_data, login_date_key FROM sessions WHERE token = $1 LIMIT 1', [token]);
    const row = res.rows[0];
    if (!row) return null;
    if (row.login_date_key !== today) {
      await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
      return null;
    }
    return row.session_data;
  }

  const entry = memoryDb.sessions.get(token);
  if (!entry) return null;
  if (entry.login_date_key !== today) {
    memoryDb.sessions.delete(token);
    return null;
  }
  return entry.session_data;
}


app.get('/api/barcode/:code', async (req, res) => {
  const code = String(req.params.code || '').replace(/[^0-9A-Za-z-]/g, '').trim();
  if (!code) return res.status(400).json({ error: 'Invalid barcode' });

  try {
    if (pool) {
      const localRes = await pool.query('SELECT * FROM items WHERE barcode = $1 LIMIT 1', [code]);
      if (localRes.rows[0]) {
        const row = localRes.rows[0];
        return res.json({
          source: 'local',
          product: {
            name: row.name,
            price: Number(row.price || 0),
            cost: Number(row.cost || 0),
            expiryDate: row.expiry_date || ''
          }
        });
      }
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const resp = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (resp.ok) {
      const data = await resp.json();
      const prod = data?.product;
      if (prod && (prod.product_name || prod.product_name_en)) {
        const baseName = String(prod.product_name || prod.product_name_en || '').trim();
        const qtyStr = String(prod.quantity || '').trim();
        const fullName = qtyStr && !baseName.includes(qtyStr) ? `${baseName} ${qtyStr}`.trim() : baseName;
        return res.json({
          source: 'openfoodfacts',
          product: {
            name: fullName,
            brand: String(prod.brands || '').trim(),
            quantity: qtyStr
          }
        });
      }
    }
    return res.status(404).json({ error: 'Product not found' });
  } catch (err) {
    return res.status(502).json({ error: 'Barcode lookup failed' });
  }
});

app.get('/api/health', async (_req, res) => {
  let dbConnected = false;
  if (pool) {
    try { await pool.query('SELECT 1'); dbConnected = true; } catch { dbConnected = false; }
  }
  res.json({ status: 'ok', dbConnected, mode: pool ? 'postgresql' : 'memory' });
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const shopName = String(req.body.shop_name || req.body.shopName || '').trim();
    const rawPhone = String(req.body.phone ?? '').trim();
    const password = String(req.body.password || '');
    const upiId = String(req.body.upi_id || req.body.upiId || '').trim();

    if (shopName.length < 2) return res.status(400).json({ error: 'दुकान का नाम कम से कम 2 अक्षर का होना चाहिए' });
    if (!isValidTenDigitPhone(rawPhone)) return res.status(400).json({ error: PHONE_10_MSG });
    if (!isStrongPassword(password)) return res.status(400).json({ error: STRONG_PW_MSG });

    const phone = rawPhone;
    const shopId = `shop-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    if (pool) {
      const dup = await pool.query('SELECT id FROM shops WHERE LOWER(shop_name) = LOWER($1) OR owner_phone = $2 LIMIT 1', [shopName, phone]);
      if (dup.rows.length > 0) return res.status(409).json({ error: 'यह दुकान या मोबाइल नंबर पहले से रजिस्टर है' });
      await pool.query(
        'INSERT INTO shops (id, shop_name, owner_phone, shop_phone, shop_whatsapp, owner_password, upi_id) VALUES ($1, $2, $3, $3, $3, $4, $5)',
        [shopId, shopName, phone, password, upiId]
      );
    } else {
      const dup = memoryDb.shops.find(s => s.shop_name.toLowerCase() === shopName.toLowerCase() || s.owner_phone === phone);
      if (dup) return res.status(409).json({ error: 'यह दुकान या मोबाइल नंबर पहले से रजिस्टर है' });
      memoryDb.shops.push({ id: shopId, shop_name: shopName, owner_phone: phone, shop_phone: phone, shop_whatsapp: phone, owner_password: password, upi_id: upiId });
    }
    return res.status(201).json({ shop: { id: shopId, shopName, ownerPhone: phone, upiId } });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ error: 'रजिस्ट्रेशन में समस्या आई' });
  }
});


app.post('/api/auth/login', async (req, res) => {
  try {
    const rawPhone = String(req.body.phone ?? '').trim();
    const role = req.body.role === 'staff' ? 'staff' : 'owner';
    const password = String(req.body.password || '');

    if (!isValidTenDigitPhone(rawPhone)) return res.status(400).json({ error: PHONE_10_MSG });
    if (!password) return res.status(400).json({ error: 'कृपया पासवर्ड डालें' });

    const phone = rawPhone;

    if (role === 'owner') {
      let shopRow = null;
      if (pool) {
        const r = await pool.query('SELECT * FROM shops WHERE owner_phone = $1 LIMIT 1', [phone]);
        shopRow = r.rows[0] || null;
      } else {
        shopRow = memoryDb.shops.find(s => s.owner_phone === phone) || null;
      }
      if (!shopRow) return res.status(404).json({ error: 'मालिक खाता नहीं मिला' });
      if (shopRow.owner_password !== password) return res.status(401).json({ error: 'पासवर्ड गलत है' });

      const sessionObj = {
        role: 'owner',
        shopId: shopRow.id,
        shopName: shopRow.shop_name,
        phone: shopRow.owner_phone,
        shopPhone: shopRow.shop_phone || shopRow.owner_phone,
        shopWhatsapp: shopRow.shop_whatsapp || shopRow.shop_phone || shopRow.owner_phone,
        upiId: shopRow.upi_id || '',
        shopIconDataUrl: shopRow.shop_icon_url || '',
        qrDataUrl: shopRow.qr_data_url || '',
        userName: 'मालिक',
        permissions: { sell: true, viewStock: true, editStock: true, buy: true, viewKhata: true, addUdhar: true, collect: true, sendKhata: true, disc: true, report: true },
        loginDateKey: getTodayDateKey()
      };
      const token = await issueSessionToken(sessionObj);
      return res.json({ token, session: sessionObj });
    }

    let staffRow = null, shopRow = null;
    if (pool) {
      const sr = await pool.query('SELECT * FROM staff_members WHERE phone = $1 AND active = TRUE LIMIT 1', [phone]);
      staffRow = sr.rows[0] || null;
      if (staffRow) {
        const shr = await pool.query('SELECT * FROM shops WHERE id = $1 LIMIT 1', [staffRow.shop_id]);
        shopRow = shr.rows[0] || null;
      }
    } else {
      staffRow = memoryDb.staff_members.find(s => s.phone === phone && s.active !== false) || null;
      if (staffRow) shopRow = memoryDb.shops.find(s => s.id === staffRow.shop_id) || null;
    }

    if (!staffRow || !shopRow) return res.status(404).json({ error: 'स्टाफ खाता नहीं मिला या इनएक्टिव है' });
    if (staffRow.password !== password) return res.status(401).json({ error: 'स्टाफ पासवर्ड गलत है' });

    const sessionObj = {
      role: 'staff',
      shopId: shopRow.id,
      shopName: shopRow.shop_name,
      phone: staffRow.phone,
      shopPhone: shopRow.shop_phone || shopRow.owner_phone || '',
      shopWhatsapp: shopRow.shop_whatsapp || shopRow.shop_phone || shopRow.owner_phone || '',
      upiId: shopRow.upi_id || '',
      shopIconDataUrl: shopRow.shop_icon_url || '',
      qrDataUrl: shopRow.qr_data_url || '',
      userName: staffRow.name,
      permissions: { ...DEFAULT_PERMISSIONS, ...(staffRow.permissions || {}) },
      maxDisc: staffRow.max_disc ?? 5,
      loginDateKey: getTodayDateKey()
    };
    const token = await issueSessionToken(sessionObj);
    return res.json({ token, session: sessionObj });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'लॉगिन में समस्या आई' });
  }
});

app.patch('/api/shop', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner') return res.status(403).json({ error: 'सिर्फ मालिक सेटिंग बदल सकता है' });

    const shopName = req.body.shopName !== undefined ? String(req.body.shopName).trim() : sess.shopName;
    const upiId = req.body.upiId !== undefined ? String(req.body.upiId).trim() : (sess.upiId || '');
    const shopPhone = req.body.shopPhone !== undefined ? normalizePhone(req.body.shopPhone) : normalizePhone(sess.shopPhone || sess.phone || '');
    const shopWhatsapp = req.body.shopWhatsapp !== undefined ? normalizePhone(req.body.shopWhatsapp) : normalizePhone(sess.shopWhatsapp || shopPhone);
    const shopIconDataUrl = req.body.shopIconDataUrl !== undefined ? String(req.body.shopIconDataUrl || '') : undefined;
    const qrDataUrl = req.body.qrDataUrl !== undefined ? String(req.body.qrDataUrl || '') : undefined;

    if (shopName.length < 2) return res.status(400).json({ error: 'दुकान का नाम कम से कम 2 अक्षर का होना चाहिए' });

    if (pool) {
      const curR = await pool.query('SELECT shop_icon_url, qr_data_url FROM shops WHERE id = $1 LIMIT 1', [sess.shopId]);
      const cur = curR.rows[0] || {};
      const nextIcon = shopIconDataUrl !== undefined ? shopIconDataUrl : (cur.shop_icon_url || '');
      const nextQr = qrDataUrl !== undefined ? qrDataUrl : (cur.qr_data_url || '');

      await pool.query(
        'UPDATE shops SET shop_name = $1, upi_id = $2, shop_phone = $3, shop_whatsapp = $4, shop_icon_url = $5, qr_data_url = $6 WHERE id = $7',
        [shopName, upiId, shopPhone, shopWhatsapp, nextIcon, nextQr, sess.shopId]
      );
      return res.json({
        ok: true,
        shop: { shopName, upiId, shopPhone, shopWhatsapp, shopIconDataUrl: nextIcon, qrDataUrl: nextQr }
      });
    } else {
      const sh = memoryDb.shops.find(s => s.id === sess.shopId);
      if (sh) {
        sh.shop_name = shopName;
        sh.upi_id = upiId;
        sh.shop_phone = shopPhone;
        sh.shop_whatsapp = shopWhatsapp;
        if (shopIconDataUrl !== undefined) sh.shop_icon_url = shopIconDataUrl;
        if (qrDataUrl !== undefined) sh.qr_data_url = qrDataUrl;
      }
      return res.json({
        ok: true,
        shop: {
          shopName, upiId, shopPhone, shopWhatsapp,
          shopIconDataUrl: sh?.shop_icon_url || '',
          qrDataUrl: sh?.qr_data_url || ''
        }
      });
    }
  } catch (err) {
    console.error('Shop update error:', err);
    return res.status(500).json({ error: 'दुकान सेटिंग सेव नहीं हो पाई' });
  }
});


app.post('/api/auth/change-password', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });

    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');

    if (!currentPassword) return res.status(400).json({ error: 'वर्तमान पासवर्ड डालें' });
    if (!isStrongPassword(newPassword)) return res.status(400).json({ error: STRONG_PW_MSG });
    if (currentPassword === newPassword) return res.status(400).json({ error: 'नया पासवर्ड पुराने पासवर्ड से अलग होना चाहिए' });

    if (sess.role === 'owner') {
      if (pool) {
        const r = await pool.query('SELECT owner_password FROM shops WHERE id = $1 LIMIT 1', [sess.shopId]);
        const row = r.rows[0];
        if (!row) return res.status(404).json({ error: 'दुकान खाता नहीं मिला' });
        if (row.owner_password !== currentPassword) return res.status(401).json({ error: 'वर्तमान पासवर्ड गलत है' });
        await pool.query('UPDATE shops SET owner_password = $1 WHERE id = $2', [newPassword, sess.shopId]);
      } else {
        const sh = memoryDb.shops.find(s => s.id === sess.shopId);
        if (!sh) return res.status(404).json({ error: 'दुकान खाता नहीं मिला' });
        if (sh.owner_password !== currentPassword) return res.status(401).json({ error: 'वर्तमान पासवर्ड गलत है' });
        sh.owner_password = newPassword;
      }
      return res.json({ ok: true, message: 'पासवर्ड सफलतापूर्वक बदल गया' });
    }

    if (pool) {
      const sr = await pool.query('SELECT password FROM staff_members WHERE shop_id = $1 AND phone = $2 AND active = TRUE LIMIT 1', [sess.shopId, sess.phone]);
      const st = sr.rows[0];
      if (!st) return res.status(404).json({ error: 'स्टाफ खाता नहीं मिला' });
      if (st.password !== currentPassword) return res.status(401).json({ error: 'वर्तमान पासवर्ड गलत है' });
      await pool.query('UPDATE staff_members SET password = $1 WHERE shop_id = $2 AND phone = $3', [newPassword, sess.shopId, sess.phone]);
    } else {
      const st = memoryDb.staff_members.find(s => s.shop_id === sess.shopId && s.phone === sess.phone && s.active !== false);
      if (!st) return res.status(404).json({ error: 'स्टाफ खाता नहीं मिला' });
      if (st.password !== currentPassword) return res.status(401).json({ error: 'वर्तमान पासवर्ड गलत है' });
      st.password = newPassword;
    }
    return res.json({ ok: true, message: 'पासवर्ड सफलतापूर्वक बदल गया' });
  } catch (err) {
    console.error('Change password error:', err);
    return res.status(500).json({ error: 'पासवर्ड बदलने में समस्या आई' });
  }
});

app.post('/api/auth/staff/invite', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'सेशन समाप्त हो गया है' });
    if (sess.role !== 'owner') return res.status(403).json({ error: 'सिर्फ मालिक इनवाइट बना सकता है' });

    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone ?? '').trim();
    const permissions = { ...DEFAULT_PERMISSIONS, ...(req.body.permissions || {}) };
    if (name.length < 2 || !isValidTenDigitPhone(phone)) {
      return res.status(400).json({ error: 'स्टाफ का नाम और 10 अंकों का सही मोबाइल डालें' });
    }

    const inviteCode = `INV-${sess.shopId.slice(-5).toUpperCase()}-${phone}-${crypto.randomInt(100, 999)}`;
    if (pool) {
      await pool.query(
        'INSERT INTO staff_invites (code, shop_id, staff_name, staff_phone, permissions, used) VALUES ($1, $2, $3, $4, $5::jsonb, FALSE)',
        [inviteCode, sess.shopId, name, phone, JSON.stringify(permissions)]
      );
    } else {
      memoryDb.staff_invites.push({ code: inviteCode, shop_id: sess.shopId, staff_name: name, staff_phone: phone, permissions, used: false });
    }
    return res.status(201).json({ inviteCode });
  } catch (err) {
    console.error('Staff invite error:', err);
    return res.status(500).json({ error: 'इनवाइट कोड नहीं बन पाया' });
  }
});

app.post('/api/auth/staff/register', async (req, res) => {
  try {
    const inviteCode = String(req.body.inviteCode || '').trim();
    const password = String(req.body.password || '').trim();
    if (!inviteCode) {
      return res.status(400).json({ error: 'इनवाइट कोड डालें' });
    }
    if (!isStrongPassword(password)) {
      return res.status(400).json({ error: STRONG_PW_MSG });
    }

    if (pool) {
      const invRes = await pool.query('SELECT * FROM staff_invites WHERE code = $1 LIMIT 1', [inviteCode]);
      const inv = invRes.rows[0];
      if (!inv) return res.status(404).json({ error: 'इनवाइट कोड गलत है' });
      if (inv.used) return res.status(409).json({ error: 'यह इनवाइट कोड पहले ही इस्तेमाल हो चुका है' });

      const staffId = `staff-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      await pool.query(
        `INSERT INTO staff_members (id, shop_id, name, phone, password, permissions, active)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, TRUE)
         ON CONFLICT (shop_id, phone)
         DO UPDATE SET name = EXCLUDED.name, password = EXCLUDED.password, permissions = EXCLUDED.permissions, active = TRUE`,
        [staffId, inv.shop_id, inv.staff_name, inv.staff_phone, password, JSON.stringify(inv.permissions || DEFAULT_PERMISSIONS)]
      );
      await pool.query('UPDATE staff_invites SET used = TRUE WHERE code = $1', [inviteCode]);
      return res.status(201).json({ staff: { id: staffId, shopId: inv.shop_id, name: inv.staff_name, phone: inv.staff_phone } });
    }

    const inv = memoryDb.staff_invites.find(x => x.code === inviteCode);
    if (!inv) return res.status(404).json({ error: 'इनवाइट कोड गलत है' });
    if (inv.used) return res.status(409).json({ error: 'यह इनवाइट कोड पहले ही इस्तेमाल हो चुका है' });

    const staffId = `staff-${Date.now()}`;
    memoryDb.staff_members.push({
      id: staffId, shop_id: inv.shop_id, name: inv.staff_name, phone: inv.staff_phone,
      password, permissions: { ...DEFAULT_PERMISSIONS, ...(inv.permissions || {}) }, active: true
    });
    inv.used = true;
    return res.status(201).json({ staff: { id: staffId, shopId: inv.shop_id, name: inv.staff_name, phone: inv.staff_phone } });
  } catch (err) {
    console.error('Staff register error:', err);
    return res.status(500).json({ error: 'स्टाफ रजिस्ट्रेशन में समस्या आई' });
  }
});

app.get('/api/staff', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner') return res.status(403).json({ error: 'सिर्फ मालिक स्टाफ देख सकता है' });

    if (pool) {
      const r = await pool.query('SELECT id, name, phone, permissions, max_disc, active FROM staff_members WHERE shop_id = $1 ORDER BY joined_at DESC', [sess.shopId]);
      return res.json({
        staff: r.rows.map(s => ({
          id: s.id, name: s.name, phone: s.phone,
          perm: { ...DEFAULT_PERMISSIONS, ...(s.permissions || {}) },
          maxDisc: Number(s.max_disc ?? 5), active: s.active !== false
        }))
      });
    }
    return res.json({ staff: memoryDb.staff_members.filter(s => s.shop_id === sess.shopId) });
  } catch (err) {
    console.error('Get staff error:', err);
    return res.status(500).json({ error: 'स्टाफ सूची नहीं मिल पाई' });
  }
});

app.patch('/api/staff/:id', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner') return res.status(403).json({ error: 'सिर्फ मालिक स्टाफ अपडेट कर सकता है' });

    const staffId = String(req.params.id || '');
    const active = req.body.active !== undefined ? Boolean(req.body.active) : true;
    const permissions = req.body.permissions ? { ...DEFAULT_PERMISSIONS, ...req.body.permissions } : null;
    const maxDisc = req.body.maxDisc !== undefined ? Number(req.body.maxDisc) : null;

    if (pool) {
      const curRes = await pool.query('SELECT permissions, active, max_disc FROM staff_members WHERE id = $1 AND shop_id = $2 LIMIT 1', [staffId, sess.shopId]);
      const cur = curRes.rows[0];
      if (!cur) return res.status(404).json({ error: 'स्टाफ नहीं मिला' });
      const nextActive = req.body.active !== undefined ? active : cur.active;
      const nextPerm = permissions || cur.permissions;
      const nextDisc = maxDisc !== null && !Number.isNaN(maxDisc) ? maxDisc : cur.max_disc;
      await pool.query(
        'UPDATE staff_members SET active = $1, permissions = $2::jsonb, max_disc = $3 WHERE id = $4 AND shop_id = $5',
        [nextActive, JSON.stringify(nextPerm), nextDisc, staffId, sess.shopId]
      );
    } else {
      const st = memoryDb.staff_members.find(s => s.id === staffId && s.shop_id === sess.shopId);
      if (st) {
        if (req.body.active !== undefined) st.active = active;
        if (permissions) st.permissions = permissions;
        if (maxDisc !== null && !Number.isNaN(maxDisc)) st.max_disc = maxDisc;
      }
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Update staff error:', err);
    return res.status(500).json({ error: 'स्टाफ अपडेट नहीं हो पाया' });
  }
});

app.get('/api/sync', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });

    if (pool) {
      const [itemsR, billsR, retsR, buysR, paysR, staffR, shopR] = await Promise.all([
        pool.query('SELECT * FROM items WHERE shop_id = $1 ORDER BY created_at DESC', [sess.shopId]),
        pool.query('SELECT * FROM bills WHERE shop_id = $1 ORDER BY created_at DESC', [sess.shopId]),
        pool.query('SELECT * FROM returns_exchanges WHERE shop_id = $1 ORDER BY created_at DESC', [sess.shopId]),
        pool.query('SELECT * FROM purchases WHERE shop_id = $1 ORDER BY created_at DESC', [sess.shopId]),
        pool.query('SELECT * FROM khata_payments WHERE shop_id = $1 ORDER BY created_at DESC', [sess.shopId]),
        sess.role === 'owner'
          ? pool.query('SELECT id, name, phone, permissions, max_disc, active FROM staff_members WHERE shop_id = $1 ORDER BY joined_at DESC', [sess.shopId])
          : Promise.resolve({ rows: [] }),
        pool.query('SELECT shop_name, owner_phone, shop_phone, shop_whatsapp, upi_id, shop_icon_url, qr_data_url FROM shops WHERE id = $1 LIMIT 1', [sess.shopId])
      ]);

      return res.json({
        shop: shopR.rows[0] ? {
          shopName: shopR.rows[0].shop_name,
          shopPhone: shopR.rows[0].shop_phone || shopR.rows[0].owner_phone || '',
          shopWhatsapp: shopR.rows[0].shop_whatsapp || shopR.rows[0].shop_phone || shopR.rows[0].owner_phone || '',
          upiId: shopR.rows[0].upi_id || '',
          shopIconDataUrl: shopR.rows[0].shop_icon_url || '',
          qrDataUrl: shopR.rows[0].qr_data_url || ''
        } : null,
        items: itemsR.rows.map(r => ({
          id: r.id, name: r.name, barcode: r.barcode || '',
          price: Number(r.price || 0), cost: Number(r.cost || 0),
          stock: Number(r.stock || 0), low: Number(r.low ?? 5),
          variants: Array.isArray(r.variants) ? r.variants : []
        })),
        bills: billsR.rows.map(b => ({
          id: b.id, no: Number(b.bill_no), date: new Date(b.created_at).getTime(),
          lines: Array.isArray(b.lines) ? b.lines : [],
          sub: Number(b.sub_total || 0), disc: Number(b.discount || 0),
          total: Number(b.total || 0), paid: Number(b.paid || 0),
          name: b.customer_name || '', phone: b.customer_phone || '',
          mode: b.payment_mode || 'नकद', by: b.created_by || 'मालिक'
        })),
        returns: retsR.rows.map(r => ({
          id: r.id, no: r.return_no, origBillNo: Number(r.orig_bill_no),
          date: new Date(r.created_at).getTime(),
          name: r.customer_name || '', phone: r.customer_phone || '',
          reason: r.reason || '',
          returnedLines: Array.isArray(r.returned_lines) ? r.returned_lines : [],
          exchangeLines: Array.isArray(r.exchange_lines) ? r.exchange_lines : [],
          retCredit: Number(r.ret_credit || 0), exTotal: Number(r.ex_total || 0),
          netDiff: Number(r.net_diff || 0)
        })),
        buys: buysR.rows.map(p => ({
          id: p.id, item: p.item_id, name: p.item_name, varLabel: p.var_label || '',
          qty: Number(p.qty || 0), cost: Number(p.cost || 0),
          sup: p.agency_name || '', contactName: p.contact_person || '',
          contactPhone: p.contact_phone || '', date: new Date(p.created_at).getTime()
        })),
        pays: paysR.rows.map(k => ({
          id: k.id, key: k.party_key, amount: Number(k.amount || 0),
          date: new Date(k.created_at).getTime()
        })),
        staff: staffR.rows.map(s => ({
          id: s.id, name: s.name, phone: s.phone,
          perm: { ...DEFAULT_PERMISSIONS, ...(s.permissions || {}) },
          maxDisc: Number(s.max_disc ?? 5), active: s.active !== false
        }))
      });
    }

    return res.json({
      shop: null,
      items: memoryDb.items.filter(i => i.shop_id === sess.shopId),
      bills: memoryDb.bills.filter(b => b.shop_id === sess.shopId),
      returns: memoryDb.returns.filter(r => r.shop_id === sess.shopId),
      buys: memoryDb.buys.filter(p => p.shop_id === sess.shopId),
      pays: memoryDb.pays.filter(k => k.shop_id === sess.shopId),
      staff: sess.role === 'owner' ? memoryDb.staff_members.filter(s => s.shop_id === sess.shopId) : []
    });
  } catch (err) {
    console.error('Sync error:', err);
    return res.status(500).json({ error: 'सिंक में समस्या आई' });
  }
});

app.post('/api/items', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner' && !sess.permissions?.editStock) return res.status(403).json({ error: 'अनुमति नहीं है' });

    const id = String(req.body.id || `item-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`);
    const name = String(req.body.name || '').trim();
    const barcode = String(req.body.barcode || '').trim();
    const price = Number(req.body.price ?? req.body.selling_price ?? 0);
    const cost = Number(req.body.cost ?? 0);
    const stock = Number(req.body.stock ?? 0);
    const low = Number(req.body.low ?? 5);
    const variants = Array.isArray(req.body.variants) ? req.body.variants : [];
    if (!name) return res.status(400).json({ error: 'आइटम का नाम ज़रूरी है' });

    if (pool) {
      const r = await pool.query(
        `INSERT INTO items (id, shop_id, name, barcode, price, cost, stock, low, variants)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name, barcode = EXCLUDED.barcode, price = EXCLUDED.price,
           cost = EXCLUDED.cost, stock = EXCLUDED.stock, low = EXCLUDED.low, variants = EXCLUDED.variants
         RETURNING *`,
        [id, sess.shopId, name, barcode, price, cost, stock, low, JSON.stringify(variants)]
      );
      return res.status(201).json({ item: r.rows[0] });
    }

    const item = { id, shop_id: sess.shopId, name, barcode, price, cost, stock, low, variants };
    const idx = memoryDb.items.findIndex(x => x.id === id);
    if (idx >= 0) memoryDb.items[idx] = item; else memoryDb.items.unshift(item);
    return res.status(201).json({ item });
  } catch (err) {
    console.error('Save item error:', err);
    return res.status(500).json({ error: 'आइटम सेव नहीं हो पाया' });
  }
});


app.patch('/api/items/:id', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner' && !sess.permissions?.editStock) return res.status(403).json({ error: 'अनुमति नहीं है' });

    const itemId = String(req.params.id || '');
    const supplierAgency = req.body.supplierAgency !== undefined ? String(req.body.supplierAgency).trim() : undefined;
    const supplierPerson = req.body.supplierPerson !== undefined ? String(req.body.supplierPerson).trim() : undefined;
    const supplierPhone = req.body.supplierPhone !== undefined ? normalizePhone(req.body.supplierPhone) : undefined;
    const expiryDate = req.body.expiryDate !== undefined ? String(req.body.expiryDate).trim() : undefined;

    if (pool) {
      const curRes = await pool.query('SELECT * FROM items WHERE id = $1 AND shop_id = $2 LIMIT 1', [itemId, sess.shopId]);
      const cur = curRes.rows[0];
      if (!cur) return res.status(404).json({ error: 'आइटम नहीं मिला' });

      const nextAg = supplierAgency !== undefined ? supplierAgency : (cur.supplier_agency || '');
      const nextPerson = supplierPerson !== undefined ? supplierPerson : (cur.supplier_person || '');
      const nextPhone = supplierPhone !== undefined ? supplierPhone : (cur.supplier_phone || '');
      const nextExp = expiryDate !== undefined ? expiryDate : (cur.expiry_date || '');

      await pool.query(
        'UPDATE items SET supplier_agency = $1, supplier_person = $2, supplier_phone = $3, expiry_date = $4 WHERE id = $5 AND shop_id = $6',
        [nextAg, nextPerson, nextPhone, nextExp, itemId, sess.shopId]
      );
      return res.json({ ok: true, id: itemId, supplierAgency: nextAg, supplierPerson: nextPerson, supplierPhone: nextPhone, expiryDate: nextExp });
    }

    const it = memoryDb.items.find(x => x.id === itemId && x.shop_id === sess.shopId);
    if (!it) return res.status(404).json({ error: 'आइटम नहीं मिला' });
    if (supplierAgency !== undefined) it.supplierAgency = supplierAgency;
    if (supplierPerson !== undefined) it.supplierPerson = supplierPerson;
    if (supplierPhone !== undefined) it.supplierPhone = supplierPhone;
    if (expiryDate !== undefined) it.expiryDate = expiryDate;
    return res.json({ ok: true, item: it });
  } catch (err) {
    console.error('Patch item error:', err);
    return res.status(500).json({ error: 'आइटम अपडेट नहीं हो पाया' });
  }
});

app.delete('/api/items/:id', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner' && !sess.permissions?.editStock) return res.status(403).json({ error: 'अनुमति नहीं है' });

    const itemId = String(req.params.id || '');
    if (pool) await pool.query('DELETE FROM items WHERE id = $1 AND shop_id = $2', [itemId, sess.shopId]);
    else memoryDb.items = memoryDb.items.filter(x => !(x.id === itemId && x.shop_id === sess.shopId));
    return res.json({ ok: true });
  } catch (err) {
    console.error('Delete item error:', err);
    return res.status(500).json({ error: 'आइटम डिलीट नहीं हो पाया' });
  }
});

app.post('/api/bills', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner' && !sess.permissions?.sell) return res.status(403).json({ error: 'अनुमति नहीं है' });

    const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
    const subTotal = Number(req.body.sub ?? req.body.sub_total ?? 0);
    const discount = Number(req.body.disc ?? req.body.discount ?? 0);
    const total = Number(req.body.total ?? Math.max(0, subTotal - discount));
    const paid = Number(req.body.paid ?? total);
    const customerName = String(req.body.name ?? req.body.customer_name ?? '').trim();
    const customerPhone = String(req.body.phone ?? req.body.customer_phone ?? '').trim();
    const paymentMode = String(req.body.mode ?? req.body.payment_mode ?? 'नकद').trim();
    const billId = String(req.body.id || `bill-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`);

    if (pool) {
      const exists = await pool.query('SELECT id, bill_no FROM bills WHERE id = $1 AND shop_id = $2 LIMIT 1', [billId, sess.shopId]);
      if (exists.rows.length > 0) return res.status(200).json({ bill: exists.rows[0], billNo: exists.rows[0].bill_no });

      const maxRes = await pool.query('SELECT COALESCE(MAX(bill_no), 0)::int AS max_no FROM bills WHERE shop_id = $1', [sess.shopId]);
      const billNo = Number(req.body.no) || ((maxRes.rows[0]?.max_no || 0) + 1);
      const ins = await pool.query(
        `INSERT INTO bills (id, shop_id, bill_no, customer_name, customer_phone, payment_mode, created_by, lines, sub_total, discount, total, paid)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12) RETURNING *`,
        [billId, sess.shopId, billNo, customerName, customerPhone, paymentMode, sess.userName || 'मालिक', JSON.stringify(lines), subTotal, discount, total, paid]
      );
      for (const line of lines) {
        if (line?.id && Number(line?.qty) > 0) {
          await pool.query('UPDATE items SET stock = GREATEST(0, stock - $1) WHERE id = $2 AND shop_id = $3', [Number(line.qty), line.id, sess.shopId]);
        }
      }
      return res.status(201).json({ bill: ins.rows[0], billNo });
    }

    const billNo = Number(req.body.no) || (memoryDb.bills.filter(b => b.shop_id === sess.shopId).length + 1);
    const bill = { id: billId, shop_id: sess.shopId, no: billNo, date: Date.now(), name: customerName, phone: customerPhone, mode: paymentMode, by: sess.userName || 'मालिक', lines, sub: subTotal, disc: discount, total, paid };
    memoryDb.bills.unshift(bill);
    return res.status(201).json({ bill, billNo });
  } catch (err) {
    console.error('Save bill error:', err);
    return res.status(500).json({ error: 'बिल सेव नहीं हो पाया' });
  }
});

app.post('/api/returns', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });

    const slipId = String(req.body.id || `ret-${Date.now()}`);
    const returnNo = String(req.body.no || `RET-${Date.now().toString().slice(-4)}`);
    const origBillNo = Number(req.body.origBillNo || 0);
    const customerName = String(req.body.name || '').trim();
    const customerPhone = String(req.body.phone || '').trim();
    const reason = String(req.body.reason || '').trim();
    const returnedLines = Array.isArray(req.body.returnedLines) ? req.body.returnedLines : [];
    const exchangeLines = Array.isArray(req.body.exchangeLines) ? req.body.exchangeLines : [];
    const retCredit = Number(req.body.retCredit || 0);
    const exTotal = Number(req.body.exTotal || 0);
    const netDiff = Number(req.body.netDiff || 0);

    if (pool) {
      await pool.query(
        `INSERT INTO returns_exchanges (id, shop_id, return_no, orig_bill_no, customer_name, customer_phone, reason, returned_lines, exchange_lines, ret_credit, ex_total, net_diff)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12)
         ON CONFLICT (id) DO NOTHING`,
        [slipId, sess.shopId, returnNo, origBillNo, customerName, customerPhone, reason, JSON.stringify(returnedLines), JSON.stringify(exchangeLines), retCredit, exTotal, netDiff]
      );
      for (const l of returnedLines) {
        if (l?.id && Number(l?.qty) > 0) await pool.query('UPDATE items SET stock = stock + $1 WHERE id = $2 AND shop_id = $3', [Number(l.qty), l.id, sess.shopId]);
      }
      for (const ex of exchangeLines) {
        if (ex?.id && Number(ex?.qty) > 0) await pool.query('UPDATE items SET stock = GREATEST(0, stock - $1) WHERE id = $2 AND shop_id = $3', [Number(ex.qty), ex.id, sess.shopId]);
      }
    } else {
      memoryDb.returns.unshift({ id: slipId, shop_id: sess.shopId, no: returnNo, origBillNo, date: Date.now(), name: customerName, phone: customerPhone, reason, returnedLines, exchangeLines, retCredit, exTotal, netDiff });
    }
    return res.status(201).json({ ok: true, id: slipId });
  } catch (err) {
    console.error('Return save error:', err);
    return res.status(500).json({ error: 'रिटर्न स्लिप सेव नहीं हो पाई' });
  }
});

app.post('/api/purchases', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner' && !sess.permissions?.buy) return res.status(403).json({ error: 'अनुमति नहीं है' });

    const id = String(req.body.id || `buy-${Date.now()}`);
    const itemId = req.body.item || null;
    const itemName = String(req.body.name || '').trim();
    const varLabel = String(req.body.varLabel || '').trim();
    const qty = Number(req.body.qty || 0);
    const cost = Number(req.body.cost || 0);
    const sup = String(req.body.sup || '').trim();
    const contactName = String(req.body.contactName || '').trim();
    const contactPhone = String(req.body.contactPhone || '').trim();

    if (pool) {
      await pool.query(
        `INSERT INTO purchases (id, shop_id, item_id, item_name, var_label, qty, cost, agency_name, contact_person, contact_phone)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO NOTHING`,
        [id, sess.shopId, itemId, itemName, varLabel, qty, cost, sup, contactName, contactPhone]
      );
      if (itemId && qty > 0) {
        await pool.query('UPDATE items SET stock = stock + $1, cost = CASE WHEN $2 > 0 THEN $2 ELSE cost END WHERE id = $3 AND shop_id = $4', [qty, cost, itemId, sess.shopId]);
      }
    } else {
      memoryDb.buys.unshift({ id, shop_id: sess.shopId, item: itemId, name: itemName, varLabel, qty, cost, sup, contactName, contactPhone, date: Date.now() });
    }
    return res.status(201).json({ ok: true, id });
  } catch (err) {
    console.error('Purchase save error:', err);
    return res.status(500).json({ error: 'खरीद सेव नहीं हो पाई' });
  }
});

app.post('/api/khata/settle', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner' && !sess.permissions?.collect) return res.status(403).json({ error: 'अनुमति नहीं है' });

    const partyKey = String(req.body.key || '').trim();
    const amount = Number(req.body.amount || 0);
    const billIds = Array.isArray(req.body.billIds) ? req.body.billIds : [];
    const payId = String(req.body.id || `pay-${Date.now()}`);

    if (pool) {
      if (billIds.length > 0) {
        await pool.query('UPDATE bills SET paid = total WHERE shop_id = $1 AND id = ANY($2::text[])', [sess.shopId, billIds]);
      }
      await pool.query(
        'INSERT INTO khata_payments (id, shop_id, party_key, amount) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
        [payId, sess.shopId, partyKey, amount]
      );
    } else {
      memoryDb.pays.unshift({ id: payId, shop_id: sess.shopId, key: partyKey, amount, date: Date.now() });
    }
    return res.status(201).json({ ok: true, id: payId });
  } catch (err) {
    console.error('Khata settle error:', err);
    return res.status(500).json({ error: 'उधारी चुकता करने में समस्या आई' });
  }
});

app.post('/api/sync/push', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });

    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const bills = Array.isArray(req.body.bills) ? req.body.bills : [];
    const returns = Array.isArray(req.body.returns) ? req.body.returns : [];
    const buys = Array.isArray(req.body.buys) ? req.body.buys : [];
    const pays = Array.isArray(req.body.pays) ? req.body.pays : [];

    if (pool) {
      for (const it of items) {
        if (!it?.id || !it?.name) continue;
        await pool.query(
          `INSERT INTO items (id, shop_id, name, barcode, price, cost, stock, low, variants)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name, barcode = EXCLUDED.barcode, price = EXCLUDED.price,
             cost = EXCLUDED.cost, stock = EXCLUDED.stock, low = EXCLUDED.low, variants = EXCLUDED.variants`,
          [String(it.id), sess.shopId, String(it.name), String(it.barcode || ''), Number(it.price || 0), Number(it.cost || 0), Number(it.stock || 0), Number(it.low ?? 5), JSON.stringify(Array.isArray(it.variants) ? it.variants : [])]
        );
      }
      for (const b of bills) {
        if (!b?.id) continue;
        await pool.query(
          `INSERT INTO bills (id, shop_id, bill_no, customer_name, customer_phone, payment_mode, created_by, lines, sub_total, discount, total, paid)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)
           ON CONFLICT (id) DO NOTHING`,
          [String(b.id), sess.shopId, Number(b.no || 1), String(b.name || ''), String(b.phone || ''), String(b.mode || 'नकद'), String(b.by || sess.userName || 'मालिक'), JSON.stringify(Array.isArray(b.lines) ? b.lines : []), Number(b.sub || 0), Number(b.disc || 0), Number(b.total || 0), Number(b.paid || 0)]
        );
      }
      for (const r of returns) {
        if (!r?.id) continue;
        await pool.query(
          `INSERT INTO returns_exchanges (id, shop_id, return_no, orig_bill_no, customer_name, customer_phone, reason, returned_lines, exchange_lines, ret_credit, ex_total, net_diff)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12)
           ON CONFLICT (id) DO NOTHING`,
          [String(r.id), sess.shopId, String(r.no || 'RET-1'), Number(r.origBillNo || 0), String(r.name || ''), String(r.phone || ''), String(r.reason || ''), JSON.stringify(Array.isArray(r.returnedLines) ? r.returnedLines : []), JSON.stringify(Array.isArray(r.exchangeLines) ? r.exchangeLines : []), Number(r.retCredit || 0), Number(r.exTotal || 0), Number(r.netDiff || 0)]
        );
      }
      for (const p of buys) {
        if (!p?.id) continue;
        await pool.query(
          `INSERT INTO purchases (id, shop_id, item_id, item_name, var_label, qty, cost, agency_name, contact_person, contact_phone)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (id) DO NOTHING`,
          [String(p.id), sess.shopId, p.item || null, String(p.name || ''), String(p.varLabel || ''), Number(p.qty || 0), Number(p.cost || 0), String(p.sup || ''), String(p.contactName || ''), String(p.contactPhone || '')]
        );
      }
      for (const k of pays) {
        if (!k?.id) continue;
        await pool.query(
          'INSERT INTO khata_payments (id, shop_id, party_key, amount) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
          [String(k.id), sess.shopId, String(k.key || ''), Number(k.amount || 0)]
        );
      }
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('Sync push error:', err);
    return res.status(500).json({ error: 'ऑफ़लाइन सिंक पुश में समस्या आई' });
  }
});

initDatabase().then(() => {
  


app.listen(PORT, () => console.log(`Meri Dukaan Backend running on ${PORT}`));
}).catch((err) => {
  console.error('DB init error:', err);
  
// === MERI DUKAAN POS SYNC ROUTE START ===
try {
  const cors = require("cors");
  if (typeof app !== "undefined" && app && typeof app.use === "function") {
    app.use(cors({ origin: true, credentials: true }));
  }
} catch (_) {}

if (typeof app !== "undefined" && app && typeof app.use === "function") {
}
// === MERI DUKAAN POS SYNC ROUTE END ===

app.listen(PORT, () => console.log(`Meri Dukaan Backend running on ${PORT} (fallback)`));
});

// === MERI DUKAAN POS SYNC ROUTE START ===
import posSyncRouter from "./routes/posSync.mjs";
try {
  const { default: corsPkg } = await import("cors");
  if (typeof app !== "undefined" && app && typeof app.use === "function") {
    app.use(corsPkg({ origin: true, credentials: true }));
  }
} catch (_) {}

if (typeof app !== "undefined" && app && typeof app.use === "function") {
  app.use("/api", posSyncRouter);
}
// === MERI DUKAAN POS SYNC ROUTE END ===


