// Khối KPI cho Cố vấn AI: code tính sẵn mọi số và mọi so sánh, AI chỉ chép và giải thích.
const { countKpiDays, isKpiWeekend } = require('./kpiSettings');

const NEAR_PCT = 85;       // Từ 85% coi là gần đạt
const STRETCH_RATIO = 1.3; // Cần tới 130% chỉ tiêu thường thì còn trong sức cố gắng

const num = (v) => Math.round(v).toLocaleString('vi-VN');
const pctText = (v) => `${(Math.round(v * 10) / 10).toString().replace('.', ',')}%`;
const dayLabel = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;

// Doanh thu từng ngày của một cơ sở; ghép theo id, không có thì theo tên
const dailyRevenue = (reports, facility) => {
    const collect = (match) => {
        const days = {};
        for (const { date, items } of reports) {
            for (const item of items) {
                const revenue = Number(item.revenue) || 0;
                if (match(item) && revenue > 0) days[date] = (days[date] || 0) + revenue;
            }
        }
        return days;
    };
    const byId = collect(item => item.id !== undefined && item.id !== null && String(item.id) === String(facility.facility_id));
    return Object.keys(byId).length ? byId : collect(item => facility.name && item.name === facility.name);
};

const statusOf = (f, isOver) => {
    if (!f.monthTarget) return '⚪ KHÔNG CÓ CHỈ TIÊU KPI';
    if (!f.days) return '⚪ CHƯA CÓ SỐ DOANH THU';
    if (isOver) {
        const label = f.pctMonth >= 100 ? '✅ ĐẠT KPI' : f.pctMonth >= NEAR_PCT ? '🟡 GẦN ĐẠT KPI' : '🔴 KHÔNG ĐẠT KPI';
        return f.missing.length ? `${label} (TẠM TÍNH, còn ${f.missing.length} ngày chưa có số)` : label;
    }
    if (f.pctMonth >= 100) return '✅ ĐÃ ĐẠT KPI CẢ THÁNG';
    if (!f.missing.length) return '🔴 CHƯA ĐẠT KPI CẢ THÁNG, mọi ngày đã có số';
    const ask = `Cần ${num(f.needPerDay)}/ngày trong ${f.missing.length} ngày chưa có số (chỉ tiêu các ngày đó trung bình ${num(f.missingTarget)}/ngày)`;
    if (f.needPerDay <= f.missingTarget) return `🟢 ĐANG THEO KỊP | ${ask}`;
    if (f.needPerDay <= f.missingTarget * STRETCH_RATIO) return `🟡 CẦN CỐ GẮNG | ${ask}`;
    return `🔴 NGUY HIỂM — DƯỚI CHỈ TIÊU | ${ask}`;
};

const measure = (facility, reports, dates) => {
    const weekday = Number(facility.weekday_target) || 0;
    const weekend = Number(facility.weekend_target) || 0;
    const targetOf = (list) => list.reduce((s, d) => s + (isKpiWeekend(d) ? weekend : weekday), 0);
    const revenue = dailyRevenue(reports, facility);
    const done = dates.filter(d => revenue[d]);
    const missing = dates.filter(d => !revenue[d]);
    const actual = done.reduce((s, d) => s + revenue[d], 0);
    const monthTarget = targetOf(dates);
    const doneTarget = targetOf(done);
    return {
        name: facility.name || `Cơ sở ${facility.facility_id}`, weekday, weekend, actual, monthTarget, doneTarget, missing,
        days: done.length,
        perDay: done.length ? actual / done.length : null,
        pctMonth: monthTarget ? (actual / monthTarget) * 100 : null,
        pctDone: doneTarget ? (actual / doneTarget) * 100 : null,
        needPerDay: missing.length ? Math.max(monthTarget - actual, 0) / missing.length : 0,
        missingTarget: missing.length ? targetOf(missing) / missing.length : 0,
        uplift: weekday ? (weekend / weekday - 1) * 100 : null,
    };
};

// Các so sánh giữa cơ sở, viết sẵn để AI không tự xếp hạng hay tính phần trăm
const comparisonLines = (list) => {
    const withTarget = list.filter(f => f.monthTarget);
    if (withTarget.length < 2) return [];
    const byTarget = [...withTarget].sort((a, b) => b.weekday - a.weekday);
    const byPct = withTarget.filter(f => f.pctDone !== null).sort((a, b) => b.pctDone - a.pctDone);
    const total = (key) => withTarget.reduce((s, f) => s + f[key], 0);
    const lines = [
        '---', 'SO SÁNH ĐÃ TÍNH SẴN (chỉ được dùng các so sánh này):',
        `- Chỉ tiêu ngày thường, cao xuống thấp: ${byTarget.map(f => `${f.name} ${num(f.weekday)}`).join('; ')}.`,
        `- Chỉ tiêu cuối tuần so với ngày thường: ${withTarget.map(f => `${f.name} ${f.uplift === null ? 'không có' : `${f.uplift >= 0 ? '+' : ''}${pctText(f.uplift)}`}`).join('; ')}.`,
    ];
    if (byPct.length) lines.push(`- Đạt chỉ tiêu các ngày đã có số, cao xuống thấp: ${byPct.map(f => `${f.name} ${pctText(f.pctDone)}`).join('; ')}.`);
    if (byPct.length) {
        const gaps = byPct.map(f => ({ ...f, gap: f.actual - f.doneTarget })).sort((a, b) => b.gap - a.gap);
        const listOf = (items) => (items.length ? items.map(f => `${f.name} ${f.gap > 0 ? '+' : ''}${num(f.gap)}`).join('; ') : 'không có');
        lines.push(`- Vượt chỉ tiêu các ngày đã có số (đủ mọi cơ sở vượt): ${listOf(gaps.filter(f => f.gap >= 0))}.`);
        lines.push(`- Hụt chỉ tiêu các ngày đã có số (đủ mọi cơ sở hụt): ${listOf(gaps.filter(f => f.gap < 0).reverse())}.`);
        const actual = total('actual');
        lines.push(`- Cộng các cơ sở trên: doanh thu ${num(actual)} / chỉ tiêu các ngày đã có số ${num(total('doneTarget'))} = ${pctText((actual / total('doneTarget')) * 100)}.`);
        lines.push(`- Cộng các cơ sở trên: doanh thu ${num(actual)} / chỉ tiêu cả tháng ${num(total('monthTarget'))} = ${pctText((actual / total('monthTarget')) * 100)}.`);
    } else {
        lines.push(`- Cộng các cơ sở trên: chỉ tiêu cả tháng ${num(total('monthTarget'))}, chưa có doanh thu.`);
    }
    const chasing = withTarget.filter(f => f.days && f.missing.length && f.pctMonth < 100);
    if (chasing.length) lines.push(`- Mức cần mỗi ngày so với chỉ tiêu các ngày chưa có số: ${chasing.map(f => `${f.name} ${num(f.needPerDay)} (${f.needPerDay > f.missingTarget ? 'CAO HƠN' : 'KHÔNG cao hơn'} ${num(f.missingTarget)})`).join('; ')}.`);
    return lines;
};

// facilities: các cơ sở người hỏi được xem; reports: [{date, items}] trong tháng; today: YYYY-MM-DD giờ Việt Nam
const formatKpiAnalysis = ({ year, month, today, appliedFrom, facilities, reports }) => {
    const monthKey = `${year}-${String(month).padStart(2, '0')}`;
    const { weekday, weekend } = countKpiDays(year, month);
    const total = weekday + weekend;
    const dates = Array.from({ length: total }, (_, i) => `${monthKey}-${String(i + 1).padStart(2, '0')}`);
    const isOver = dates[total - 1] < today;
    const list = facilities.map(f => measure(f, reports, dates));
    const lines = [
        `[PHÂN TÍCH KPI DOANH THU THÁNG ${month}/${year}]`,
        `Chỉ tiêu KPI áp dụng từ tháng ${Number(appliedFrom.slice(5))}/${appliedFrom.slice(0, 4)}`,
        `Tổng số ngày trong tháng: ${total} (Ngày thường CN–T5: ${weekday} | Cuối tuần T6–T7: ${weekend})`,
        '---',
    ];
    for (const f of list) {
        lines.push(`\n${f.name}`);
        lines.push(`  Chỉ tiêu/ngày: Ngày thường (CN–T5) ${num(f.weekday)} | Cuối tuần (T6–T7) ${num(f.weekend)}`);
        lines.push(`  KPI cả tháng: ${num(f.monthTarget)}`);
        lines.push(`  Doanh thu ${f.days} ngày đã có số: ${num(f.actual)}${f.pctMonth === null ? '' : ` (${pctText(f.pctMonth)} KPI cả tháng)`}`);
        if (f.pctDone !== null) lines.push(`  So với chỉ tiêu của ${f.days} ngày đó (${num(f.doneTarget)}): ${pctText(f.pctDone)}`);
        if (f.perDay !== null) lines.push(`  Trung bình mỗi ngày đã có số: ${num(f.perDay)}/ngày`);
        const gaps = f.missing.filter(d => d < today);
        if (f.days && gaps.length) lines.push(`  Ngày đã qua chưa có số: ${gaps.map(dayLabel).join(', ')}`);
        lines.push(`  Trạng thái: ${statusOf(f, isOver)}`);
    }
    lines.push(...comparisonLines(list));
    lines.push('---');
    lines.push('[LƯU Ý CHO AI] Chép nguyên số ở trên. KHÔNG tự chia trung bình, KHÔNG tự xếp hạng, KHÔNG tự tính phần trăm hay khoảng phần trăm ngoài mục SO SÁNH ĐÃ TÍNH SẴN. Mỗi phần trăm phải đi với đúng hai số của dòng chứa nó. Chỉ đề xuất hành động khi sếp hỏi đánh giá, phương án hoặc tư vấn; đề xuất dựa trên số ở trên.');
    return lines.join('\n');
};

module.exports = { formatKpiAnalysis };
