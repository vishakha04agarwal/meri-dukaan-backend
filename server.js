import express from "express";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
import cors from "cors";
import unifiedPosApi from "./routes/unifiedPosApi.mjs";

const app = express();
const PORT = Number(process.env.PORT || 4000);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "15mb" }));

app.use((req, _res, next) => {
  if (req.body && typeof req.body === 'object') {
    if (req.body.shopIconDataUrl !== undefined && req.body.shop_icon_data_url === undefined) {
      req.body.shop_icon_data_url = req.body.shopIconDataUrl;
    }
    if (req.body.shop_icon_data_url !== undefined && req.body.shopIconDataUrl === undefined) {
      req.body.shopIconDataUrl = req.body.shop_icon_data_url;
    }
    if (req.body.qrDataUrl !== undefined && req.body.qr_data_url === undefined) {
      req.body.qr_data_url = req.body.qrDataUrl;
    }
    if (req.body.qr_data_url !== undefined && req.body.qrDataUrl === undefined) {
      req.body.qrDataUrl = req.body.qr_data_url;
    }
    if (req.body.invite_code && !req.body.inviteCode) {
      req.body.inviteCode = req.body.invite_code;
    }
    if (req.body.inviteCode && !req.body.invite_code) {
      req.body.invite_code = req.body.inviteCode;
    }
  }
  next();
});


app.use((req, _res, next) => {
  if (req.body && typeof req.body === 'object') {
    if (req.body.shop_name && !req.body.shopName) req.body.shopName = req.body.shop_name;
    if (req.body.shopName && !req.body.shop_name) req.body.shop_name = req.body.shopName;
    if (req.body.upi_id !== undefined && req.body.upiId === undefined) req.body.upiId = req.body.upi_id;
    if (req.body.upiId !== undefined && req.body.upi_id === undefined) req.body.upi_id = req.body.upiId;
    if (req.body.invite_code && !req.body.inviteCode) req.body.inviteCode = req.body.invite_code;
  }
  next();
});

app.use(express.urlencoded({ extended: true, limit: "15mb" }));

app.use("/api", unifiedPosApi);


// Auto-mounted Mockup POS & Khata Feature Routes
try {
  const mockupFeaturesRouter = require('./routes/mockupFeatures');
  if (typeof pool !== 'undefined') global.__MD_POOL = pool;
  app.use('/api', mockupFeaturesRouter);
} catch (e) { console.error('mockupFeatures mount warning:', e.message); }


async function ensureMeriDukaanSchemaColumns() {
  if (typeof pool === 'undefined' || !pool || typeof pool.query !== 'function') return;
  const alters = [
    "ALTER TABLE IF EXISTS shops ADD COLUMN IF NOT EXISTS shop_icon_data_url TEXT",
    "ALTER TABLE IF EXISTS shops ADD COLUMN IF NOT EXISTS qr_data_url TEXT",
    "ALTER TABLE IF EXISTS staff_invites ADD COLUMN IF NOT EXISTS expires_at BIGINT",
    "ALTER TABLE IF EXISTS staff_invites ADD COLUMN IF NOT EXISTS permissions JSONB DEFAULT '{}'::jsonb"
  ];
  for (const sql of alters) {
    try { await pool.query(sql); } catch {}
  }
}

ensureMeriDukaanSchemaColumns().catch(() => {});
app.listen(PORT, () => {
  console.log(`Meri Dukaan Backend running on http://localhost:${PORT}`);
});