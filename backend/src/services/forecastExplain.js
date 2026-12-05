// Giải thích vì sao dự đoán ra con số đó. Chỉ diễn lại các bước công thức đã tính (forecastMonth), không đoán nguyên nhân kinh doanh.

const OUTLIER_PCT = 8; // Tháng gốc lệch từ mức này so với trung bình các tháng gốc thì nêu ra
const MAX_FACILITIES = 3;

const fmt = (v) => Math.round(v).toLocaleString('vi-VN');
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}`;
const pctText = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${String(Math.abs(v)).replace('.', ',')}%`;
const monthLabel = (m) => `T${m.slice(5, 7)}/${m.slice(0, 4)}`;
const pct = (value, base) => (base ? Math.round((value / base - 1) * 1000) / 10 : null);
const total = (list, f) => list.reduce((a, x) => a + f(x), 0);
const names = (list) => list.map(r => r.facility).join(', ');
const dayLabel = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;
const pauseLabel = (p) => `${p.facility} ${p.days} ngày (từ ${dayLabel(p.from)}${p.to ? ` tới ${dayLabel(p.to)}` : ', chưa có ngày mở lại'})`;
const calendarDays = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();

const seasonalSteps = (rows, m) => {
    const base = total(rows, r => r.basis.perDay);
    const raw = base * m.daysInMonth;
    const afterTet = base * m.weight;
    const forecast = total(rows, r => r.forecast);
    const pausedLoss = total(rows, r => r.pausedLoss || 0);
    // Chỉ liệt kê từng tháng khi mọi cơ sở đều có tháng đó, nếu không các tháng không so được với nhau
    const monthOf = (r, month) => r.basis.months.find(x => x.month === month);
    const complete = rows.every(r => m.baseMonths.every(b => monthOf(r, b)));
    const months = !complete ? [] : m.baseMonths.map(b => ({
        month: b,
        perDay: total(rows, r => monthOf(r, b).perDay),
        days: Math.min(...rows.map(r => monthOf(r, b).days)),
    }));
    const steps = [];
    const list = months.length > 1 ? ` (${months.map(x => `${monthLabel(x.month)} ${fmt(x.perDay)}`).join(', ')})` : '';
    const baseTet = rows.some(r => r.basis.months.some(x => x.tetDays)) ? ', ngày Tết trong đó đã quy về ngày thường' : '';
    steps.push(`Mức gốc: trung bình ${fmt(base)}/ngày của ${m.baseMonths.map(monthLabel).join(', ')}${list}${baseTet}.`);
    steps.push(`Nhân ${m.daysInMonth} ngày của ${monthLabel(m.month)}: ${fmt(raw)}.`);
    if (Math.round(afterTet - raw) !== 0) steps.push(`Trừ đợt Tết (mỗi ngày Tết tính bằng 77% ngày thường): ${signed(afterTet - raw)}.`);
    const s = m.seasonalDetail;
    if (s) {
        steps.push(`Chỉnh theo mùa: năm trước ở ${s.facilities.join(', ')}, ${monthLabel(s.month)} đạt ${fmt(s.target)}/ngày, trung bình ${s.baseMonths.map(monthLabel).join(', ')} là ${fmt(s.base)}/ngày (${pctText(pct(s.target, s.base))}). Áp mức này: ${signed(forecast + pausedLoss - afterTet)}.`);
    } else {
        steps.push('Không chỉnh theo mùa vì thiếu số năm trước.');
    }
    if (Math.round(pausedLoss) !== 0) {
        const paused = (m.paused || []).filter(p => rows.some(r => r.facility === p.facility));
        steps.push(`Trừ ngày tạm dừng${paused.length ? ` (${paused.map(pauseLabel).join('; ')})` : ''}, mỗi ngày nghỉ tính 0 đồng: ${signed(-pausedLoss)}.`);
    }
    return { steps, months, base, forecast };
};

const rangeText = (values, unit = '') => {
    const list = [...new Set(values)].sort((a, b) => a - b);
    return list.length > 1 ? `${list[0]}–${list[list.length - 1]}${unit}` : `${list[0]}${unit}`;
};

const actualSteps = (rows) => {
    const steps = [`Đã có thật: ${fmt(total(rows, r => r.done))}.`];
    if (rows.every(r => r.basis.restDays === 0)) {
        const rested = rows.filter(r => (r.pausedDays || 0) > 0);
        const full = rows.filter(r => !rested.includes(r));
        if (!rested.length) steps.push('Các cơ sở đã đủ số mọi ngày, không còn phần ước tính.');
        else {
            const parts = [];
            if (full.length) parts.push(`${names(full)} đã có số mọi ngày`);
            parts.push(`các ngày không có số của ${names(rested)} đều là ngày nghỉ`);
            steps.push(`${parts.join(', ')}; không còn phần ước tính.`.replace(/^./, c => c.toUpperCase()));
        }
        return steps;
    }
    const pending = rows.filter(r => r.basis.restDays > 0);
    let line = `Ước tính ${rangeText(pending.map(r => r.basis.restDays))} ngày chưa có số: ${fmt(total(rows, r => r.basis.rest))}.`;
    if (pending.every(r => r.basis.priorRest !== null)) {
        const share = rangeText(pending.map(r => Math.round(r.basis.ownShare * 100)), '%');
        line += ` Chỉ theo đà tháng này thì ra ${fmt(total(pending, r => r.basis.ownRest))}, chỉ theo các tháng trước và mùa thì ra ${fmt(total(pending, r => r.basis.priorRest))}; công thức ghép hai mức, đà tháng này chiếm ${share}.`;
    } else {
        line += ' Chủ yếu theo đà tháng này vì chưa đủ số các tháng trước hoặc năm trước.';
    }
    steps.push(line);
    steps.push(pending.every(r => r.basis.weekdayAdjusted)
        ? 'Các ngày chưa có số đã chỉnh theo thứ trong tuần, học từ 6 tháng trước.'
        : 'Các ngày chưa có số chưa chỉnh đủ theo thứ trong tuần vì thiếu lịch sử.');
    return steps;
};

const versusLastYear = (m, valid) => {
    const comparable = valid.filter(r => r.lastYear !== null);
    if (m.chain.yoyPct === null || !comparable.length) return [];
    const sorted = comparable.map(r => ({ facility: r.facility, delta: r.forecast - r.lastYear })).sort((a, b) => b.delta - a.delta);
    const listOf = (items) => items.slice(0, MAX_FACILITIES).map(x => `${x.facility} ${signed(x.delta)}`).join(', ');
    const up = sorted.filter(x => Math.round(x.delta) > 0);
    const down = sorted.filter(x => Math.round(x.delta) < 0).reverse();
    const parts = [];
    if (up.length) parts.push(`kéo lên ${listOf(up)}`);
    if (down.length) parts.push(`kéo xuống ${listOf(down)}`);
    const lines = [`So với năm trước ${signed(total(sorted, x => x.delta))} (${pctText(m.chain.yoyPct)})${parts.length ? `: ${parts.join('; ')}` : ''}.`];
    if (comparable.every(r => r.method === 'seasonal' && r.basis.lastYearPerDay)) {
        const growth = pct(total(comparable, r => r.basis.perDay), total(comparable, r => r.basis.lastYearPerDay));
        lines.push(`Mức gốc so với cùng các tháng đó năm trước: ${pctText(growth)} theo trung bình/ngày (${names(comparable)}).`);
        if (m.seasonalDetail && !m.hasTet && Math.abs(growth - m.chain.yoyPct) >= 1) {
            lines.push(`${pctText(growth)} và ${pctText(m.chain.yoyPct)} khác nhau chủ yếu do mức mùa dùng chung không khớp từng cơ sở.`);
        }
    }
    return lines;
};

const bandReason = (m) => {
    const c = m.chain;
    if (c.method === 'actual_run_rate') return `Khoảng ±${c.bandPct}%: mức sai đã đo trên T04–T10/2026 khi có số tới chừng này ngày.`;
    if (m.hasTet) return `Khoảng ±${c.bandPct}%: tháng có Tết nên để rộng hơn, mức này chưa kiểm chứng được.`;
    return `Khoảng ±${c.bandPct}%: thử lại 8 tháng, mức ±6% để lọt 2 tháng nên đã nới rộng.`;
};

const risksOf = (m, valid, seasonal) => {
    const risks = [];
    if (seasonal && seasonal.months.length > 1) {
        for (const x of seasonal.months) {
            const gap = pct(x.perDay, seasonal.base);
            if (Math.abs(gap) >= OUTLIER_PCT) risks.push(`${monthLabel(x.month)} ${gap > 0 ? 'cao' : 'thấp'} hơn mức gốc ${pctText(Math.abs(gap)).replace('+', '')}, nên kéo dự đoán ${gap > 0 ? 'lên' : 'xuống'}.`);
        }
        risks.push(`Nếu chỉ lấy một tháng làm gốc: ${seasonal.months.map(x => `${monthLabel(x.month)} ra ${fmt(seasonal.forecast * (x.perDay / seasonal.base))}`).join(', ')}.`);
        const partial = seasonal.months.filter(x => x.days < calendarDays(x.month));
        if (partial.length) risks.push(`${partial.map(x => `${monthLabel(x.month)} mới có ${x.days} ngày`).join(', ')}, dự đoán sẽ đổi khi nhập thêm số.`);
    }
    if (seasonal && m.seasonalDetail) {
        const measured = m.seasonalDetail.facilities;
        const others = valid.filter(r => r.method === 'seasonal' && !measured.includes(r.facility));
        risks.push(`Mức mùa chỉ đo từ một năm${others.length ? ` ở ${measured.join(', ')} rồi áp chung cho ${names(others)}` : ''}.`);
    }
    if (m.chain.excludedFromComparison.length) risks.push(`${m.chain.excludedFromComparison.join(', ')} chưa đủ 1 năm nên không nằm trong phần so với năm trước.`);
    const skipped = m.facilities.filter(r => r.forecast === null);
    if (skipped.length) risks.push(`${names(skipped)} chưa đủ số để dự đoán nên không được cộng vào.`);
    risks.push('Công thức không biết trước sự kiện, thay đổi giá, khuyến mãi hay nhân sự.');
    return risks;
};

// m: kết quả forecastMonth. Trả null nếu chưa dự đoán được
function explainForecast(m) {
    const valid = m.facilities.filter(r => r.forecast !== null);
    if (!valid.length) return null;
    const seasonalRows = valid.filter(r => r.method === 'seasonal');
    const actualRows = valid.filter(r => r.method === 'actual_run_rate');
    const mixed = seasonalRows.length > 0 && actualRows.length > 0;
    const steps = [];
    let seasonal = null;
    const paused = m.paused || [];
    if (paused.length) steps.push(`Tạm dừng: ${paused.map(pauseLabel).join('; ')}. Ngày nghỉ tính 0 đồng, không phải thiếu số.`);
    if (actualRows.length) {
        if (mixed) {
            // Cơ sở chưa tới 5 ngày số nhưng các ngày còn lại đều nghỉ: cũng dùng số thật
            const restPaused = actualRows.filter(r => (r.daysWithData || 0) < 5 && r.remainingDays === 0);
            const enough = actualRows.filter(r => !restPaused.includes(r));
            const why = [enough.length ? `${names(enough)} đã có từ 5 ngày số` : '', restPaused.length ? `${names(restPaused)} nghỉ hết các ngày còn lại` : ''].filter(Boolean).join('; ');
            steps.push(`${why}, dựa vào số thật:`);
        }
        steps.push(...actualSteps(actualRows));
    }
    if (seasonalRows.length) {
        if (mixed) steps.push(`${names(seasonalRows)} chưa đủ 5 ngày số, dựa vào các tháng trước:`);
        seasonal = seasonalSteps(seasonalRows, m);
        steps.push(...seasonal.steps);
    }
    steps.push(`Dự đoán ${monthLabel(m.month)}: ${fmt(m.chain.forecast)}.`);
    return { steps, versusLastYear: versusLastYear(m, valid), band: bandReason(m), risks: risksOf(m, valid, seasonal) };
}

// Dạng chữ cho Cố vấn AI và bài nhận định
const formatExplain = (why) => (why ? [
    'Cách ra con số dự đoán:', ...[...why.steps, ...why.versusLastYear, why.band].map(x => `- ${x}`),
    'Điều có thể làm dự đoán sai:', ...why.risks.map(x => `- ${x}`),
] : []);

module.exports = { explainForecast, formatExplain };
