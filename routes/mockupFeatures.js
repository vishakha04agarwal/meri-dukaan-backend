const express = require('express');
const router = express.Router();

function getPool(req) {
  return req.db || req.app?.locals?.pool || global.__MD_POOL;
}

async function adjustStock(client, shopId, itemId, variantId, deltaQty) {
  if (!itemId || !deltaQty) return;
  const { rows } = await client.query(
    'SELECT id, stock, variants FROM items WHERE id::text = $1::text AND shop_id::text = $2::text FOR UPDATE',
    [String(itemId), String(shopId)]
  );
  if (!rows.length) return;
  const item = rows[0];
  const variants = Array.isArray(item.variants) ? [...item.variants] : [];

  if (variantId && variants.length > 0) {
    let matched = false;
    const updatedVariants = variants.map((v) => {
      if (String(v.id || v.label) === String(variantId)) {
        matched = true;
        return { ...v, stock: Math.max(0, Number(v.stock || 0) + Number(deltaQty)) };
      }
      return v;
    });
    if (matched) {
      const totalStock = updatedVariants.reduce((sum, v) => sum + Number(v.stock || 0), 0);
      await client.query(
        'UPDATE items SET variants = $1::jsonb, stock = $2 WHERE id::text = $3::text',
        [JSON.stringify(updatedVariants), totalStock, String(itemId)]
      );
      return;
    }
  }

  await client.query(
    'UPDATE items SET stock = GREATEST(0, COALESCE(stock, 0) + $1) WHERE id::text = $2::text',
    [Number(deltaQty), String(itemId)]
  );
}

router.post('/items/:id/variants', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'DB pool missing' });
  try {
    const { shopId, variants = [] } = req.body || {};
    const totalStock = variants.reduce((s, v) => s + Math.max(0, Number(v.stock || 0)), 0);
    const { rows } = await pool.query(
      `UPDATE items
       SET variants = $1::jsonb,
           stock = CASE WHEN jsonb_array_length($1::jsonb) > 0 THEN $2 ELSE stock END
       WHERE id::text = $3::text AND ($4::text IS NULL OR shop_id::text = $4::text)
       RETURNING *`,
      [JSON.stringify(variants), totalStock, String(req.params.id), shopId ? String(shopId) : null]
    );
    return res.json({ ok: true, item: rows[0] || null });
  } catch (err) {
    return next(err);
  }
});

router.post('/returns', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'DB pool missing' });

  const client = await pool.connect();
  try {
    const {
      shopId,
      originalBillId,
      originalBillNo = '',
      reason = 'साइज / पैक बदलना',
      returnedLines = [],
      exchangeLines = []
    } = req.body || {};

    if (!shopId || !originalBillId) {
      return res.status(400).json({ ok: false, message: 'shopId aur originalBillId zaroori hain' });
    }

    await client.query('BEGIN');

    let returnCredit = 0;
    const cleanReturned = [];
    for (const r of returnedLines) {
      const qty = Math.max(0, Number(r.qty || 0));
      const price = Math.max(0, Number(r.price || 0));
      if (qty <= 0) continue;
      const lineTotal = Number((qty * price).toFixed(2));
      returnCredit += lineTotal;
      cleanReturned.push({ ...r, qty, price, lineTotal });
      await adjustStock(client, shopId, r.itemId, r.variantId, +qty);
    }

    let exchangeTotal = 0;
    const cleanExchange = [];
    for (const ex of exchangeLines) {
      const qty = Math.max(1, Number(ex.qty || 1));
      const price = Math.max(0, Number(ex.price || 0));
      const lineTotal = Number((qty * price).toFixed(2));
      exchangeTotal += lineTotal;
      cleanExchange.push({ ...ex, qty, price, lineTotal });
      await adjustStock(client, shopId, ex.itemId, ex.variantId, -qty);
    }

    returnCredit = Number(returnCredit.toFixed(2));
    exchangeTotal = Number(exchangeTotal.toFixed(2));
    const netDiff = Number((exchangeTotal - returnCredit).toFixed(2));
    const slipNo = 'RET-' + Date.now().toString(36).toUpperCase();

    const { rows } = await client.query(
      `INSERT INTO bill_returns (
         shop_id, slip_no, original_bill_id, original_bill_no, reason,
         returned_items, exchange_items, return_credit, exchange_total, net_diff
       )
       VALUES ($1::uuid, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10)
       RETURNING *`,
      [
        String(shopId),
        slipNo,
        String(originalBillId),
        String(originalBillNo || originalBillId),
        String(reason),
        JSON.stringify(cleanReturned),
        JSON.stringify(cleanExchange),
        returnCredit,
        exchangeTotal,
        netDiff
      ]
    );

    await client.query('COMMIT');
    return res.status(201).json({
      ok: true,
      slip: rows[0],
      settlementType: netDiff < 0 ? 'REFUND' : netDiff > 0 ? 'COLLECT_EXTRA' : 'SETTLED'
    });
  } catch (err) {
    await client.query('ROLLBACK');
    return next(err);
  } finally {
    client.release();
  }
});

router.get('/returns', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'DB pool missing' });
  try {
    const { shopId } = req.query;
    if (!shopId) return res.status(400).json({ ok: false, message: 'shopId required' });
    const { rows } = await pool.query(
      'SELECT * FROM bill_returns WHERE shop_id::text = $1::text ORDER BY created_at DESC LIMIT 250',
      [String(shopId)]
    );
    return res.json({ ok: true, returns: rows });
  } catch (err) {
    return next(err);
  }
});

router.patch('/purchases/:id/supplier', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'DB pool missing' });
  try {
    const { agencyName = '', contactPerson = '', contactPhone = '' } = req.body || {};
    const { rows } = await pool.query(
      `UPDATE purchases
       SET agency_name = $1, contact_person = $2, contact_phone = $3
       WHERE id::text = $4::text
       RETURNING *`,
      [String(agencyName), String(contactPerson), String(contactPhone), String(req.params.id)]
    );
    return res.json({ ok: true, purchase: rows[0] || null });
  } catch (err) {
    return next(err);
  }
});

router.post('/khata/settle', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'DB pool missing' });
  try {
    const {
      shopId,
      customerId,
      customerName = '',
      settledBillIds = [],
      paymentMode = 'CASH',
      amountPaid = 0,
      note = ''
    } = req.body || {};

    if (!shopId || !customerId || Number(amountPaid) <= 0) {
      return res.status(400).json({ ok: false, message: 'shopId, customerId, amountPaid required' });
    }

    const { rows } = await pool.query(
      `INSERT INTO khata_settlements (
         shop_id, customer_id, customer_name, settled_bill_ids, payment_mode, amount_paid, note
       )
       VALUES ($1::uuid, $2, $3, $4::jsonb, $5, $6, $7)
       RETURNING *`,
      [
        String(shopId),
        String(customerId),
        String(customerName),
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

router.get('/reports/galla', async (req, res, next) => {
  const pool = getPool(req);
  if (!pool) return res.status(500).json({ ok: false, message: 'DB pool missing' });
  try {
    const { shopId, date } = req.query;
    if (!shopId) return res.status(400).json({ ok: false, message: 'shopId required' });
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

    const slipsRes = await pool.query(
      `SELECT * FROM bill_returns
       WHERE shop_id::text = $1::text
         AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = $2::date
       ORDER BY created_at DESC`,
      [String(shopId), String(targetDate)]
    );

    return res.json({
      ok: true,
      date: targetDate,
      returns: returnsRes.rows[0],
      khataSettlements: khataRes.rows[0],
      returnSlips: slipsRes.rows
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;