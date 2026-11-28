const crypto = require('crypto');
const express = require('express');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 10000;

app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '5mb' }));

const store = {
  shops: [],
  staff: [],
  invites: [],
  sessions: {},
  shopData: {}
};

function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function normPhone(val) {
  return String(val || '').replace(/\D/g, '').slice(-10);
}

function hashPwd(pwd) {
  return crypto.createHash('sha256').update(String(pwd || '')).digest('hex');
}

function ensureShopState(shop) {
  if (!store.shopData[shop.id]) {
    store.shopData[shop.id] = {
      items: [],
      bills: [],
      returns: [],
      held: [],
      buys: [],
      pays: [],
      set: {
        shop: shop.shop_name,
        phone: shop.owner_phone,
        upi: '',
        pal: 'केसरी',
        lang: 'hi',
        sound: true,
        pin: ''
      },
      seq: 1,
      retSeq: 1
    };
  }
  return store.shopData[shop.id];
}

function getSession(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : String(req.headers['x-session-token'] || '').trim();
  if (!token) return null;
  const sess = store.sessions[token];
  if (!sess) return null;
  if (sess.loginDateKey !== todayKey()) {
    delete store.sessions[token];
    return null;
  }
  return { token, ...sess };
}

function requireAuth(req, res, next) {
  const sess = getSession(req);
  if (!sess) {
    return res.status(401).json({ error: 'Session expired at 12:00 AM. Please login again.', code: 'SESSION_EXPIRED' });
  }
  req.userSession = sess;
  next();
}

app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'meri-dukaan-backend', version: '2.0.0' });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', date: todayKey(), timestamp: new Date().toISOString() });
});

app.post('/api/auth/register', (req, res) => {
  const shopName = String(req.body?.shop_name || '').trim();
  const phone = normPhone(req.body?.phone);
  const password = String(req.body?.password || '').trim();

  if (!shopName) return res.status(400).json({ error: 'दुकान का नाम डालें' });
  if (phone.length !== 10) return res.status(400).json({ error: '10 अंकों का सही मोबाइल नंबर डालें' });
  if (password.length < 4) return res.status(400).json({ error: 'पासवर्ड कम से कम 4 अक्षर का रखें' });

  if (store.shops.some((s) => normPhone(s.owner_phone) === phone)) {
    return res.status(409).json({ error: 'यह मोबाइल नंबर पहले से रजिस्टर्ड है' });
  }
  if (store.shops.some((s) => s.shop_name.toLowerCase() === shopName.toLowerCase())) {
    return res.status(409).json({ error: 'इस नाम की दुकान पहले से रजिस्टर्ड है' });
  }

  const shop = {
    id: `shop_${crypto.randomBytes(6).toString('hex')}`,
    shop_name: shopName,
    owner_phone: phone,
    password_hash: hashPwd(password),
    created_at: new Date().toISOString()
  };
  store.shops.push(shop);
  ensureShopState(shop);

  res.status(201).json({ message: 'Shop registered', shop: { id: shop.id, shop_name: shop.shop_name, owner_phone: shop.owner_phone } });
});

app.post('/api/auth/otp', (req, res) => {
  const phone = normPhone(req.body?.phone);
  const role = req.body?.role === 'staff' ? 'staff' : 'owner';
  if (phone.length !== 10) return res.status(400).json({ error: '10 अंकों का मोबाइल नंबर डालें' });

  if (role === 'owner') {
    if (!store.shops.some((s) => normPhone(s.owner_phone) === phone)) {
      return res.status(404).json({ error: 'यह मालिक मोबाइल नंबर रजिस्टर्ड नहीं है' });
    }
  } else {
    if (!store.staff.some((st) => normPhone(st.phone) === phone && st.active !== false)) {
      return res.status(404).json({ error: 'यह स्टाफ मोबाइल नंबर रजिस्टर्ड नहीं है' });
    }
  }

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  store.sessions[`otp_${role}_${phone}`] = { otp, expiresAt: Date.now() + 5 * 60 * 1000 };
  res.json({ message: 'OTP sent', otp });
});

app.post('/api/auth/login', (req, res) => {
  const phone = normPhone(req.body?.phone);
  const role = req.body?.role === 'staff' ? 'staff' : 'owner';
  const method = req.body?.method === 'otp' ? 'otp' : 'password';
  const password = String(req.body?.password || '').trim();
  const otpInput = String(req.body?.otp || '').trim();

  if (phone.length !== 10) return res.status(400).json({ error: '10 अंकों का मोबाइल नंबर डालें' });

  if (role === 'owner') {
    const shop = store.shops.find((s) => normPhone(s.owner_phone) === phone);
    if (!shop) return res.status(401).json({ error: 'यह मोबाइल नंबर रजिस्टर्ड नहीं है' });

    if (method === 'password') {
      if (shop.password_hash !== hashPwd(password)) return res.status(401).json({ error: 'गलत पासवर्ड' });
    } else {
      const rec = store.sessions[`otp_owner_${phone}`];
      if (!rec || Date.now() > rec.expiresAt || rec.otp !== otpInput) return res.status(401).json({ error: 'गलत या एक्सपायर्ड OTP' });
      delete store.sessions[`otp_owner_${phone}`];
    }

    ensureShopState(shop);
    const token = crypto.randomBytes(24).toString('hex');
    const session = {
      role: 'owner',
      userName: 'मालिक',
      phone: shop.owner_phone,
      shopId: shop.id,
      shopName: shop.shop_name,
      perm: { sell: 1, viewStock: 1, editStock: 1, buy: 1, viewKhata: 1, addUdhar: 1, collect: 1, sendKhata: 1, disc: 1, report: 1 },
      maxDisc: 100,
      loginDateKey: todayKey()
    };
    store.sessions[token] = session;
    return res.json({ token, session });
  }

  const st = store.staff.find((x) => normPhone(x.phone) === phone && x.active !== false);
  if (!st) return res.status(401).json({ error: 'स्टाफ अकाउंट नहीं मिला' });
  const shop = store.shops.find((s) => s.id === st.shop_id);
  if (!shop) return res.status(404).json({ error: 'दुकान नहीं मिली' });

  if (method === 'password') {
    if (st.password_hash !== hashPwd(password)) return res.status(401).json({ error: 'गलत पासवर्ड' });
  } else {
    const rec = store.sessions[`otp_staff_${phone}`];
    if (!rec || Date.now() > rec.expiresAt || rec.otp !== otpInput) return res.status(401).json({ error: 'गलत या एक्सपायर्ड OTP' });
    delete store.sessions[`otp_staff_${phone}`];
  }

  ensureShopState(shop);
  const token = crypto.randomBytes(24).toString('hex');
  const session = {
    role: 'staff',
    userName: st.name,
    phone: st.phone,
    shopId: shop.id,
    shopName: shop.shop_name,
    perm: st.perm,
    maxDisc: st.maxDisc ?? 5,
    loginDateKey: todayKey()
  };
  store.sessions[token] = session;
  res.json({ token, session });
});

app.post('/api/auth/staff/invite', requireAuth, (req, res) => {
  const { shopId, role } = req.userSession;
  if (role !== 'owner') return res.status(403).json({ error: 'केवल मालिक स्टाफ इन्वाइट कर सकता है' });

  const name = String(req.body?.name || '').trim();
  const phone = normPhone(req.body?.phone);
  if (!name || phone.length !== 10) return res.status(400).json({ error: 'स्टाफ का नाम और 10 अंकों का मोबाइल डालें' });

  const code = `INV-${shopId.slice(-5).toUpperCase()}-${phone}-${Math.floor(100 + Math.random() * 900)}`;
  const invite = {
    code,
    shop_id: shopId,
    name,
    phone,
    perm: req.body?.perm || { sell: 1, viewStock: 1, editStock: 0, buy: 0, viewKhata: 1, addUdhar: 1, collect: 0, sendKhata: 1, disc: 1, report: 0 },
    maxDisc: Number(req.body?.maxDisc ?? 5),
    used: false
  };
  store.invites.unshift(invite);
  res.status(201).json({ inviteCode: code, invite });
});

app.post('/api/auth/staff/register', (req, res) => {
  const code = String(req.body?.inviteCode || '').trim();
  const password = String(req.body?.password || '').trim();
  if (!code || password.length < 4) return res.status(400).json({ error: 'सही इन्वाइट कोड और पासवर्ड डालें' });

  const inv = store.invites.find((i) => i.code === code);
  if (!inv) return res.status(404).json({ error: 'गलत इन्वाइट कोड' });
  if (inv.used) return res.status(409).json({ error: 'यह इन्वाइट कोड पहले ही उपयोग हो चुका है' });

  const member = {
    id: `staff_${crypto.randomBytes(5).toString('hex')}`,
    shop_id: inv.shop_id,
    name: inv.name,
    phone: inv.phone,
    password_hash: hashPwd(password),
    perm: inv.perm,
    maxDisc: inv.maxDisc,
    active: true
  };
  store.staff.unshift(member);
  inv.used = true;
  res.status(201).json({ message: 'Staff registered' });
});

app.get('/api/state', requireAuth, (req, res) => {
  const { shopId, shopName, phone } = req.userSession;
  const shop = store.shops.find((s) => s.id === shopId) || { id: shopId, shop_name: shopName, owner_phone: phone };
  const state = ensureShopState(shop);
  const staffList = store.staff.filter((s) => s.shop_id === shopId).map(({ password_hash, ...rest }) => rest);
  res.json({ session: req.userSession, state, staff: staffList });
});

app.put('/api/state', requireAuth, (req, res) => {
  const { shopId, shopName, phone } = req.userSession;
  const shop = store.shops.find((s) => s.id === shopId) || { id: shopId, shop_name: shopName, owner_phone: phone };
  const cur = ensureShopState(shop);
  const incoming = req.body?.state || {};

  store.shopData[shopId] = {
    items: Array.isArray(incoming.items) ? incoming.items : cur.items,
    bills: Array.isArray(incoming.bills) ? incoming.bills : cur.bills,
    returns: Array.isArray(incoming.returns) ? incoming.returns : cur.returns,
    held: Array.isArray(incoming.held) ? incoming.held : cur.held,
    buys: Array.isArray(incoming.buys) ? incoming.buys : cur.buys,
    pays: Array.isArray(incoming.pays) ? incoming.pays : cur.pays,
    set: incoming.set ? { ...cur.set, ...incoming.set } : cur.set,
    seq: Number(incoming.seq || cur.seq || 1),
    retSeq: Number(incoming.retSeq || cur.retSeq || 1)
  };
  res.json({ ok: true });
});

app.delete('/api/staff/:id', requireAuth, (req, res) => {
  const { shopId, role } = req.userSession;
  if (role !== 'owner') return res.status(403).json({ error: 'केवल मालिक स्टाफ हटा सकता है' });
  store.staff = store.staff.filter((s) => !(s.shop_id === shopId && s.id === req.params.id));
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`Meri Dukaan Backend v2 running on ${PORT}`));