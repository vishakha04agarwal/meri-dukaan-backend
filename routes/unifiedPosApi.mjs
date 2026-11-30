import { Router } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const storePath = path.join(__dirname, "..", "data", "pos-store.json");

const router = Router();

const DEFAULT_PERMS = {
  sell: true, viewStock: true, editStock: false, buy: false,
  viewKhata: true, addUdhar: true, collect: false, sendKhata: true,
  disc: true, report: false
};

const db = {
  shops: [
    {
      id: "shop-default",
      shopName: "मेरी दुकान",
      phone: "9876501234",
      password: "",
      upiId: "meridukaan@okaxis",
      pin: ""
    }
  ],
  staff: [],
  invites: [],
  sessions: new Map(),
  items: [],
  bills: [],
  returns: [],
  buys: [],
  pays: [],
  held: []
};

function loadDisk() {
  try {
    if (fs.existsSync(storePath)) {
      const raw = JSON.parse(fs.readFileSync(storePath, "utf8"));
      if (raw && typeof raw === "object") {
        if (Array.isArray(raw.shops) && raw.shops.length) db.shops = raw.shops;
        if (Array.isArray(raw.staff)) db.staff = raw.staff;
        if (Array.isArray(raw.invites)) db.invites = raw.invites;
        if (Array.isArray(raw.items)) db.items = raw.items;
        if (Array.isArray(raw.bills)) db.bills = raw.bills;
        if (Array.isArray(raw.returns)) db.returns = raw.returns;
        if (Array.isArray(raw.buys)) db.buys = raw.buys;
        if (Array.isArray(raw.pays)) db.pays = raw.pays;
        if (Array.isArray(raw.held)) db.held = raw.held;
      }
    }
  } catch (_) {}
}

function saveDisk() {
  try {
    fs.writeFileSync(
      storePath,
      JSON.stringify({
        shops: db.shops,
        staff: db.staff,
        invites: db.invites,
        items: db.items,
        bills: db.bills,
        returns: db.returns,
        buys: db.buys,
        pays: db.pays,
        held: db.held,
        updatedAt: new Date().toISOString()
      }, null, 2),
      "utf8"
    );
  } catch (_) {}
}

loadDisk();

function normPhone(p) {
  return String(p || "").replace(/\D/g, "").slice(-10);
}

function issueToken(session) {
  const token = crypto.randomBytes(24).toString("hex");
  db.sessions.set(token, { ...session, createdAt: Date.now() });
  return token;
}

function getSession(req) {
  const h = String(req.headers.authorization || "");
  const token = h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
  if (!token) return null;
  return db.sessions.get(token) || null;
}

function requireAuth(req, res, next) {
  const sess = getSession(req);
  if (!sess) {
    return res.status(401).json({ ok: false, error: "Unauthorized: कृपया फिर से लॉगिन करें" });
  }
  req.session = sess;
  return next();
}

function adjustItemStock(itemId, varId, delta) {
  if (!itemId) return;
  const it = db.items.find((x) => x.id === itemId);
  if (!it) return;
  if (varId && Array.isArray(it.variants) && it.variants.length) {
    const vr = it.variants.find((v) => v.id === varId);
    if (vr) {
      vr.stock = Math.max(0, (Number(vr.stock) || 0) + delta);
      it.stock = it.variants.reduce((s, v) => s + (Number(v.stock) || 0), 0);
      return;
    }
  }
  it.stock = Math.max(0, (Number(it.stock) || 0) + delta);
}

router.get("/health", (_req, res) => {
  res.json({ ok: true, service: "meri-dukaan-backend", time: new Date().toISOString() });
});

router.post("/auth/register", (req, res) => {
  const b = req.body || {};
  const shopName = String(b.shopName || b.shop_name || b.name || "मेरी दुकान").trim();
  const phone = normPhone(b.phone || b.mobile || "");
  const password = String(b.password || "");
  const upiId = String(b.upiId || b.upi_id || "").trim();

  if (phone && phone.length !== 10) {
    return res.status(400).json({ ok: false, error: "मोबाइल नंबर 10 अंकों का होना चाहिए" });
  }

  let shop = phone ? db.shops.find((s) => s.phone === phone) : null;
  if (shop) {
    shop.shopName = shopName || shop.shopName;
    if (password) shop.password = password;
    if (upiId) shop.upiId = upiId;
  } else {
    shop = {
      id: "shop-" + crypto.randomBytes(4).toString("hex"),
      shopName,
      phone: phone || "9876501234",
      password,
      upiId,
      pin: ""
    };
    db.shops.push(shop);
  }
  saveDisk();

  const session = {
    role: "owner",
    shopId: shop.id,
    shopName: shop.shopName,
    phone: shop.phone,
    upiId: shop.upiId,
    userName: "मालिक",
    permissions: { ...DEFAULT_PERMS, editStock: true, buy: true, collect: true, report: true }
  };
  const token = issueToken(session);
  return res.status(201).json({ ok: true, token, session, user: session });
});

function handleLogin(req, res) {
  const b = req.body || {};
  const role = b.role === "staff" ? "staff" : "owner";
  const phone = normPhone(b.phone || b.mobile || "");
  const password = String(b.password || "");
  const shopName = String(b.shopName || b.shop_name || "").trim();

  if (role === "staff") {
    const st = db.staff.find((s) => normPhone(s.phone) === phone && s.active !== false);
    if (!st) return res.status(404).json({ ok: false, error: "स्टाफ खाता नहीं मिला" });
    if (st.password && password && st.password !== password) {
      return res.status(401).json({ ok: false, error: "पासवर्ड गलत है" });
    }
    const shop = db.shops.find((s) => s.id === st.shopId) || db.shops[0];
    const session = {
      role: "staff",
      staffId: st.id,
      shopId: shop.id,
      shopName: shop.shopName,
      phone: st.phone,
      upiId: shop.upiId || "",
      userName: st.name,
      permissions: { ...DEFAULT_PERMS, ...(st.perm || st.permissions || {}) },
      maxDisc: st.maxDisc ?? 5
    };
    const token = issueToken(session);
    return res.json({ ok: true, token, session, user: session });
  }

  let shop = phone ? db.shops.find((s) => s.phone === phone) : db.shops[0];
  if (!shop) {
    shop = {
      id: "shop-" + crypto.randomBytes(4).toString("hex"),
      shopName: shopName || "मेरी दुकान",
      phone: phone || "9876501234",
      password,
      upiId: "",
      pin: ""
    };
    db.shops.push(shop);
    saveDisk();
  } else if (shop.password && password && shop.password !== password) {
    return res.status(401).json({ ok: false, error: "पासवर्ड गलत है" });
  }

  if (shopName) {
    shop.shopName = shopName;
    saveDisk();
  }

  const session = {
    role: "owner",
    shopId: shop.id,
    shopName: shop.shopName,
    phone: shop.phone,
    upiId: shop.upiId || "",
    userName: "मालिक",
    permissions: { ...DEFAULT_PERMS, editStock: true, buy: true, collect: true, report: true }
  };
  const token = issueToken(session);
  return res.json({ ok: true, token, session, user: session });
}

router.post("/auth/login", handleLogin);
router.post("/login", handleLogin);

router.post("/auth/logout", (req, res) => {
  const h = String(req.headers.authorization || "");
  const token = h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
  if (token) db.sessions.delete(token);
  res.json({ ok: true });
});

router.get("/auth/me", requireAuth, (req, res) => {
  res.json({ ok: true, session: req.session, user: req.session });
});

router.patch("/shop", requireAuth, (req, res) => {
  if (req.session.role !== "owner") {
    return res.status(403).json({ ok: false, error: "सिर्फ मालिक सेटिंग बदल सकता है" });
  }
  const b = req.body || {};
  const shop = db.shops.find((s) => s.id === req.session.shopId) || db.shops[0];
  if (b.shopName !== undefined) shop.shopName = String(b.shopName).trim() || shop.shopName;
  if (b.phone !== undefined) shop.phone = String(b.phone).trim();
  if (b.upiId !== undefined) shop.upiId = String(b.upiId).trim();
  if (b.pin !== undefined) shop.pin = String(b.pin).trim();
  const iconVal = b.shopIconDataUrl ?? b.shop_icon_data_url;
  if (iconVal !== undefined) shop.shopIconDataUrl = String(iconVal || "");
  const qrVal = b.qrDataUrl ?? b.qr_data_url;
  if (qrVal !== undefined) shop.qrDataUrl = String(qrVal || "");
  req.session.shopName = shop.shopName;
  req.session.phone = shop.phone;
  req.session.upiId = shop.upiId;
  saveDisk();
  res.json({ ok: true, shop });
});


router.post("/auth/staff/invite", requireAuth, (req, res) => {
  if (req.session.role !== "owner") {
    return res.status(403).json({ ok: false, error: "सिर्फ मालिक स्टाफ इनवाइट लिंक बना सकता है" });
  }
  const b = req.body || {};
  const ttlMs = 30 * 60 * 1000;
  const now = Date.now();
  const code = "INV-" + crypto.randomBytes(4).toString("hex").toUpperCase();
  const invite = {
    code,
    shopId: req.session.shopId,
    shopName: req.session.shopName,
    createdAt: now,
    expiresAt: now + ttlMs,
    used: false,
    permissions: { ...DEFAULT_PERMS, ...(b.permissions || b.perm || {}) },
    maxDisc: Number(b.maxDisc ?? 5)
  };
  db.invites.unshift(invite);
  saveDisk();
  return res.status(201).json({ ok: true, invite, code: invite.code, expiresAt: invite.expiresAt });
});

router.post("/auth/staff/register", (req, res) => {
  const b = req.body || {};
  const code = String(b.inviteCode || b.invite_code || b.code || "").trim();
  const name = String(b.name || "").trim();
  const phone = normPhone(b.phone || b.mobile || "");
  const password = String(b.password || "");

  if (!name || phone.length !== 10) {
    return res.status(400).json({ ok: false, error: "नाम और 10 अंकों का मोबाइल नंबर ज़रूरी है" });
  }

  const inv = db.invites.find((x) => x.code === code);
  if (!inv) {
    return res.status(400).json({ ok: false, error: "अमान्य स्टाफ इनवाइट कोड" });
  }
  if (Date.now() > Number(inv.expiresAt || 0)) {
    return res.status(410).json({ ok: false, error: "यह 30 मिनट वाला इनवाइट लिंक समाप्त हो चुका है" });
  }

  const shop = db.shops.find((s) => s.id === inv.shopId) || db.shops[0];
  let member = db.staff.find((s) => s.shopId === shop.id && normPhone(s.phone) === phone);
  if (member) {
    member.name = name;
    if (password) member.password = password;
    member.perm = { ...DEFAULT_PERMS, ...(inv.permissions || {}) };
    member.maxDisc = Number(inv.maxDisc ?? 5);
    member.active = true;
  } else {
    member = {
      id: "st-" + crypto.randomBytes(4).toString("hex"),
      shopId: shop.id,
      name,
      phone,
      password,
      perm: { ...DEFAULT_PERMS, ...(inv.permissions || {}) },
      maxDisc: Number(inv.maxDisc ?? 5),
      active: true
    };
    db.staff.unshift(member);
  }
  inv.used = true;
  saveDisk();

  const session = {
    role: "staff",
    staffId: member.id,
    shopId: shop.id,
    shopName: shop.shopName,
    phone: member.phone,
    upiId: shop.upiId || "",
    userName: member.name,
    permissions: { ...DEFAULT_PERMS, ...(member.perm || {}) },
    maxDisc: member.maxDisc
  };
  const token = issueToken(session);
  return res.status(201).json({ ok: true, token, session, user: session });
});

router.get("/staff", requireAuth, (req, res) => {
  res.json({ ok: true, staff: db.staff.filter((s) => s.shopId === req.session.shopId) });
});

router.post("/staff", requireAuth, (req, res) => {
  if (req.session.role !== "owner") {
    return res.status(403).json({ ok: false, error: "सिर्फ मालिक स्टाफ जोड़ सकता है" });
  }
  const b = req.body || {};
  const name = String(b.name || "").trim();
  if (!name) return res.status(400).json({ ok: false, error: "स्टाफ का नाम ज़रूरी है" });
  const member = {
    id: "st-" + crypto.randomBytes(4).toString("hex"),
    shopId: req.session.shopId,
    name,
    phone: String(b.phone || "").trim(),
    password: String(b.password || ""),
    perm: { ...DEFAULT_PERMS, ...(b.perm || b.permissions || {}) },
    maxDisc: Number(b.maxDisc ?? 5),
    active: true
  };
  db.staff.unshift(member);
  saveDisk();
  res.status(201).json({ ok: true, staff: member });
});

router.patch("/staff/:id", requireAuth, (req, res) => {
  if (req.session.role !== "owner") {
    return res.status(403).json({ ok: false, error: "सिर्फ मालिक स्टाफ अपडेट कर सकता है" });
  }
  const st = db.staff.find((s) => s.id === req.params.id && s.shopId === req.session.shopId);
  if (!st) return res.status(404).json({ ok: false, error: "स्टाफ नहीं मिला" });
  const b = req.body || {};
  if (b.name !== undefined) st.name = String(b.name).trim();
  if (b.phone !== undefined) st.phone = String(b.phone).trim();
  if (b.active !== undefined) st.active = Boolean(b.active);
  if (b.maxDisc !== undefined) st.maxDisc = Number(b.maxDisc) || 0;
  if (b.perm || b.permissions) st.perm = { ...st.perm, ...(b.perm || b.permissions) };
  saveDisk();
  res.json({ ok: true, staff: st });
});

router.delete("/staff/:id", requireAuth, (req, res) => {
  if (req.session.role !== "owner") {
    return res.status(403).json({ ok: false, error: "सिर्फ मालिक स्टाफ हटा सकता है" });
  }
  db.staff = db.staff.filter((s) => !(s.id === req.params.id && s.shopId === req.session.shopId));
  saveDisk();
  res.json({ ok: true });
});

router.get("/sync", requireAuth, (req, res) => {
  const sid = req.session.shopId;
  const shop = db.shops.find((s) => s.id === sid) || db.shops[0];
  res.json({
    ok: true,
    shop,
    items: db.items.filter((i) => i.shopId === sid),
    bills: db.bills.filter((b) => b.shopId === sid),
    returns: db.returns.filter((r) => r.shopId === sid),
    buys: db.buys.filter((p) => p.shopId === sid),
    pays: db.pays.filter((k) => k.shopId === sid),
    held: db.held.filter((h) => h.shopId === sid),
    staff: db.staff.filter((s) => s.shopId === sid),
    updatedAt: new Date().toISOString()
  });
});

function handlePush(req, res) {
  const sid = req.session.shopId;
  const b = req.body && req.body.state ? req.body.state : (req.body || {});
  if (Array.isArray(b.items)) db.items = [...db.items.filter((x) => x.shopId !== sid), ...b.items.map((x) => ({ ...x, shopId: sid }))];
  if (Array.isArray(b.bills)) db.bills = [...db.bills.filter((x) => x.shopId !== sid), ...b.bills.map((x) => ({ ...x, shopId: sid }))];
  if (Array.isArray(b.returns)) db.returns = [...db.returns.filter((x) => x.shopId !== sid), ...b.returns.map((x) => ({ ...x, shopId: sid }))];
  if (Array.isArray(b.buys)) db.buys = [...db.buys.filter((x) => x.shopId !== sid), ...b.buys.map((x) => ({ ...x, shopId: sid }))];
  if (Array.isArray(b.pays)) db.pays = [...db.pays.filter((x) => x.shopId !== sid), ...b.pays.map((x) => ({ ...x, shopId: sid }))];
  if (Array.isArray(b.held)) db.held = [...db.held.filter((x) => x.shopId !== sid), ...b.held.map((x) => ({ ...x, shopId: sid }))];
  saveDisk();
  res.json({ ok: true, updatedAt: new Date().toISOString() });
}

router.post("/sync", requireAuth, handlePush);
router.post("/sync/push", requireAuth, handlePush);


function hasPerm(session, key) {
  if (!session) return false;
  if (session.role === "owner") return true;
  const p = session.permissions || {};
  return p[key] !== false;
}

router.post("/items", requireAuth, (req, res) => {
  if (!hasPerm(req.session, "editStock")) return res.status(403).json({ ok: false, error: "स्टॉक जोड़ने की अनुमति नहीं है" });
  const b = req.body || {};
  const name = String(b.name || "").trim();
  if (!name) return res.status(400).json({ ok: false, error: "आइटम का नाम ज़रूरी है" });
  const id = String(b.id || "it-" + crypto.randomBytes(4).toString("hex"));
  const item = {
    id,
    shopId: req.session.shopId,
    name,
    barcode: String(b.barcode || "").trim(),
    price: Number(b.price ?? b.selling_price ?? 0) || 0,
    cost: Number(b.cost ?? b.cost_price ?? 0) || 0,
    stock: Number(b.stock ?? 0) || 0,
    low: Number(b.low ?? b.low_stock_alert ?? 5) || 5,
    variants: Array.isArray(b.variants) ? b.variants : []
  };
  const idx = db.items.findIndex((x) => x.id === id);
  if (idx >= 0) db.items[idx] = { ...db.items[idx], ...item };
  else db.items.unshift(item);
  saveDisk();
  res.status(201).json({ ok: true, item });
});

router.patch("/items/:id", requireAuth, (req, res) => {
  const it = db.items.find((x) => x.id === req.params.id && x.shopId === req.session.shopId);
  if (!it) return res.status(404).json({ ok: false, error: "आइटम नहीं मिला" });
  const b = req.body || {};
  if (b.name !== undefined) it.name = String(b.name).trim();
  if (b.barcode !== undefined) it.barcode = String(b.barcode).trim();
  if (b.price !== undefined) it.price = Number(b.price) || 0;
  if (b.cost !== undefined) it.cost = Number(b.cost) || 0;
  if (b.stock !== undefined) it.stock = Number(b.stock) || 0;
  if (b.low !== undefined) it.low = Number(b.low) || 0;
  if (Array.isArray(b.variants)) it.variants = b.variants;
  saveDisk();
  res.json({ ok: true, item: it });
});

router.delete("/items/:id", requireAuth, (req, res) => {
  db.items = db.items.filter((x) => !(x.id === req.params.id && x.shopId === req.session.shopId));
  saveDisk();
  res.json({ ok: true });
});

router.post("/bills", requireAuth, (req, res) => {
  const b = req.body || {};
  const lines = Array.isArray(b.lines) ? b.lines : [];
  const sub = Number(b.sub ?? b.sub_total ?? lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0), 0));
  const disc = Number(b.disc ?? b.discount ?? 0) || 0;
  const total = Number(b.total ?? Math.max(0, sub - disc));
  const paid = Number(b.paid ?? total);
  const shopBills = db.bills.filter((x) => x.shopId === req.session.shopId);
  const nextNo = Number(b.no) || (shopBills.reduce((m, x) => Math.max(m, Number(x.no) || 0), 0) + 1);

  const bill = {
    id: String(b.id || "bill-" + crypto.randomBytes(4).toString("hex")),
    shopId: req.session.shopId,
    no: nextNo,
    date: Number(b.date) || Date.now(),
    lines,
    sub,
    disc,
    total,
    paid,
    name: String(b.name ?? b.customer_name ?? "").trim(),
    phone: String(b.phone ?? b.customer_phone ?? "").trim(),
    mode: String(b.mode ?? b.payment_mode ?? "नकद").trim(),
    by: String(b.by || req.session.userName || "मालिक")
  };

  for (const l of lines) {
    if (Number(l?.qty) > 0) adjustItemStock(l.id, l.varId || null, -Number(l.qty));
  }

  db.bills.unshift(bill);
  saveDisk();
  res.status(201).json({ ok: true, bill, billNo: bill.no });
});

router.get("/returns", requireAuth, (req, res) => {
  res.json({ ok: true, returns: db.returns.filter((r) => r.shopId === req.session.shopId) });
});

router.post("/returns", requireAuth, (req, res) => {
  const b = req.body || {};
  const slip = b.slip && typeof b.slip === "object" ? b.slip : b;
  const returnedLines = Array.isArray(slip.returnedLines) ? slip.returnedLines : [];
  const exchangeLines = Array.isArray(slip.exchangeLines) ? slip.exchangeLines : [];

  for (const l of returnedLines) {
    if (Number(l?.qty) > 0) adjustItemStock(l.id, l.varId || null, Number(l.qty));
  }
  for (const ex of exchangeLines) {
    if (Number(ex?.qty) > 0) adjustItemStock(ex.id, ex.varId || null, -Number(ex.qty));
  }

  const record = {
    id: String(slip.id || "ret-" + crypto.randomBytes(4).toString("hex")),
    shopId: req.session.shopId,
    no: String(slip.no || ("RET-" + (db.returns.length + 1))),
    origBillNo: Number(slip.origBillNo || 0),
    date: Number(slip.date) || Date.now(),
    name: String(slip.name || ""),
    phone: String(slip.phone || ""),
    reason: String(slip.reason || ""),
    returnedLines,
    exchangeLines,
    retCredit: Number(slip.retCredit || 0),
    exTotal: Number(slip.exTotal || 0),
    netDiff: Number(slip.netDiff || 0)
  };
  db.returns.unshift(record);
  saveDisk();
  res.status(201).json({ ok: true, slip: record, id: record.id });
});

router.get("/purchases", requireAuth, (req, res) => {
  res.json({ ok: true, buys: db.buys.filter((p) => p.shopId === req.session.shopId) });
});

router.post("/purchases", requireAuth, (req, res) => {
  if (!hasPerm(req.session, "buy")) return res.status(403).json({ ok: false, error: "खरीद दर्ज करने की अनुमति नहीं है" });
  const b = req.body || {};
  const p = b.purchase && typeof b.purchase === "object" ? b.purchase : b;
  const qty = Number(p.qty || 0);
  const cost = Number(p.cost || 0);
  const itemId = p.item || p.itemId || null;

  if (itemId && qty > 0) {
    const it = db.items.find((x) => x.id === itemId && x.shopId === req.session.shopId);
    if (it) {
      if (Array.isArray(it.variants) && it.variants.length) {
        it.variants[0].stock = (Number(it.variants[0].stock) || 0) + qty;
        if (cost > 0) it.variants[0].cost = cost;
        it.stock = it.variants.reduce((s, v) => s + (Number(v.stock) || 0), 0);
      } else {
        it.stock = (Number(it.stock) || 0) + qty;
        if (cost > 0) it.cost = cost;
      }
    }
  }

  const record = {
    id: String(p.id || "buy-" + crypto.randomBytes(4).toString("hex")),
    shopId: req.session.shopId,
    item: itemId,
    name: String(p.name || "").trim(),
    varLabel: String(p.varLabel || "").trim(),
    qty,
    cost,
    sup: String(p.sup || p.agencyName || "").trim(),
    contactName: String(p.contactName || "").trim(),
    contactPhone: String(p.contactPhone || "").trim(),
    date: Number(p.date) || Date.now()
  };
  db.buys.unshift(record);
  saveDisk();
  res.status(201).json({ ok: true, purchase: record, id: record.id });
});

router.get("/khata", requireAuth, (req, res) => {
  const sid = req.session.shopId;
  const map = {};
  for (const b of db.bills.filter((x) => x.shopId === sid)) {
    const key = b.phone || b.name;
    if (!key) continue;
    const entry = map[key] || { key, name: b.name, phone: b.phone, due: 0 };
    entry.due += (Number(b.total) || 0) - (Number(b.paid) || 0);
    if (b.name) entry.name = b.name;
    if (b.phone) entry.phone = b.phone;
    map[key] = entry;
  }
  for (const pay of db.pays.filter((x) => x.shopId === sid)) {
    if (map[pay.key]) map[pay.key].due -= Number(pay.amount) || 0;
  }
  res.json({ ok: true, ledger: Object.values(map).sort((a, b) => b.due - a.due) });
});

router.post("/khata/settle", requireAuth, (req, res) => {
  if (!hasPerm(req.session, "collect")) return res.status(403).json({ ok: false, error: "उधारी जमा लेने की अनुमति नहीं है" });
  const b = req.body || {};
  const key = String(b.key || "").trim();
  const amount = Number(b.amount || 0);
  const billIds = Array.isArray(b.billIds) ? b.billIds : [];
  for (const bill of db.bills) {
    if (bill.shopId === req.session.shopId && ((billIds.length && billIds.includes(bill.id)) || (!billIds.length && (bill.phone || bill.name) === key))) {
      bill.paid = bill.total;
    }
  }
  const rec = {
    id: String(b.id || "pay-" + crypto.randomBytes(4).toString("hex")),
    shopId: req.session.shopId,
    key,
    amount,
    date: Date.now()
  };
  db.pays.unshift(rec);
  saveDisk();
  res.status(201).json({ ok: true, payment: rec });
});

router.get("/held", requireAuth, (req, res) => {
  res.json({ ok: true, held: db.held.filter((h) => h.shopId === req.session.shopId) });
});

router.post("/held", requireAuth, (req, res) => {
  const b = req.body || {};
  const rec = {
    id: String(b.id || "held-" + crypto.randomBytes(4).toString("hex")),
    shopId: req.session.shopId,
    time: Number(b.time) || Date.now(),
    lines: Array.isArray(b.lines) ? b.lines : [],
    cu: b.cu || { n: "", p: "" },
    dc: b.dc || { t: "₹", v: 0 },
    total: Number(b.total || 0)
  };
  db.held.unshift(rec);
  saveDisk();
  res.status(201).json({ ok: true, held: rec });
});

router.delete("/held/:id", requireAuth, (req, res) => {
  db.held = db.held.filter((h) => !(h.id === req.params.id && h.shopId === req.session.shopId));
  saveDisk();
  res.json({ ok: true });
});

export default router;