import { Router } from "express";
import crypto from "crypto";

const router = Router();

router.post("/login", (req, res) => {
  const { phone, mobile, password, pin, role } = req.body || {};
  const cleanPhone = String(phone || mobile || "").trim();
  if (!cleanPhone && !password && !pin) {
    return res.status(400).json({ ok: false, error: "Phone/password or PIN required" });
  }
  const token = crypto.randomBytes(24).toString("hex");
  return res.json({
    ok: true,
    token,
    user: {
      phone: cleanPhone || "owner",
      role: role || "owner",
      loggedInAt: new Date().toISOString(),
    },
  });
});

router.post("/register", (req, res) => {
  const { phone, mobile, shopName, role } = req.body || {};
  const cleanPhone = String(phone || mobile || "").trim();
  const token = crypto.randomBytes(24).toString("hex");
  return res.status(201).json({
    ok: true,
    token,
    user: {
      phone: cleanPhone || "owner",
      shopName: shopName || "मेरी दुकान",
      role: role || "owner",
    },
  });
});

router.post("/logout", (req, res) => {
  return res.json({ ok: true });
});

export default router;