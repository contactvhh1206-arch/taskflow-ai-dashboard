// KPI "Áp dụng từ" một tháng thì dùng tiếp tới khi có bản mới hơn.

const MAX_PARSE_DEPTH = 5; // Dữ liệu cũ có thể bị stringify nhiều lần

const parseData = (data) => {
    let value = data;
    for (let i = 0; typeof value === 'string' && i < MAX_PARSE_DEPTH; i++) {
        try { value = JSON.parse(value); } catch { return null; }
    }
    return value && typeof value === 'object' ? value : null;
};

// "6/2026" hoặc "06/2026" → "2026-06"
const toMonth = (applyMonth) => {
    const m = /^\s*(\d{1,2})\/(\d{4})\s*$/.exec(String(applyMonth || ''));
    return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? `${m[2]}-${m[1].padStart(2, '0')}` : null;
};

// Bản gần nhất có tháng áp dụng không sau tháng cần xem; null khi tháng đó chưa có KPI nào
const pickKpi = (rows, month) => {
    const usable = rows
        .map(r => ({ appliedFrom: toMonth(r.apply_month), data: parseData(r.data) }))
        .filter(r => r.appliedFrom && r.appliedFrom <= month && r.data && Object.keys(r.data).length)
        .sort((a, b) => (a.appliedFrom < b.appliedFrom ? 1 : -1));
    return usable[0] || null;
};

const loadKpiForMonth = async (month) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
    const pool = require('../config/database'); // Nạp khi cần để test pickKpi không cần database
    const { rows } = await pool.query('SELECT apply_month, data FROM kpi_settings');
    return pickKpi(rows, month);
};

module.exports = { pickKpi, loadKpiForMonth };
