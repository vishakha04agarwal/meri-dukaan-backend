const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 10000;

app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '2mb' }));

const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  '';

const supabase =
  SUPABASE_URL && SUPABASE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
      })
    : null;

const memoryStore = {
  shops: [],
  items: [],
  bills: [],
  staff: [],
  invites: [],
  sessions: {}
};

function todayKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normPhone(val) {
  return String(val || '').replace(/\D/g, '').slice(-10);
}

function hashPassword(pwd) {
  return crypto.createHash('sha256').update(String(pwd || '')).digest('hex');
}

function createToken() {
  return crypto.randomBytes(24).toString('hex');
}

function getSessionFromReq(req) {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const token = bearerToken || String(req.headers['x-session-token'] || '').trim();
  if (!token) return null;

  const sess = memoryStore.sessions[token];
  if (!sess) return null;

  if (sess.loginDateKey !== todayKey()) {
    delete memoryStore.sessions[token];
    return null;
  }
  return { token, ...sess };
}

function requireAuth(req, res, next) {
  const sess = getSessionFromReq(req);
  if (!sess) {
    return res.status(401).json({
      error: 'Unauthorized or daily 12:00 AM session expired. Please login again.',
      code: 'SESSION_EXPIRED'
    });
  }
  req.userSession = sess;
  next();
}

function defaultItemsForShop(shopId) {
  return [
    {
      id: `item-necklace-${shopId}`,
      shop_id: shopId,
      name: 'Necklace',
      selling_price: 1499,
      cost_price: 950,
      stock: 18,
      low_stock_alert: 3
    },
    {
      id: `item-bangles-${shopId}`,
      shop_id: shopId,
      name: 'Designer Bangles',
      selling_price: 799,
      cost_price: 500,
      stock: 24,
      low_stock_alert: 5
    },
    {
      id: `item-earrings-${shopId}`,
      shop_id: shopId,
      name: 'Jhumka Earrings',
      selling_price: 549,
      cost_price: 320,
      stock: 30,
      low_stock_alert: 5
    }
  ];
}

async function seedDefaultItemsIfNeeded(shopId) {
  const existingMem = memoryStore.items.filter((i) => i.shop_id === shopId);
  if (existingMem.length === 0) {
    memoryStore.items.push(...defaultItemsForShop(shopId));
  }

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('items')
        .select('id')
        .eq('shop_id', shopId)
        .limit(1);
      if (!error && Array.isArray(data) && data.length === 0) {
        const rows = defaultItemsForShop(shopId).map((i) => ({
          shop_id: shopId,
          name: i.name,
          selling_price: i.selling_price,
          cost_price: i.cost_price,
          stock: i.stock,
          low_stock_alert: i.low_stock_alert
        }));
        await supabase.from('items').insert(rows);
      }
    } catch {
      // Fallback to memory store if DB table or UUID format differs
    }
  }
}

app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'meri-dukaan-backend',
    endpoints: [
      'GET /api/health',
      'POST /api/auth/register',
      'POST /api/auth/otp',
      'POST /api/auth/login',
      'POST /api/auth/staff/invite',
      'POST /api/auth/staff/register',
      'GET /api/bootstrap',
      'GET /api/items',
      'POST /api/items',
      'GET /api/bills',
      'POST /api/bills',
      'GET /api/staff'
    ]
  });
});

app.get('/api/health', async (req, res) => {
  let dbStatus = 'memory-fallback';
  if (supabase) {
    try {
      const { error } = await supabase.from('shops').select('id').limit(1);
      dbStatus = error ? 'connected-check-warning' : 'supabase-connected';
    } catch {
      dbStatus = 'supabase-error-fallback';
    }
  }
  res.json({
    status: 'ok',
    service: 'meri-dukaan-backend',
    date: todayKey(),
    database: dbStatus,
    timestamp: new Date().toISOString()
  });
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const shopName = String(req.body?.shop_name || req.body?.shopName || '').trim();
    const phone = normPhone(req.body?.phone || req.body?.mobile);
    const password = String(req.body?.password || '').trim();

    if (!shopName) {
      return res.status(400).json({ error: 'Shop name is required' });
    }
    if (phone.length !== 10) {
      return res.status(400).json({ error: 'Valid 10-digit mobile number is required' });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters' });
    }

    const dupPhone = memoryStore.shops.find((s) => normPhone(s.owner_phone) === phone);
    if (dupPhone) {
      return res.status(409).json({ error: 'Mobile number already registered' });
    }

    const dupName = memoryStore.shops.find(
      (s) => String(s.shop_name || '').trim().toLowerCase() === shopName.toLowerCase()
    );
    if (dupName) {
      return res.status(409).json({ error: 'Shop name already registered' });
    }

    const shopId = `shop_${crypto.randomBytes(6).toString('hex')}`;
    const newShop = {
      id: shopId,
      shop_name: shopName,
      owner_phone: phone,
      password_hash: hashPassword(password),
      created_at: new Date().toISOString()
    };

    memoryStore.shops.push(newShop);
    await seedDefaultItemsIfNeeded(shopId);

    if (supabase) {
      try {
        await supabase.from('shops').insert({
          shop_name: shopName,
          phone: phone,
          owner_pin: password
        });
      } catch {
        // Keep in-memory shop active even if owner_id constraint requires auth user
      }
    }

    res.status(201).json({
      message: 'Shop registered successfully',
      shop: {
        id: newShop.id,
        shop_name: newShop.shop_name,
        owner_phone: newShop.owner_phone
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Registration failed' });
  }
});

app.post('/api/auth/otp', (req, res) => {
  const phone = normPhone(req.body?.phone || req.body?.mobile);
  const role = req.body?.role === 'staff' ? 'staff' : 'owner';

  if (phone.length !== 10) {
    return res.status(400).json({ error: 'Valid 10-digit mobile number is required' });
  }

  if (role === 'owner') {
    const shop = memoryStore.shops.find((s) => normPhone(s.owner_phone) === phone);
    if (!shop) {
      return res.status(404).json({ error: 'Owner mobile number not registered' });
    }
  } else {
    const staffUser = memoryStore.staff.find(
      (st) => normPhone(st.phone) === phone && st.active !== false
    );
    if (!staffUser) {
      return res.status(404).json({ error: 'Active staff mobile number not found' });
    }
  }

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  memoryStore.sessions[`otp_${role}_${phone}`] = {
    otp,
    expiresAt: Date.now() + 5 * 60 * 1000
  };

  res.json({
    message: 'OTP sent successfully',
    otp
  });
});

app.post('/api/auth/login', (req, res) => {
  const phone = normPhone(req.body?.phone || req.body?.mobile);
  const role = req.body?.role === 'staff' ? 'staff' : 'owner';
  const method = req.body?.method === 'otp' ? 'otp' : 'password';
  const password = String(req.body?.password || '').trim();
  const otpInput = String(req.body?.otp || '').trim();

  if (phone.length !== 10) {
    return res.status(400).json({ error: 'Valid 10-digit mobile number is required' });
  }

  if (role === 'owner') {
    const shop = memoryStore.shops.find((s) => normPhone(s.owner_phone) === phone);
    if (!shop) {
      return res.status(401).json({ error: 'Owner not found for this mobile number' });
    }

    if (method === 'password') {
      if (shop.password_hash !== hashPassword(password)) {
        return res.status(401).json({ error: 'Invalid owner password' });
      }
    } else {
      const otpRec = memoryStore.sessions[`otp_owner_${phone}`];
      if (!otpRec || Date.now() > otpRec.expiresAt || otpRec.otp !== otpInput) {
        return res.status(401).json({ error: 'Invalid or expired OTP' });
      }
      delete memoryStore.sessions[`otp_owner_${phone}`];
    }

    const token = createToken();
    const sessionObj = {
      role: 'owner',
      userName: 'Owner',
      phone: shop.owner_phone,
      shopId: shop.id,
      shopName: shop.shop_name,
      permissions: {
        canBill: true,
        canViewItems: true,
        canManageItems: true,
        canViewSummary: true,
        canManageStaff: true
      },
      loginDateKey: todayKey(),
      loginAt: new Date().toISOString()
    };
    memoryStore.sessions[token] = sessionObj;

    return res.json({
      token,
      session: sessionObj
    });
  }

  const staffUser = memoryStore.staff.find(
    (st) => normPhone(st.phone) === phone && st.active !== false
  );
  if (!staffUser) {
    return res.status(401).json({ error: 'Staff account not found or inactive' });
  }

  const shop = memoryStore.shops.find((s) => s.id === staffUser.shop_id);
  if (!shop) {
    return res.status(404).json({ error: 'Associated shop not found' });
  }

  if (method === 'password') {
    if (staffUser.password_hash !== hashPassword(password)) {
      return res.status(401).json({ error: 'Invalid staff password' });
    }
  } else {
    const otpRec = memoryStore.sessions[`otp_staff_${phone}`];
    if (!otpRec || Date.now() > otpRec.expiresAt || otpRec.otp !== otpInput) {
      return res.status(401).json({ error: 'Invalid or expired OTP' });
    }
    delete memoryStore.sessions[`otp_staff_${phone}`];
  }

  const token = createToken();
  const sessionObj = {
    role: 'staff',
    userName: staffUser.name,
    phone: staffUser.phone,
    shopId: shop.id,
    shopName: shop.shop_name,
    permissions: staffUser.permissions,
    loginDateKey: todayKey(),
    loginAt: new Date().toISOString()
  };
  memoryStore.sessions[token] = sessionObj;

  return res.json({
    token,
    session: sessionObj
  });
});

app.post('/api/auth/staff/invite', requireAuth, (req, res) => {
  const { shopId, permissions, role } = req.userSession;
  if (role !== 'owner' && !permissions?.canManageStaff) {
    return res.status(403).json({ error: 'No permission to invite staff' });
  }

  const staffName = String(req.body?.name || req.body?.staffName || '').trim();
  const staffPhone = normPhone(req.body?.phone || req.body?.staffPhone);
  const perms = {
    canBill: Boolean(req.body?.permissions?.canBill ?? true),
    canViewItems: Boolean(req.body?.permissions?.canViewItems ?? true),
    canManageItems: Boolean(req.body?.permissions?.canManageItems ?? false),
    canViewSummary: Boolean(req.body?.permissions?.canViewSummary ?? false),
    canManageStaff: Boolean(req.body?.permissions?.canManageStaff ?? false)
  };

  if (!staffName) {
    return res.status(400).json({ error: 'Staff name is required' });
  }
  if (staffPhone.length !== 10) {
    return res.status(400).json({ error: 'Valid 10-digit staff mobile number is required' });
  }

  const code = `INV-${shopId.slice(-6).toUpperCase()}-${staffPhone}-${Math.floor(100 + Math.random() * 900)}`;
  const invite = {
    code,
    shop_id: shopId,
    staff_name: staffName,
    staff_phone: staffPhone,
    permissions: perms,
    used: false,
    created_at: new Date().toISOString()
  };

  memoryStore.invites.unshift(invite);

  res.status(201).json({
    invite,
    inviteCode: code
  });
});

app.post('/api/auth/staff/register', (req, res) => {
  const code = String(req.body?.inviteCode || req.body?.code || '').trim();
  const password = String(req.body?.password || '').trim();

  if (!code) {
    return res.status(400).json({ error: 'Invite code is required' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'Password must be at least 4 characters' });
  }

  const invite = memoryStore.invites.find((i) => i.code === code);
  if (!invite) {
    return res.status(404).json({ error: 'Invalid invite code' });
  }
  if (invite.used) {
    return res.status(409).json({ error: 'Invite code already used' });
  }

  const existingStaff = memoryStore.staff.find(
    (st) => st.shop_id === invite.shop_id && normPhone(st.phone) === normPhone(invite.staff_phone)
  );
  if (existingStaff) {
    return res.status(409).json({ error: 'Staff already registered in this shop' });
  }

  const staffMember = {
    id: `staff_${crypto.randomBytes(6).toString('hex')}`,
    shop_id: invite.shop_id,
    name: invite.staff_name,
    phone: invite.staff_phone,
    password_hash: hashPassword(password),
    permissions: invite.permissions,
    active: true,
    joined_at: new Date().toISOString()
  };

  memoryStore.staff.unshift(staffMember);
  invite.used = true;

  res.status(201).json({
    message: 'Staff registered successfully',
    staff: {
      id: staffMember.id,
      name: staffMember.name,
      phone: staffMember.phone,
      permissions: staffMember.permissions
    }
  });
});

app.get('/api/bootstrap', requireAuth, async (req, res) => {
  const { shopId, shopName, role, userName, phone, permissions } = req.userSession;
  await seedDefaultItemsIfNeeded(shopId);

  const shopItems = memoryStore.items.filter((i) => i.shop_id === shopId);
  const shopBills = memoryStore.bills.filter((b) => b.shop_id === shopId);
  const shopStaff = memoryStore.staff.filter((s) => s.shop_id === shopId);

  res.json({
    session: { role, userName, phone, permissions, loginDateKey: todayKey() },
    shop: { id: shopId, shop_name: shopName },
    items: shopItems,
    bills: shopBills,
    staff: shopStaff
  });
});

app.get('/api/items', requireAuth, async (req, res) => {
  const { shopId } = req.userSession;
  await seedDefaultItemsIfNeeded(shopId);
  const items = memoryStore.items.filter((i) => i.shop_id === shopId);
  res.json({ items });
});

app.post('/api/items', requireAuth, (req, res) => {
  const { shopId, role, permissions } = req.userSession;
  if (role !== 'owner' && !permissions?.canManageItems) {
    return res.status(403).json({ error: 'No permission to add items' });
  }

  const name = String(req.body?.name || '').trim();
  const sellingPrice = Number(req.body?.selling_price ?? req.body?.price ?? 0);
  const stock = Number(req.body?.stock ?? 0);

  if (!name || sellingPrice <= 0) {
    return res.status(400).json({ error: 'Valid item name and price are required' });
  }

  const newItem = {
    id: `item_${crypto.randomBytes(6).toString('hex')}`,
    shop_id: shopId,
    name,
    selling_price: sellingPrice,
    stock
  };

  memoryStore.items.unshift(newItem);
  res.status(201).json({ item: newItem });
});

app.get('/api/bills', requireAuth, (req, res) => {
  const { shopId } = req.userSession;
  const bills = memoryStore.bills.filter((b) => b.shop_id === shopId);
  res.json({ bills });
});

app.post('/api/bills', requireAuth, (req, res) => {
  const { shopId, role, userName, permissions } = req.userSession;
  if (role !== 'owner' && !permissions?.canBill) {
    return res.status(403).json({ error: 'No permission to create bills' });
  }

  const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
  if (lines.length === 0) {
    return res.status(400).json({ error: 'Bill lines cannot be empty' });
  }

  const existingBills = memoryStore.bills.filter((b) => b.shop_id === shopId);
  const billNo = existingBills.length + 1;

  const bill = {
    id: `bill_${crypto.randomBytes(6).toString('hex')}`,
    shop_id: shopId,
    bill_no: billNo,
    lines,
    sub_total: Number(req.body?.sub_total ?? 0),
    discount: Number(req.body?.discount ?? 0),
    total: Number(req.body?.total ?? 0),
    paid: Number(req.body?.paid ?? req.body?.total ?? 0),
    customer_name: String(req.body?.customer_name || 'Walk-in Customer').trim(),
    customer_phone: String(req.body?.customer_phone || '').trim(),
    payment_mode: String(req.body?.payment_mode || 'Cash').trim(),
    created_by: `${userName} (${role})`,
    created_at: new Date().toISOString()
  };

  memoryStore.bills.unshift(bill);
  res.status(201).json({ bill });
});

app.get('/api/staff', requireAuth, (req, res) => {
  const { shopId, role, permissions } = req.userSession;
  if (role !== 'owner' && !permissions?.canManageStaff) {
    return res.status(403).json({ error: 'No permission to view staff' });
  }
  const staff = memoryStore.staff
    .filter((s) => s.shop_id === shopId)
    .map(({ password_hash, ...rest }) => rest);
  res.json({ staff });
});

app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
});

app.listen(PORT, () => {
  console.log(`Meri Dukaan Backend API listening on port ${PORT}`);
});