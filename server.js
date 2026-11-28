require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 4000;

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const adminSupabase = createClient(
  SUPABASE_URL || 'https://placeholder.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY || SUPABASE_ANON_KEY || 'placeholder'
);

const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true
  })
);
app.use(express.json({ limit: '6mb' }));

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) return res.status(401).json({ error: 'Authentication token required' });
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } }
    });
    const { data, error } = await userClient.auth.getUser(token);
    if (error || !data?.user) return res.status(401).json({ error: 'Invalid or expired session token' });
    req.user = data.user;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Failed to verify authentication' });
  }
}

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'meri-dukaan-backend', timestamp: new Date().toISOString() });
});

app.get('/api/bootstrap', requireAuth, async (req, res) => {
  try {
    const { data: shop } = await adminSupabase
      .from('shops')
      .select('*')
      .eq('owner_id', req.user.id)
      .maybeSingle();
    res.json({ user: { id: req.user.id, email: req.user.email }, shop: shop || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Meri Dukaan Backend listening on port ${PORT}`);
});
