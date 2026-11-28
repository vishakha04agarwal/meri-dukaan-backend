import { Router } from "express";
import crypto from "crypto";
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
      return { state: null, updatedAt: null };
    }
    return JSON.parse(fs.readFileSync(storePath, "utf8"));
  } catch {
    return { state: null, updatedAt: null };
  }
}

function writeStore(next) {
  fs.writeFileSync(storePath, JSON.stringify(next, null, 2), "utf8");
}

function handleLogin(req, res) {
  const body = req.body || {};
  const cleanPhone = String(body.phone || body.mobile || "").trim();
  const cleanName = String(
    body.name || body.ownerName || body.shopName || (cleanPhone ? `दुकान (${cleanPhone})` : "मालिक")
  ).trim();
  const role = String(body.role || "owner").trim();
  const token = crypto.randomBytes(24).toString("hex");

  return res.json({
    ok: true,
    token,
    name: cleanName,
    phone: cleanPhone,
    role,
    user: {
      id: cleanPhone || "owner_1",
      name: cleanName,
      phone: cleanPhone,
      role,
    },
  });
}

router.post("/auth/login", handleLogin);
router.post("/login", handleLogin);

router.get("/sync", (req, res) => {
  const store = readStore();
  return res.json({
    ok: true,
    state: store.state || null,
    updatedAt: store.updatedAt || null,
  });
});

function handleSyncSave(req, res) {
  const body = req.body || {};
  const incomingState = body.state && typeof body.state === "object" ? body.state : body;
  const store = readStore();
  store.state = incomingState;
  store.updatedAt = new Date().toISOString();
  writeStore(store);
  return res.json({
    ok: true,
    updatedAt: store.updatedAt,
  });
}

router.post("/sync", handleSyncSave);
router.post("/sync/push", handleSyncSave);

export default router;