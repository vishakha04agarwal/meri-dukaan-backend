import { Router } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const storePath = path.join(__dirname, "..", "data", "pos-store.json");

const router = Router();

function readStore() {
  try {
    if (!fs.existsSync(storePath)) {
      return { state: null, returns: [], purchases: [], updatedAt: null };
    }
    return JSON.parse(fs.readFileSync(storePath, "utf8"));
  } catch {
    return { state: null, returns: [], purchases: [], updatedAt: null };
  }
}

function writeStore(next) {
  fs.writeFileSync(storePath, JSON.stringify(next, null, 2), "utf8");
}

router.get("/health", (req, res) => {
  res.json({ ok: true, service: "meri-dukaan-backend", time: new Date().toISOString() });
});

router.get("/sync", (req, res) => {
  const store = readStore();
  res.json({ ok: true, state: store.state || null, updatedAt: store.updatedAt || null });
});

router.post("/sync", (req, res) => {
  const incomingState = req.body && (req.body.state || req.body);
  if (!incomingState || typeof incomingState !== "object") {
    return res.status(400).json({ ok: false, error: "Invalid state payload" });
  }
  const store = readStore();
  store.state = incomingState;
  store.updatedAt = new Date().toISOString();
  writeStore(store);
  return res.json({ ok: true, updatedAt: store.updatedAt });
});

router.post("/returns", (req, res) => {
  const { slip, state } = req.body || {};
  const store = readStore();
  if (slip) store.returns = [slip, ...(store.returns || [])].slice(0, 500);
  if (state && typeof state === "object") store.state = state;
  store.updatedAt = new Date().toISOString();
  writeStore(store);
  return res.status(201).json({ ok: true, slip: slip || null, updatedAt: store.updatedAt });
});

router.post("/purchases", (req, res) => {
  const { purchase, state } = req.body || {};
  const store = readStore();
  if (purchase) store.purchases = [purchase, ...(store.purchases || [])].slice(0, 500);
  if (state && typeof state === "object") store.state = state;
  store.updatedAt = new Date().toISOString();
  writeStore(store);
  return res.status(201).json({ ok: true, purchase: purchase || null, updatedAt: store.updatedAt });
});

export default router;