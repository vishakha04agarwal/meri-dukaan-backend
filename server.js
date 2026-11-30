import express from "express";
import cors from "cors";
import unifiedPosApi from "./routes/unifiedPosApi.mjs";

const app = express();
const PORT = Number(process.env.PORT || 4000);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "15mb" }));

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

app.listen(PORT, () => {
  console.log(`Meri Dukaan Backend running on http://localhost:${PORT}`);
});