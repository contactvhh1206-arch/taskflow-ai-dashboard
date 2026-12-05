const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authGuard = require('../middlewares/authGuard');
const requireRoles = require('../middlewares/requireRoles');
const { formatConclusionBlock, hashOf, writeNarrative } = require('../services/monthNarrative');
const { getAIConfig } = require('../controllers/aiController');
const { scoreSnapshots, addMonths } = require('../services/revenueForecast');
const { buildRevenueSources } = require('../services/revenueSources');
const { computeForecast, computeConclusion, loadSourceRows, vietnamToday, TABLE_MISSING, FINANCE_READ_ROLES } = require('../services/financeInsights');

// Nhập file tổng tháng (TỔNG Txx.xlsx). Frontend đọc file và gửi dữ liệu đã bóc tách;
// backend chỉ kiểm tra hình dạng rồi thay toàn bộ dữ liệu tháng đó trong một transaction.
// Cần migration 007_finance_workbook_import.sql.
const WRITE_ROLES = ['FINANCE_DEPT', 'SUPER_ADMIN'];
const READ_ROLES = FINANCE_READ_ROLES;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const badRequest = (res, error) => res.status(400).json({ success: false, error });

// --- Cài đặt đối chiếu theo THÁNG (migration 010_finance_config_per_month.sql) ---
// Mỗi tháng có bộ riêng: giá niêm yết / dịch vụ, giá riêng theo cơ sở, mã khuyến mãi.
// Tháng chưa có bộ riêng dùng tháng gần nhất trước đó (nếu không có thì tháng sớm nhất).
const resolveConfigMonth = async (db, month) => {
    const before = await db.query('SELECT month FROM finance_config_months WHERE month <= $1 ORDER BY month DESC LIMIT 1', [month]);
    if (before.rows[0]) return before.rows[0].month;
    const after = await db.query('SELECT month FROM finance_config_months ORDER BY month ASC LIMIT 1');
    return after.rows[0]?.month || null;
};

const loadConfig = async (db, month) => {
    const sourceMonth = await resolveConfigMonth(db, month);
    if (!sourceMonth) return { month, sourceMonth: null, prices: [], promoCodes: [], priceOverrides: [] };
    const [prices, codes, overrides] = await Promise.all([
        db.query(`SELECT ticket_type, list_price, kind, name FROM finance_ticket_prices WHERE month = $1
                  ORDER BY kind DESC, list_price NULLS LAST, ticket_type`, [sourceMonth]),
        db.query('SELECT code, name FROM finance_promo_codes WHERE month = $1 ORDER BY code', [sourceMonth]),
        db.query(`SELECT ticket_type, facility_code, list_price FROM finance_ticket_price_overrides WHERE month = $1
                  ORDER BY ticket_type, facility_code`, [sourceMonth]),
    ]);
    return { month, sourceMonth, prices: prices.rows, promoCodes: codes.rows, priceOverrides: overrides.rows };
};

// Tạo bộ cài đặt riêng cho tháng bằng cách sao chép từ tháng nguồn (nếu tháng chưa có). Gọi trong transaction.
const ensureOwnConfig = async (client, month) => {
    const own = await client.query('SELECT 1 FROM finance_config_months WHERE month = $1', [month]);
    if (own.rows.length) return;
    const src = await resolveConfigMonth(client, month);
    await client.query('INSERT INTO finance_config_months (month, copied_from) VALUES ($1, $2)', [month, src]);
    if (!src) return;
    await client.query(
        `INSERT INTO finance_ticket_prices (month, ticket_type, list_price, kind, name, updated_at)
         SELECT $1, ticket_type, list_price, kind, name, NOW() FROM finance_ticket_prices WHERE month = $2`, [month, src]);
    await client.query(
        `INSERT INTO finance_promo_codes (month, code, name, updated_at)
         SELECT $1, code, name, NOW() FROM finance_promo_codes WHERE month = $2`, [month, src]);
    await client.query(
        `INSERT INTO finance_ticket_price_overrides (month, ticket_type, facility_code, list_price, updated_at)
         SELECT $1, ticket_type, facility_code, list_price, NOW() FROM finance_ticket_price_overrides WHERE month = $2`, [month, src]);
};

router.get('/config', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    const { month } = req.query;
    if (!MONTH_RE.test(month || '')) return badRequest(res, 'Tháng phải có dạng YYYY-MM');
    try {
        res.json({ success: true, data: await loadConfig(pool, month) });
    } catch (e) {
        console.error('Lỗi GET /api/finance/config:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// Lưu = thay toàn bộ cài đặt của đúng tháng đó (tháng khác không đổi)
router.put('/config', authGuard, requireRoles(...WRITE_ROLES), async (req, res) => {
    const { month, prices = [], promoCodes = [], priceOverrides = [] } = req.body || {};
    if (!MONTH_RE.test(month || '')) return badRequest(res, 'Tháng phải có dạng YYYY-MM');
    if (!Array.isArray(prices)) return badRequest(res, 'prices phải là mảng');
    if (!Array.isArray(promoCodes)) return badRequest(res, 'promoCodes phải là mảng');
    if (!Array.isArray(priceOverrides)) return badRequest(res, 'priceOverrides phải là mảng');
    for (const o of priceOverrides) {
        if (!o.ticket_type || !o.facility_code || o.list_price === null || o.list_price === '' || !(Number(o.list_price) >= 0)) {
            return badRequest(res, `Giá riêng không hợp lệ: ${JSON.stringify(o)}`);
        }
    }
    for (const p of prices) {
        const kind = p.kind || 'ticket';
        const priceOk = kind === 'service'
            ? (p.list_price === null || p.list_price === undefined || p.list_price === '' || Number(p.list_price) >= 0)
            : Number(p.list_price) >= 0 && p.list_price !== null && p.list_price !== '';
        if (!p.ticket_type || !['ticket', 'service'].includes(kind) || !priceOk) {
            return badRequest(res, `Loại vé/dịch vụ không hợp lệ: ${JSON.stringify(p)}`);
        }
    }
    for (const c of promoCodes) {
        if (!c.code || !c.name) return badRequest(res, `Mã KM không hợp lệ: ${JSON.stringify(c)}`);
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('INSERT INTO finance_config_months (month) VALUES ($1) ON CONFLICT (month) DO NOTHING', [month]);
        for (const table of ['finance_ticket_prices', 'finance_promo_codes', 'finance_ticket_price_overrides']) {
            await client.query(`DELETE FROM ${table} WHERE month = $1`, [month]);
        }
        for (const p of prices) {
            await client.query(
                `INSERT INTO finance_ticket_prices (month, ticket_type, list_price, kind, name, updated_at) VALUES ($1, $2, $3, $4, $5, NOW())
                 ON CONFLICT (month, ticket_type) DO UPDATE
                 SET list_price = EXCLUDED.list_price, kind = EXCLUDED.kind, name = EXCLUDED.name, updated_at = NOW()`,
                [
                    month,
                    String(p.ticket_type).trim().toUpperCase(),
                    p.list_price === null || p.list_price === undefined || p.list_price === '' ? null : Number(p.list_price),
                    p.kind || 'ticket',
                    p.name ? String(p.name).trim() : null,
                ]
            );
        }
        for (const c of promoCodes) {
            await client.query(
                `INSERT INTO finance_promo_codes (month, code, name, updated_at) VALUES ($1, $2, $3, NOW())
                 ON CONFLICT (month, code) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW()`,
                [month, String(c.code).trim().toUpperCase(), String(c.name).trim()]
            );
        }
        for (const o of priceOverrides) {
            await client.query(
                `INSERT INTO finance_ticket_price_overrides (month, ticket_type, facility_code, list_price, updated_at)
                 VALUES ($1, $2, $3, $4, NOW())
                 ON CONFLICT (month, ticket_type, facility_code) DO UPDATE SET list_price = EXCLUDED.list_price, updated_at = NOW()`,
                [month, String(o.ticket_type).trim().toUpperCase(), String(o.facility_code).trim().toUpperCase(), Number(o.list_price)]
            );
        }
        await client.query('COMMIT');
        res.json({ success: true });
    } catch (e) {
        await client.query('ROLLBACK');
        console.error('Lỗi PUT /api/finance/config:', e);
        res.status(500).json({ success: false, error: e.message });
    } finally {
        client.release();
    }
});

router.get('/months', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT DISTINCT ON (month) month, id, file_name, imported_by, imported_at
             FROM finance_imports ORDER BY month DESC, imported_at DESC`
        );
        res.json({ success: true, data: rows });
    } catch (e) {
        console.error('Lỗi GET /api/finance/months:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

router.get('/month', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    const { month } = req.query;
    if (!MONTH_RE.test(month || '')) return badRequest(res, 'Tháng phải có dạng YYYY-MM');
    try {
        const [daily, tickets, expenses, imports] = await Promise.all([
            pool.query(
                `SELECT to_char(date, 'YYYY-MM-DD') AS date, facility_code, ticket_count, guest_count,
                        ticket_revenue::float AS ticket_revenue, expense::float AS expense,
                        card_amount::float AS card_amount, addons
                 FROM finance_daily WHERE month = $1 ORDER BY date, facility_code`, [month]),
            pool.query(
                `SELECT to_char(date, 'YYYY-MM-DD') AS date, facility_code, ticket_type, promo_code, km, km_kind,
                        ticket_count, guest_count, revenue::float AS revenue, free_count
                 FROM finance_ticket_daily WHERE month = $1 ORDER BY date, facility_code, ticket_type`, [month]),
            pool.query(
                `SELECT id, to_char(date, 'YYYY-MM-DD') AS date, facility_code, description, amount::float AS amount, category
                 FROM finance_expense_items WHERE month = $1 ORDER BY date, facility_code, id`, [month]),
            pool.query(
                `SELECT id, file_name, imported_by, imported_at, summary, warnings
                 FROM finance_imports WHERE month = $1 ORDER BY imported_at DESC LIMIT 10`, [month]),
        ]);
        res.json({
            success: true,
            data: { daily: daily.rows, tickets: tickets.rows, expenses: expenses.rows, imports: imports.rows },
        });
    } catch (e) {
        console.error('Lỗi GET /api/finance/month:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// --- Dự đoán doanh thu (migration 011_finance_revenue_forecast.sql) ---
// Chưa chạy migration thì vẫn trả dự đoán, chỉ chưa lưu lại được và dùng mức "bằng" mặc định.
const saveSnapshots = async (forecast) => {
    const list = [forecast.current, forecast.next].flatMap(m =>
        [m.chain, ...m.facilities].filter(r => r.forecast !== null).map(r => ({
            target_month: m.month, facility_code: r.facility, forecast: r.forecast, low: r.low, high: r.high,
            last_year: r.lastYear, method: r.method,
        })));
    await pool.query(
        `INSERT INTO finance_forecast_snapshots (made_on, target_month, facility_code, forecast, low, high, last_year, method)
         SELECT $1::date, x.target_month, x.facility_code, x.forecast, x.low, x.high, x.last_year, x.method
         FROM jsonb_to_recordset($2::jsonb) AS x(target_month text, facility_code text, forecast numeric, low numeric,
              high numeric, last_year numeric, method text)
         ON CONFLICT (made_on, target_month, facility_code) DO UPDATE
         SET forecast = EXCLUDED.forecast, low = EXCLUDED.low, high = EXCLUDED.high,
             last_year = EXCLUDED.last_year, method = EXCLUDED.method`,
        [forecast.asOf, JSON.stringify(list)]
    );
};

router.get('/forecast', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    try {
        const { today, rows, forecast } = await computeForecast();

        let accuracy = [];
        let snapshotsReady = true;
        try {
            await saveSnapshots(forecast);
            const saved = await pool.query(
                `SELECT to_char(made_on, 'YYYY-MM-DD') AS made_on, target_month, facility_code, forecast::float AS forecast,
                        low::float AS low, high::float AS high
                 FROM finance_forecast_snapshots WHERE method = 'seasonal'`
            );
            accuracy = scoreSnapshots(saved.rows, rows, { today });
        } catch (e) {
            if (e.code !== TABLE_MISSING) throw e;
            snapshotsReady = false;
        }
        res.json({ success: true, data: { ...forecast, accuracy, snapshotsReady } });
    } catch (e) {
        console.error('Lỗi GET /api/finance/forecast:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

router.get('/revenue-sources', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    const { month } = req.query;
    if (!MONTH_RE.test(month || '')) return badRequest(res, 'Tháng phải có dạng YYYY-MM');
    const lyMonth = `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;
    try {
        const { tickets, days, serviceTypes } = await loadSourceRows([month, lyMonth]);
        res.json({ success: true, data: buildRevenueSources(tickets, days, { month, serviceTypes }) });
    } catch (e) {
        console.error('Lỗi GET /api/finance/revenue-sources:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

router.get('/conclusion', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    const { month } = req.query;
    if (!MONTH_RE.test(month || '')) return badRequest(res, 'Tháng phải có dạng YYYY-MM');
    try {
        res.json({ success: true, data: await computeConclusion(month) });
    } catch (e) {
        console.error('Lỗi GET /api/finance/conclusion:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// --- Nhận định AI của kết luận tháng (migration 012_finance_month_narratives.sql) ---
const loadNarrative = async (month) => {
    const { rows } = await pool.query(
        'SELECT data_hash, content, model, created_at FROM finance_month_narratives WHERE month = $1', [month]);
    return rows[0] || null;
};

const narrativeView = (row, hash) => (row
    ? { content: row.content, model: row.model, createdAt: row.created_at, stale: row.data_hash !== hash }
    : null);

// Ghi token không được làm hỏng bài viết
const logNarrativeTokens = async (user, usage) => {
    try {
        await pool.query(
            `INSERT INTO ai_token_usage_logs (user_id, username, user_role, feature, prompt_tokens, completion_tokens, total_tokens)
             VALUES ($1, $2, $3, 'month-narrative', $4, $5, $6)`,
            [user?.id || null, 'unknown', user?.role || 'unknown', usage.prompt_tokens, usage.completion_tokens, usage.total_tokens]);
    } catch (e) {
        console.error('Lỗi ghi token nhận định tháng:', e.message);
    }
};

router.get('/conclusion/narrative', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    const { month } = req.query;
    if (!MONTH_RE.test(month || '')) return badRequest(res, 'Tháng phải có dạng YYYY-MM');
    try {
        const row = await loadNarrative(month);
        // Chưa có bài thì không cần tính lại số
        const hash = row ? hashOf(formatConclusionBlock(await computeConclusion(month))) : null;
        res.json({ success: true, data: { ready: true, narrative: narrativeView(row, hash) } });
    } catch (e) {
        if (e.code === TABLE_MISSING) return res.json({ success: true, data: { ready: false, narrative: null } });
        console.error('Lỗi GET /api/finance/conclusion/narrative:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// Một tháng chỉ viết một bài cùng lúc: hai người bấm cùng lúc không tốn token hai lần
const writingMonths = new Map();

router.post('/conclusion/narrative', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    const { month } = req.body || {};
    if (!MONTH_RE.test(month || '')) return badRequest(res, 'Tháng phải có dạng YYYY-MM');
    try {
        const conclusion = await computeConclusion(month);
        if (conclusion.status !== 'final' && conclusion.status !== 'provisional') return badRequest(res, 'Tháng này chưa đủ số để viết nhận định');
        const block = formatConclusionBlock(conclusion);
        const hash = hashOf(block);
        const saved = await loadNarrative(month);
        if (saved && saved.data_hash === hash) return res.json({ success: true, data: narrativeView(saved, hash) });

        const key = `${month}|${hash}`;
        if (!writingMonths.has(key)) {
            writingMonths.set(key, (async () => {
                const { model, apiKey } = await getAIConfig();
                try {
                    const { content, usage } = await writeNarrative({ block, model, apiKey });
                    await logNarrativeTokens(req.user, usage);
                    await pool.query(
                        `INSERT INTO finance_month_narratives (month, data_hash, content, model, created_by, created_at)
                         VALUES ($1, $2, $3, $4, $5, NOW())
                         ON CONFLICT (month) DO UPDATE SET data_hash = EXCLUDED.data_hash, content = EXCLUDED.content,
                             model = EXCLUDED.model, created_by = EXCLUDED.created_by, created_at = NOW()`,
                        [month, hash, content, model, req.user?.id || null]);
                } catch (e) {
                    if (e.usage) await logNarrativeTokens(req.user, e.usage);
                    throw e;
                }
            })().finally(() => writingMonths.delete(key)));
        }
        await writingMonths.get(key);
        res.json({ success: true, data: narrativeView(await loadNarrative(month), hash) });
    } catch (e) {
        if (e.code === TABLE_MISSING) return res.status(503).json({ success: false, error: 'Chưa chạy migration 012' });
        if (e.rejected) return res.status(422).json({ success: false, error: `${e.message}. Bài này không được dùng, hãy thử lại.` });
        console.error('Lỗi POST /api/finance/conclusion/narrative:', e);
        res.status(500).json({ success: false, error: e.name === 'AbortError' ? 'AI trả lời quá lâu, hãy thử lại' : e.message });
    }
});

// Cho chuông thông báo: tháng gần nhất đã chốt (tháng này hoặc tháng liền trước)
router.get('/conclusion/closed', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    try {
        const current = vietnamToday().slice(0, 7);
        for (const month of [current, addMonths(current, -1)]) {
            const c = await computeConclusion(month);
            if (c.status === 'final') return res.json({ success: true, data: { month } });
        }
        res.json({ success: true, data: null });
    } catch (e) {
        console.error('Lỗi GET /api/finance/conclusion/closed:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// Cho chuông thông báo: chỉ đọc, không lưu bản dự đoán
router.get('/forecast/warnings', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    try {
        const { forecast } = await computeForecast();
        res.json({ success: true, data: forecast.warnings });
    } catch (e) {
        console.error('Lỗi GET /api/finance/forecast/warnings:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

router.put('/forecast/settings', authGuard, requireRoles(...WRITE_ROLES), async (req, res) => {
    const flatBandPct = Number(req.body?.flatBandPct);
    if (!(flatBandPct > 0 && flatBandPct <= 20)) return badRequest(res, 'Mức "bằng" phải lớn hơn 0 và không quá 20%');
    try {
        await pool.query(
            `INSERT INTO finance_forecast_settings (id, flat_band_pct, updated_by, updated_at) VALUES (1, $1, $2, NOW())
             ON CONFLICT (id) DO UPDATE SET flat_band_pct = EXCLUDED.flat_band_pct, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
            [flatBandPct, req.user?.username || null]
        );
        res.json({ success: true, data: { flatBandPct } });
    } catch (e) {
        console.error('Lỗi PUT /api/finance/forecast/settings:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// --- Cơ sở tạm dừng (migration 013_facility_pauses.sql) ---
// Ngày trong khoảng nghỉ không phải thiếu số: kết luận không chờ, dự đoán tính 0, heatmap ghi "Tạm dừng".
const PAUSE_FACILITIES = ['41', 'ACE', 'PQ', 'PA', 'PAV', 'PAK'];
const PAUSE_NOT_READY = 'Chưa chạy migration 013_facility_pauses.sql trên Supabase';

const readPauseBody = (body) => {
    const facility = String(body?.facility_code || '').trim().toUpperCase();
    const start = String(body?.start_date || '').trim();
    const end = body?.end_date ? String(body.end_date).trim() : null;
    const note = body?.note ? String(body.note).trim().slice(0, 300) : null;
    if (!PAUSE_FACILITIES.includes(facility)) return { error: 'Cơ sở không hợp lệ' };
    if (!DATE_RE.test(start)) return { error: 'Ngày bắt đầu phải có dạng YYYY-MM-DD' };
    if (end !== null && !DATE_RE.test(end)) return { error: 'Ngày mở lại phải có dạng YYYY-MM-DD' };
    if (end !== null && end < start) return { error: 'Ngày nghỉ cuối không được trước ngày bắt đầu' };
    return { value: { facility, start, end, note } };
};

// Hai khoảng nghỉ của cùng một cơ sở không được chồng nhau
const findOverlap = (db, { facility, start, end }, exceptId = null) => db.query(
    `SELECT id FROM facility_pauses
     WHERE facility_code = $1 AND ($4::int IS NULL OR id <> $4)
       AND start_date <= COALESCE($3::date, 'infinity'::date) AND COALESCE(end_date, 'infinity'::date) >= $2::date
     LIMIT 1`, [facility, start, end, exceptId]);

router.get('/pauses', authGuard, requireRoles(...READ_ROLES), async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT id, facility_code, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date,
                    note, created_by, to_char(updated_at, 'YYYY-MM-DD') AS updated_at
             FROM facility_pauses ORDER BY start_date DESC, facility_code`);
        res.json({ success: true, data: rows, ready: true });
    } catch (e) {
        if (e.code === TABLE_MISSING) return res.json({ success: true, data: [], ready: false });
        console.error('Lỗi GET /api/finance/pauses:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

router.post('/pauses', authGuard, requireRoles(...WRITE_ROLES), async (req, res) => {
    const { value, error } = readPauseBody(req.body);
    if (error) return badRequest(res, error);
    try {
        if ((await findOverlap(pool, value)).rows.length) return badRequest(res, `${value.facility} đã có khoảng tạm dừng trùng các ngày này`);
        const { rows } = await pool.query(
            `INSERT INTO facility_pauses (facility_code, start_date, end_date, note, created_by)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [value.facility, value.start, value.end, value.note, req.user?.username || null]);
        res.json({ success: true, data: { id: rows[0].id } });
    } catch (e) {
        if (e.code === TABLE_MISSING) return res.status(503).json({ success: false, error: PAUSE_NOT_READY });
        console.error('Lỗi POST /api/finance/pauses:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

router.put('/pauses/:id', authGuard, requireRoles(...WRITE_ROLES), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return badRequest(res, 'Mã khoảng nghỉ không hợp lệ');
    const { value, error } = readPauseBody(req.body);
    if (error) return badRequest(res, error);
    try {
        if ((await findOverlap(pool, value, id)).rows.length) return badRequest(res, `${value.facility} đã có khoảng tạm dừng trùng các ngày này`);
        const { rowCount } = await pool.query(
            `UPDATE facility_pauses SET facility_code = $2, start_date = $3, end_date = $4, note = $5, updated_at = NOW()
             WHERE id = $1`, [id, value.facility, value.start, value.end, value.note]);
        if (!rowCount) return res.status(404).json({ success: false, error: 'Không tìm thấy khoảng nghỉ này' });
        res.json({ success: true });
    } catch (e) {
        if (e.code === TABLE_MISSING) return res.status(503).json({ success: false, error: PAUSE_NOT_READY });
        console.error('Lỗi PUT /api/finance/pauses:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

router.delete('/pauses/:id', authGuard, requireRoles(...WRITE_ROLES), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return badRequest(res, 'Mã khoảng nghỉ không hợp lệ');
    try {
        const { rowCount } = await pool.query('DELETE FROM facility_pauses WHERE id = $1', [id]);
        if (!rowCount) return res.status(404).json({ success: false, error: 'Không tìm thấy khoảng nghỉ này' });
        res.json({ success: true });
    } catch (e) {
        if (e.code === TABLE_MISSING) return res.status(503).json({ success: false, error: PAUSE_NOT_READY });
        console.error('Lỗi DELETE /api/finance/pauses:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

router.post('/import', authGuard, requireRoles(...WRITE_ROLES), async (req, res) => {
    const { month, fileName, importedBy, summary, warnings, facilities, daily, tickets, expenses, reports } = req.body || {};
    if (!MONTH_RE.test(month || '')) return badRequest(res, 'Tháng phải có dạng YYYY-MM');
    if (!Array.isArray(facilities) || facilities.length === 0) return badRequest(res, 'Thiếu danh sách cơ sở');
    for (const [name, arr] of [['daily', daily], ['tickets', tickets], ['expenses', expenses], ['reports', reports]]) {
        if (!Array.isArray(arr)) return badRequest(res, `${name} phải là mảng`);
    }
    // Mọi dòng phải thuộc đúng tháng đang nhập và đúng cơ sở có trong file
    const inMonth = (d) => DATE_RE.test(d || '') && d.startsWith(month);
    const facSet = new Set(facilities);
    for (const [name, arr] of [['daily', daily], ['tickets', tickets], ['expenses', expenses]]) {
        const bad = arr.find(r => !inMonth(r.date) || !facSet.has(r.facility_code));
        if (bad) return badRequest(res, `Dòng ${name} sai tháng hoặc cơ sở: ${JSON.stringify(bad).slice(0, 200)}`);
    }
    const badReport = reports.find(r => !inMonth(r.date) || !Array.isArray(r.data));
    if (badReport) return badRequest(res, `Dòng doanh thu sai tháng: ${JSON.stringify(badReport).slice(0, 200)}`);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Tháng mới: chốt bộ cài đặt riêng (sao chép từ tháng trước) để sửa tháng khác không ảnh hưởng tháng này
        await ensureOwnConfig(client, month);
        const { rows: [imp] } = await client.query(
            `INSERT INTO finance_imports (month, file_name, imported_by, summary, warnings)
             VALUES ($1, $2, $3, $4, $5) RETURNING id, imported_at`,
            [month, fileName || null, importedBy || null, JSON.stringify(summary || {}), JSON.stringify(warnings || [])]
        );

        for (const table of ['finance_daily', 'finance_ticket_daily', 'finance_expense_items']) {
            await client.query(`DELETE FROM ${table} WHERE month = $1 AND facility_code = ANY($2)`, [month, facilities]);
        }

        await client.query(
            `INSERT INTO finance_daily (month, date, facility_code, ticket_count, guest_count, ticket_revenue, expense, card_amount, addons, import_id)
             SELECT $1, x.date::date, x.facility_code, x.ticket_count, x.guest_count, x.ticket_revenue, x.expense, x.card_amount,
                    COALESCE(x.addons, '{}'::jsonb), $3
             FROM jsonb_to_recordset($2::jsonb) AS x(date text, facility_code text, ticket_count int, guest_count int,
                  ticket_revenue numeric, expense numeric, card_amount numeric, addons jsonb)`,
            [month, JSON.stringify(daily), imp.id]
        );
        await client.query(
            `INSERT INTO finance_ticket_daily (month, date, facility_code, ticket_type, promo_code, km, km_kind,
                                               ticket_count, guest_count, revenue, free_count, import_id)
             SELECT $1, x.date::date, x.facility_code, COALESCE(x.ticket_type, ''), COALESCE(x.promo_code, ''), COALESCE(x.km, ''),
                    COALESCE(x.km_kind, ''), x.ticket_count, x.guest_count, x.revenue, x.free_count, $3
             FROM jsonb_to_recordset($2::jsonb) AS x(date text, facility_code text, ticket_type text, promo_code text, km text,
                  km_kind text, ticket_count int, guest_count int, revenue numeric, free_count int)`,
            [month, JSON.stringify(tickets), imp.id]
        );
        await client.query(
            `INSERT INTO finance_expense_items (month, date, facility_code, description, amount, category, import_id)
             SELECT $1, x.date::date, x.facility_code, x.description, x.amount, x.category, $3
             FROM jsonb_to_recordset($2::jsonb) AS x(date text, facility_code text, description text, amount numeric, category text)`,
            [month, JSON.stringify(expenses), imp.id]
        );

        // Giữ bảng doanh thu cũ (Heatmap, Nhật ký doanh thu, Cố vấn AI) đồng bộ với file tổng.
        // Không đụng created_by/timestamp/edit_history của bản ghi đã có — giống POST /api/reports.
        for (const r of reports) {
            await client.query(
                `INSERT INTO daily_financial_reports (id, date, total_revenue, data, created_by, timestamp)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (date) DO UPDATE
                 SET total_revenue = EXCLUDED.total_revenue, data = EXCLUDED.data, updated_at = CURRENT_TIMESTAMP`,
                [r.id, r.date, r.totalRevenue, JSON.stringify(r.data), r.createdBy, r.timestamp]
            );
        }

        await client.query('COMMIT');
        res.json({ success: true, data: { importId: imp.id, importedAt: imp.imported_at } });
    } catch (e) {
        await client.query('ROLLBACK');
        console.error('Lỗi POST /api/finance/import:', e);
        res.status(500).json({ success: false, error: e.message });
    } finally {
        client.release();
    }
});

module.exports = router;
