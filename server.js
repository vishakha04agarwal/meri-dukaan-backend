import express from 'express';
import cors from 'cors';
import pg from 'pg';
import crypto from 'crypto';

const { Pool } = pg;

const app = express();
const PORT = Number(process.env.PORT || 10000);
const DATABASE_URL = process.env.DATABASE_URL || '';

const pool = DATABASE_URL
  ? new Pool({
      connectionString: DATABASE_URL,
      ssl: { rejectUnauthorized: false }
    })
  : null;

const memoryDb = {
  shops: [],
  staff_members: [],
  staff_invites: [],
  items: [],
  bills: [],
  otps: new Map(),
  tokens: new Map()
};

const DEFAULT_PERMISSIONS = {
  canBill: true,
  canViewItems: true,
  canManageItems: false,
  canViewSummary: false,
  canManageStaff: false
};

const DEFAULT_ITEMS = [
  { id: 'item-necklace', name: 'Necklace', selling_price: 1499, stock: 18 },
  { id: 'item-bangles', name: 'Designer Bangles', selling_price: 799, stock: 24 },
  { id: 'item-earrings', name: 'Jhumka Earrings', selling_price: 549, stock: 30 },
  { id: 'item-giftbox', name: 'Bridal Gift Box', selling_price: 999, stock: 12 }
];

app.use(cors());
app.use(express.json({ limit: '2mb' }));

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
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS staff_members (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      password TEXT NOT NULL,
      permissions JSONB NOT NULL DEFAULT '{"canBill":true,"canViewItems":true,"canManageItems":false,"canViewSummary":false,"canManageStaff":false}'::jsonb,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (shop_id, phone)
    );

    CREATE TABLE IF NOT EXISTS staff_invites (
      code TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      staff_name TEXT NOT NULL,
      staff_phone TEXT NOT NULL,
      permissions JSONB NOT NULL DEFAULT '{"canBill":true,"canViewItems":true,"canManageItems":false,"canViewSummary":false,"canManageStaff":false}'::jsonb,
      used BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      selling_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
      stock INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS bills (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      bill_no INTEGER NOT NULL DEFAULT 1,
      customer_name TEXT NOT NULL DEFAULT 'Walk-in Customer',
      customer_phone TEXT NOT NULL DEFAULT '',
      payment_mode TEXT NOT NULL DEFAULT 'Cash',
      created_by TEXT NOT NULL DEFAULT 'Owner',
      lines JSONB NOT NULL DEFAULT '[]'::jsonb,
      sub_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
      discount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      total NUMERIC(12, 2) NOT NULL DEFAULT 0,
      paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function seedDefaultItemsForShop(shopId) {
  if (pool) {
    const existing = await pool.query('SELECT COUNT(*)::int AS cnt FROM items WHERE shop_id = $1', [shopId]);
    if ((existing.rows[0]?.cnt || 0) === 0) {
      for (let i = 0; i < DEFAULT_ITEMS.length; i++) {
        const it = DEFAULT_ITEMS[i];
        await pool.query(
          'INSERT INTO items (id, shop_id, name, selling_price, stock) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
          [`${it.id}-${shopId.slice(-5)}-${i}`, shopId, it.name, it.selling_price, it.stock]
        );
      }
    }
  } else {
    if (!memoryDb.items.some((x) => x.shop_id === shopId)) {
      DEFAULT_ITEMS.forEach((it, i) => {
        memoryDb.items.push({
          id: `${it.id}-${shopId.slice(-5)}-${i}`,
          shop_id: shopId,
          name: it.name,
          selling_price: it.selling_price,
          stock: it.stock
        });
      });
    }
  }
}

function issueSessionToken(sessionPayload) {
  const token = crypto.randomBytes(24).toString('hex');
  memoryDb.tokens.set(token, sessionPayload);
  return token;
}

async function resolveSessionFromReq(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return null;
  const sess = memoryDb.tokens.get(token);
  if (!sess) return null;
  if (sess.loginDateKey !== getTodayDateKey()) {
    memoryDb.tokens.delete(token);
    return null;
  }
  return sess;
}

app.get('/api/health', async (_req, res) => {
  let dbConnected = false;
  if (pool) {
    try {
      await pool.query('SELECT 1');
      dbConnected = true;
    } catch {
      dbConnected = false;
    }
  }
  res.json({
    status: 'ok',
    dbConnected,
    mode: pool ? 'postgresql' : 'memory'
  });
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const shopName = String(req.body.shop_name || req.body.shopName || '').trim();
    const phone = normalizePhone(req.body.phone);
    const password = String(req.body.password || '').trim();

    if (!shopName) {
      return res.status(400).json({ error: 'Shop name is required' });
    }
    if (phone.length !== 10) {
      return res.status(400).json({ error: 'Valid 10-digit phone is required' });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters' });
    }

    if (pool) {
      const dup = await pool.query(
        'SELECT id FROM shops WHERE LOWER(shop_name) = LOWER($1) OR owner_phone = $2 LIMIT 1',
        [shopName, phone]
      );
      if (dup.rows.length > 0) {
        return res.status(409).json({ error: 'Shop name or mobile number already registered' });
      }

      const shopId = `shop-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      await pool.query(
        'INSERT INTO shops (id, shop_name, owner_phone, owner_password) VALUES ($1, $2, $3, $4)',
        [shopId, shopName, phone, password]
      );
      await seedDefaultItemsForShop(shopId);

      return res.status(201).json({
        shop: { id: shopId, shopName, ownerPhone: phone }
      });
    } else {
      const dup = memoryDb.shops.find(
        (s) => s.shop_name.toLowerCase() === shopName.toLowerCase() || s.owner_phone === phone
      );
      if (dup) {
        return res.status(409).json({ error: 'Shop name or mobile number already registered' });
      }
      const shopId = `shop-${Date.now()}`;
      const record = { id: shopId, shop_name: shopName, owner_phone: phone, owner_password: password };
      memoryDb.shops.push(record);
      await seedDefaultItemsForShop(shopId);

      return res.status(201).json({
        shop: { id: shopId, shopName, ownerPhone: phone }
      });
    }
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Failed to register shop' });
  }
});

app.post('/api/auth/otp', async (req, res) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const role = req.body.role === 'staff' ? 'staff' : 'owner';

    if (phone.length !== 10) {
      return res.status(400).json({ error: 'Valid 10-digit phone is required' });
    }

    if (role === 'owner') {
      if (pool) {
        const found = await pool.query('SELECT id FROM shops WHERE owner_phone = $1 LIMIT 1', [phone]);
        if (found.rows.length === 0) {
          return res.status(404).json({ error: 'Owner mobile number not registered' });
        }
      } else {
        const found = memoryDb.shops.find((s) => s.owner_phone === phone);
        if (!found) {
          return res.status(404).json({ error: 'Owner mobile number not registered' });
        }
      }
    } else {
      if (pool) {
        const found = await pool.query(
          'SELECT id FROM staff_members WHERE phone = $1 AND active = TRUE LIMIT 1',
          [phone]
        );
        if (found.rows.length === 0) {
          return res.status(404).json({ error: 'Active staff mobile number not found' });
        }
      } else {
        const found = memoryDb.staff_members.find((s) => s.phone === phone && s.active !== false);
        if (!found) {
          return res.status(404).json({ error: 'Active staff mobile number not found' });
        }
      }
    }

    const otp = String(Math.floor(100000 + Math.random() * 900000));
    memoryDb.otps.set(`${role}:${phone}`, {
      otp,
      expiresAt: Date.now() + 5 * 60 * 1000
    });

    return res.json({ ok: true, otp });
  } catch (err) {
    console.error('OTP error:', err);
    return res.status(500).json({ error: 'Failed to generate OTP' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const role = req.body.role === 'staff' ? 'staff' : 'owner';
    const method = req.body.method === 'otp' ? 'otp' : 'password';
    const password = String(req.body.password || '');
    const otp = String(req.body.otp || '').trim();

    if (phone.length !== 10) {
      return res.status(400).json({ error: 'Valid 10-digit phone is required' });
    }

    if (method === 'otp') {
      const otpEntry = memoryDb.otps.get(`${role}:${phone}`);
      if (!otpEntry || Date.now() > otpEntry.expiresAt || otpEntry.otp !== otp) {
        return res.status(401).json({ error: 'Invalid or expired OTP' });
      }
      memoryDb.otps.delete(`${role}:${phone}`);
    }

    if (role === 'owner') {
      let shopRow = null;
      if (pool) {
        const r = await pool.query('SELECT * FROM shops WHERE owner_phone = $1 LIMIT 1', [phone]);
        shopRow = r.rows[0] || null;
      } else {
        shopRow = memoryDb.shops.find((s) => s.owner_phone === phone) || null;
      }

      if (!shopRow) {
        return res.status(404).json({ error: 'Invalid credentials or unregistered mobile number' });
      }

      if (method === 'password' && shopRow.owner_password !== password) {
        return res.status(401).json({ error: 'Invalid password' });
      }

      await seedDefaultItemsForShop(shopRow.id);

      const sessionObj = {
        role: 'owner',
        shopId: shopRow.id,
        shopName: shopRow.shop_name,
        phone: shopRow.owner_phone,
        userName: 'Owner',
        permissions: {
          canBill: true,
          canViewItems: true,
          canManageItems: true,
          canViewSummary: true,
          canManageStaff: true
        },
        loginDateKey: getTodayDateKey(),
        loginAt: new Date().toLocaleString('en-IN')
      };

      const token = issueSessionToken(sessionObj);
      return res.json({ token, session: sessionObj });
    } else {
      let staffRow = null;
      let shopRow = null;

      if (pool) {
        const sr = await pool.query(
          'SELECT * FROM staff_members WHERE phone = $1 AND active = TRUE LIMIT 1',
          [phone]
        );
        staffRow = sr.rows[0] || null;
        if (staffRow) {
          const shr = await pool.query('SELECT * FROM shops WHERE id = $1 LIMIT 1', [staffRow.shop_id]);
          shopRow = shr.rows[0] || null;
        }
      } else {
        staffRow = memoryDb.staff_members.find((s) => s.phone === phone && s.active !== false) || null;
        if (staffRow) {
          shopRow = memoryDb.shops.find((s) => s.id === staffRow.shop_id) || null;
        }
      }

      if (!staffRow || !shopRow) {
        return res.status(404).json({ error: 'Invalid staff credentials' });
      }

      if (method === 'password' && staffRow.password !== password) {
        return res.status(401).json({ error: 'Invalid staff password' });
      }

      const sessionObj = {
        role: 'staff',
        shopId: shopRow.id,
        shopName: shopRow.shop_name,
        phone: staffRow.phone,
        userName: staffRow.name,
        permissions: { ...DEFAULT_PERMISSIONS, ...(staffRow.permissions || {}) },
        loginDateKey: getTodayDateKey(),
        loginAt: new Date().toLocaleString('en-IN')
      };

      const token = issueSessionToken(sessionObj);
      return res.json({ token, session: sessionObj });
    }
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/auth/staff/invite', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) {
      return res.status(401).json({ error: 'Unauthorized session' });
    }
    if (sess.role !== 'owner' && !sess.permissions?.canManageStaff) {
      return res.status(403).json({ error: 'Permission denied' });
    }

    const name = String(req.body.name || '').trim();
    const phone = normalizePhone(req.body.phone);
    const permissions = { ...DEFAULT_PERMISSIONS, ...(req.body.permissions || {}) };

    if (!name || phone.length !== 10) {
      return res.status(400).json({ error: 'Staff name and 10-digit phone are required' });
    }

    const inviteCode = `INV-${sess.shopId.slice(-5).toUpperCase()}-${phone}-${crypto.randomInt(100, 999)}`;

    if (pool) {
      await pool.query(
        'INSERT INTO staff_invites (code, shop_id, staff_name, staff_phone, permissions, used) VALUES ($1, $2, $3, $4, $5::jsonb, FALSE)',
        [inviteCode, sess.shopId, name, phone, JSON.stringify(permissions)]
      );
    } else {
      memoryDb.staff_invites.push({
        code: inviteCode,
        shop_id: sess.shopId,
        staff_name: name,
        staff_phone: phone,
        permissions,
        used: false
      });
    }

    return res.status(201).json({ inviteCode });
  } catch (err) {
    console.error('Staff invite error:', err);
    return res.status(500).json({ error: 'Failed to create staff invite' });
  }
});

app.post('/api/auth/staff/register', async (req, res) => {
  try {
    const inviteCode = String(req.body.inviteCode || '').trim();
    const password = String(req.body.password || '').trim();

    if (!inviteCode || password.length < 4) {
      return res.status(400).json({ error: 'Valid invite code and password (min 4 chars) are required' });
    }

    if (pool) {
      const invRes = await pool.query('SELECT * FROM staff_invites WHERE code = $1 LIMIT 1', [inviteCode]);
      const inv = invRes.rows[0];
      if (!inv) {
        return res.status(404).json({ error: 'Invalid invite code' });
      }
      if (inv.used) {
        return res.status(409).json({ error: 'Invite code already used' });
      }

      const staffId = `staff-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      await pool.query(
        `INSERT INTO staff_members (id, shop_id, name, phone, password, permissions, active)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, TRUE)
         ON CONFLICT (shop_id, phone)
         DO UPDATE SET name = EXCLUDED.name, password = EXCLUDED.password, permissions = EXCLUDED.permissions, active = TRUE`,
        [staffId, inv.shop_id, inv.staff_name, inv.staff_phone, password, JSON.stringify(inv.permissions || DEFAULT_PERMISSIONS)]
      );
      await pool.query('UPDATE staff_invites SET used = TRUE WHERE code = $1', [inviteCode]);

      return res.status(201).json({
        staff: {
          id: staffId,
          shopId: inv.shop_id,
          name: inv.staff_name,
          phone: inv.staff_phone
        }
      });
    } else {
      const inv = memoryDb.staff_invites.find((x) => x.code === inviteCode);
      if (!inv) {
        return res.status(404).json({ error: 'Invalid invite code' });
      }
      if (inv.used) {
        return res.status(409).json({ error: 'Invite code already used' });
      }

      const staffId = `staff-${Date.now()}`;
      memoryDb.staff_members.push({
        id: staffId,
        shop_id: inv.shop_id,
        name: inv.staff_name,
        phone: inv.staff_phone,
        password,
        permissions: { ...DEFAULT_PERMISSIONS, ...(inv.permissions || {}) },
        active: true
      });
      inv.used = true;

      return res.status(201).json({
        staff: {
          id: staffId,
          shopId: inv.shop_id,
          name: inv.staff_name,
          phone: inv.staff_phone
        }
      });
    }
  } catch (err) {
    console.error('Staff register error:', err);
    return res.status(500).json({ error: 'Failed to complete staff registration' });
  }
});

app.get('/api/items', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });

    if (pool) {
      const r = await pool.query('SELECT * FROM items WHERE shop_id = $1 ORDER BY created_at DESC', [sess.shopId]);
      return res.json({ items: r.rows });
    }
    return res.json({ items: memoryDb.items.filter((i) => i.shop_id === sess.shopId) });
  } catch (err) {
    console.error('Get items error:', err);
    return res.status(500).json({ error: 'Failed to load items' });
  }
});

app.post('/api/items', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner' && !sess.permissions?.canManageItems) {
      return res.status(403).json({ error: 'Permission denied' });
    }

    const name = String(req.body.name || '').trim();
    const sellingPrice = Number(req.body.selling_price ?? req.body.price ?? 0);
    const stock = Number(req.body.stock ?? 0);

    if (!name || sellingPrice <= 0) {
      return res.status(400).json({ error: 'Valid name and price are required' });
    }

    const id = `item-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    if (pool) {
      const r = await pool.query(
        'INSERT INTO items (id, shop_id, name, selling_price, stock) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [id, sess.shopId, name, sellingPrice, stock]
      );
      return res.status(201).json({ item: r.rows[0] });
    } else {
      const item = { id, shop_id: sess.shopId, name, selling_price: sellingPrice, stock };
      memoryDb.items.unshift(item);
      return res.status(201).json({ item });
    }
  } catch (err) {
    console.error('Add item error:', err);
    return res.status(500).json({ error: 'Failed to add item' });
  }
});

app.post('/api/bills', async (req, res) => {
  try {
    const sess = await resolveSessionFromReq(req);
    if (!sess) return res.status(401).json({ error: 'Unauthorized' });
    if (sess.role !== 'owner' && !sess.permissions?.canBill) {
      return res.status(403).json({ error: 'Permission denied' });
    }

    const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
    const subTotal = Number(req.body.sub_total ?? 0);
    const discount = Number(req.body.discount ?? 0);
    const total = Number(req.body.total ?? Math.max(0, subTotal - discount));
    const paid = Number(req.body.paid ?? total);
    const customerName = String(req.body.customer_name || 'Walk-in Customer').trim();
    const customerPhone = String(req.body.customer_phone || '').trim();
    const paymentMode = String(req.body.payment_mode || 'Cash').trim();

    const billId = `bill-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

    if (pool) {
      const cntRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM bills WHERE shop_id = $1', [sess.shopId]);
      const billNo = (cntRes.rows[0]?.cnt || 0) + 1;

      const ins = await pool.query(
        `INSERT INTO bills (id, shop_id, bill_no, customer_name, customer_phone, payment_mode, created_by, lines, sub_total, discount, total, paid)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)
         RETURNING *`,
        [
          billId,
          sess.shopId,
          billNo,
          customerName,
          customerPhone,
          paymentMode,
          `${sess.userName} (${sess.role})`,
          JSON.stringify(lines),
          subTotal,
          discount,
          total,
          paid
        ]
      );

      for (const line of lines) {
        if (line?.itemId && Number(line?.qty) > 0) {
          await pool.query(
            'UPDATE items SET stock = GREATEST(0, stock - $1) WHERE id = $2 AND shop_id = $3',
            [Number(line.qty), line.itemId, sess.shopId]
          );
        }
      }

      return res.status(201).json({ bill: ins.rows[0] });
    } else {
      const billNo = memoryDb.bills.filter((b) => b.shop_id === sess.shopId).length + 1;
      const bill = {
        id: billId,
        shop_id: sess.shopId,
        bill_no: billNo,
        customer_name: customerName,
        customer_phone: customerPhone,
        payment_mode: paymentMode,
        created_by: `${sess.userName} (${sess.role})`,
        lines,
        sub_total: subTotal,
        discount,
        total,
        paid
      };
      memoryDb.bills.unshift(bill);
      return res.status(201).json({ bill });
    }
  } catch (err) {
    console.error('Save bill error:', err);
    return res.status(500).json({ error: 'Failed to save bill' });
  }
});

initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Meri Dukaan Backend listening on port ${PORT} (${pool ? 'PostgreSQL' : 'Memory'})`);
    });
  })
  .catch((err) => {
    console.error('DB init error:', err);
    app.listen(PORT, () => {
      console.log(`Meri Dukaan Backend listening on port ${PORT} (Fallback mode)`);
    });
  });