const express = require('express');
const router = express.Router();

// Expected: req.db (pg Pool) or req.app.locals.pool
function getPool(req) {
  return req.db || req.app?.locals?.pool;
}

// POST /api/returns -> Return & Exchange credit note + atomic stock update
router.post('/returns', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'Database pool not configured' });

  const client = await pool.connect();
  try {
    const {
      shopId,
      originalBillId,
      reason = '',
      returnedLines = [],
      exchangeLines = []
    } = req.body || {};

    if (!shopId || !originalBillId) {
      return res.status(400).json({ ok: false, message: 'shopId and originalBillId are required' });
    }

    await client.query('BEGIN');

    let returnCredit = 0;
    const normalizedReturned = [];
    for (const line of returnedLines) {
      const qty = Math.max(0, Number(line.qty || 0));
      const price = Math.max(0, Number(line.price || 0));
      if (qty <= 0) continue;
      const lineTotal = Number((qty * price).toFixed(2));
      returnCredit += lineTotal;
      normalizedReturned.push({ ...line, qty, price, lineTotal });

      if (line.itemId) {
        await client.query(
          'UPDATE items SET stock = COALESCE(stock, 0) + $1 WHERE id::text = $2::text AND shop_id::text = $3::text',
          [qty, String(line.itemId), String(shopId)]
        );
      }
    }

    let exchangeTotal = 0;
    const normalizedExchange = [];
    for (const ex of exchangeLines) {
      const qty = Math.max(1, Number(ex.qty || 1));
      const price = Math.max(0, Number(ex.price || 0));
      const lineTotal = Number((qty * price).toFixed(2));
      exchangeTotal += lineTotal;
      normalizedExchange.push({ ...ex, qty, price, lineTotal });

      if (ex.itemId) {
        await client.query(
          'UPDATE items SET stock = GREATEST(0, COALESCE(stock, 0) - $1) WHERE id::text = $2::text AND shop_id::text = $3::text',
          [qty, String(ex.itemId), String(shopId)]
        );
      }
    }

    returnCredit = Number(returnCredit.toFixed(2));
    exchangeTotal = Number(exchangeTotal.toFixed(2));
    const netDiff = Number((exchangeTotal - returnCredit).toFixed(2));
    const slipNo = 'RET-' + Date.now().toString(36).toUpperCase();

    const { rows } = await client.query(
      `INSERT INTO bill_returns (
         shop_id, slip_no, original_bill_id, reason,
         returned_items, exchange_items, return_credit, exchange_total, net_diff
       )
       VALUES ($1::uuid, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)
       RETURNING *`,
      [
        String(shopId),
        slipNo,
        String(originalBillId),
        String(reason),
        JSON.stringify(normalizedReturned),
        JSON.stringify(normalizedExchange),
        returnCredit,
        exchangeTotal,
        netDiff
      ]
    );

    await client.query('COMMIT');
    return res.status(201).json({
      ok: true,
      slip: rows[0],
      settlementType: netDiff < 0 ? 'REFUND_TO_CUSTOMER' : netDiff > 0 ? 'COLLECT_EXTRA' : 'SETTLED'
    });
  } catch (err) {
    await client.query('ROLLBACK');
    return next(err);
  } finally {
    client.release();
  }
});

// GET /api/returns?shopId=... -> List return/exchange credit notes
router.get('/returns', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'Database pool not configured' });

  try {
    const { shopId } = req.query;
    if (!shopId) return res.status(400).json({ ok: false, message: 'shopId query param is required' });

    const { rows } = await pool.query(
      'SELECT * FROM bill_returns WHERE shop_id::text = $1::text ORDER BY created_at DESC LIMIT 200',
      [String(shopId)]
    );
    return res.json({ ok: true, returns: rows });
  } catch (err) {
    return next(err);
  }
});

// POST /api/khata/settle -> Record partial or selected bill settlement
router.post('/khata/settle', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'Database pool not configured' });

  try {
    const {
      shopId,
      customerId,
      settledBillIds = [],
      paymentMode = 'CASH',
      amountPaid = 0,
      note = ''
    } = req.body || {};

    if (!shopId || !customerId || Number(amountPaid) <= 0) {
      return res.status(400).json({
        ok: false,
        message: 'shopId, customerId, and positive amountPaid are required'
      });
    }

    const { rows } = await pool.query(
      `INSERT INTO khata_settlements (
         shop_id, customer_id, settled_bill_ids, payment_mode, amount_paid, note
       )
       VALUES ($1::uuid, $2, $3::jsonb, $4, $5, $6)
       RETURNING *`,
      [
        String(shopId),
        String(customerId),
        JSON.stringify(settledBillIds),
        String(paymentMode).toUpperCase(),
        Number(amountPaid),
        String(note)
      ]
    );

    return res.status(201).json({ ok: true, settlement: rows[0] });
  } catch (err) {
    return next(err);
  }
});

// GET /api/reports/galla?shopId=...&date=YYYY-MM-DD -> Daily cash drawer & return summary
router.get('/reports/galla', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'Database pool not configured' });

  try {
    const { shopId, date } = req.query;
    if (!shopId) return res.status(400).json({ ok: false, message: 'shopId query param is required' });

    const targetDate = date || new Date().toISOString().slice(0, 10);

    const returnsRes = await pool.query(
      `SELECT
         COALESCE(SUM(return_credit), 0) AS total_return_credit,
         COALESCE(SUM(exchange_total), 0) AS total_exchange_sales,
         COALESCE(SUM(CASE WHEN net_diff < 0 THEN ABS(net_diff) ELSE 0 END), 0) AS cash_refunds_out,
         COALESCE(SUM(CASE WHEN net_diff > 0 THEN net_diff ELSE 0 END), 0) AS extra_collected_in
       FROM bill_returns
       WHERE shop_id::text = $1::text
         AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = $2::date`,
      [String(shopId), String(targetDate)]
    );

    const khataRes = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN payment_mode = 'CASH' THEN amount_paid ELSE 0 END), 0) AS khata_cash_in,
         COALESCE(SUM(CASE WHEN payment_mode != 'CASH' THEN amount_paid ELSE 0 END), 0) AS khata_digital_in
       FROM khata_settlements
       WHERE shop_id::text = $1::text
         AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = $2::date`,
      [String(shopId), String(targetDate)]
    );

    return res.json({
      ok: true,
      date: targetDate,
      returns: returnsRes.rows[0],
      khataSettlements: khataRes.rows[0]
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;