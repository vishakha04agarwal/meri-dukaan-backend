import { Router } from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const storeDir = path.join(__dirname, "..", "data");
const storePath = path.join(storeDir, "pos-store.json");

const router = Router();
let memoryStore = { state: null, updatedAt: null };

function readStore() {
  try {
    if (fs.existsSync(storePath)) {
      const parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        memoryStore = parsed;
        return parsed;
      }
    }
  } catch (_) {}
  return memoryStore;
}

function writeStore(next) {
  memoryStore = next;
  try {
    fs.mkdirSync(storeDir, { recursive: true });
    fs.writeFileSync(storePath, JSON.stringify(next), "utf8");
  } catch (_) {
    // Keep memoryStore active even if disk write is restricted
  }
}

function handleLogin(req, res) {
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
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
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || "Login error" });
  }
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
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const incomingState = body.state && typeof body.state === "object" ? body.state : body;
    const store = readStore();
    const nextStore = {
      ...store,
      state: incomingState,
      updatedAt: new Date().toISOString(),
    };
    writeStore(nextStore);
    return res.json({
      ok: true,
      updatedAt: nextStore.updatedAt,
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || "Sync save error" });
  }
}

router.post("/sync", handleSyncSave);
router.post("/sync/push", handleSyncSave);

export default router;