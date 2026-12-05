// Kết luận và phân tích một tháng. Hàm thuần: không đọc DB, không dùng AI.
// Mọi so sánh tính theo TB/ngày rồi quy về đúng số ngày đã có, để tháng đang chạy không bị so với cả tháng.
const { buildRevenueForecast, isTetDay, addMonths, daysInMonth, datesOfMonth, classify, pct } = require('./revenueForecast');
const { makePauseChecker, pausesWithin, pauseText } = require('./facilityPauses');

const MIN_DAYS = 5;             // Ít hơn thì chưa kết luận
const FULL_MONTH_MIN_DAYS = 20;
const COVERAGE = 0.8;           // Kỳ so sánh phải có ít nhất 80% số ngày
const CORE_FACILITIES = ['41', 'ACE', 'PA']; // Có số từ 01/2025, dùng để so lịch sử không lẫn cơ sở mới mở
const UNUSUAL_DAY_PCT = 20;
const MAX_UNUSUAL_DAYS = 5;
const MAX_CHECKS = 5;

const DAY_MS = 86400000;
const toUtc = (date) => Date.parse(`${date}T00:00:00Z`);
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);
const weekdayOf = (date) => new Date(toUtc(date)).getUTCDay();
const isWeekendNight = (date) => weekdayOf(date) === 5 || weekdayOf(date) === 6; // T6, T7 giống Heatmap KPI
const sum = (arr) => arr.reduce((a, b) => a + b, 0);
const median = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round1 = (x) => Math.round(x * 10) / 10;
const fmt = (v) => Math.round(v).toLocaleString('vi-VN');
const signed = (v) => (v >= 0 ? `+${fmt(v)}` : `−${fmt(-v)}`);
const pctText = (v) => `${String(v).replace('.', ',').replace('-', '')}%`;
const fmtPct = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${pctText(v)}`;
const monthLabel = (m) => `T${m.slice(5)}/${m.slice(0, 4)}`;
const dayLabel = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;

const indexRows = (rows) => {
    const out = {};
    for (const r of rows) {
        const revenue = Number(r.revenue) || 0;
        if (revenue <= 0) continue;
        (out[r.facility_code] = out[r.facility_code] || {})[r.date] = { revenue, tickets: Number(r.tickets) || 0, fromFile: !!r.from_file };
    }
    return out;
};

// Số của một cơ sở trong tháng, chỉ tính tới ngày thứ lastDay
const period = (series, month, lastDay) => {
    const dates = datesOfMonth(month).slice(0, lastDay).filter(d => series && series[d]);
    return {
        days: dates.length,
        revenue: sum(dates.map(d => series[d].revenue)),
        tickets: sum(dates.map(d => series[d].tickets)),
        // Ngày chỉ có báo cáo hằng ngày thì không có số vé, không tách được vé và giá
        hasTickets: dates.length > 0 && dates.every(d => series[d].tickets > 0),
    };
};

// So tháng với một kỳ gốc: đóng góp từng cơ sở, tách do số vé và do thu/vé
const compareWith = (byFacility, month, baseMonth, lastDay, flatBandPct) => {
    const baseLastDay = Math.min(lastDay, daysInMonth(baseMonth));
    const facilities = [];
    const excluded = [];
    for (const code of Object.keys(byFacility).sort()) {
        const now = period(byFacility[code], month, lastDay);
        if (!now.days) continue;
        const base = period(byFacility[code], baseMonth, baseLastDay);
        if (base.days < baseLastDay * COVERAGE) { excluded.push(code); continue; }
        const scale = now.days / base.days;
        const baseRevenue = base.revenue * scale;
        const baseTickets = base.tickets * scale;
        const row = {
            facility: code, revenue: now.revenue, baseRevenue, delta: now.revenue - baseRevenue,
            changePct: pct(now.revenue, baseRevenue), volumeEffect: null, priceEffect: null,
        };
        if (now.hasTickets && base.hasTickets) {
            const p1 = now.revenue / now.tickets;
            const p0 = baseRevenue / baseTickets;
            row.volumeEffect = (now.tickets - baseTickets) * (p0 + p1) / 2;
            row.priceEffect = (p1 - p0) * (baseTickets + now.tickets) / 2;
        }
        facilities.push(row);
    }
    if (!facilities.length) return null;
    const revenue = sum(facilities.map(f => f.revenue));
    const baseRevenue = sum(facilities.map(f => f.baseRevenue));
    const split = facilities.every(f => f.volumeEffect !== null);
    const changePct = pct(revenue, baseRevenue);
    const weekendNights = (m, n) => datesOfMonth(m).slice(0, n).filter(isWeekendNight).length;
    return {
        month: baseMonth, revenue, baseRevenue, delta: revenue - baseRevenue, changePct,
        trend: classify(changePct, flatBandPct),
        volumeEffect: split ? sum(facilities.map(f => f.volumeEffect)) : null,
        priceEffect: split ? sum(facilities.map(f => f.priceEffect)) : null,
        facilities: facilities.sort((a, b) => b.delta - a.delta),
        excluded,
        weekendNights: weekendNights(month, lastDay),
        baseWeekendNights: weekendNights(baseMonth, baseLastDay),
    };
};

// TB/ngày từng tháng và hạng của tháng đang xem
const historyOf = (byFacility, codes, month, lastDay) => {
    const perDay = (m, limit) => {
        const list = codes.map(c => period(byFacility[c], m, limit)).filter(p => p.days > 0);
        return list.length ? sum(list.map(p => p.revenue / p.days)) : null;
    };
    const months = new Set();
    for (const c of codes) {
        for (const d of Object.keys(byFacility[c] || {})) months.add(d.slice(0, 7));
    }
    const list = [...months].filter(m => m < month).sort()
        .filter(m => codes.some(c => period(byFacility[c], m, 31).days >= FULL_MONTH_MIN_DAYS))
        .map(m => ({ month: m, perDay: perDay(m, 31) }));
    const current = perDay(month, lastDay);
    if (current === null) return null;
    const all = [...list, { month, perDay: current }];
    const sorted = [...all].sort((a, b) => b.perDay - a.perDay);
    let streak = 0;
    for (let i = all.length - 1; i > 0; i--) {
        const dir = Math.sign(all[i].perDay - all[i - 1].perDay);
        if (!dir || (streak && Math.sign(streak) !== dir)) break;
        streak += dir;
    }
    return {
        perDay: current, rank: sorted.findIndex(x => x.month === month) + 1, total: all.length,
        best: sorted[0], runnerUp: sorted[1] || null,
        average: list.length ? sum(list.map(x => x.perDay)) / list.length : null,
        streak, // >0: số tháng tăng liên tiếp, <0: số tháng giảm liên tiếp
    };
};

const chainByDate = (byFacility) => {
    const out = {};
    for (const series of Object.values(byFacility)) {
        for (const [d, x] of Object.entries(series)) out[d] = (out[d] || 0) + x.revenue;
    }
    return out;
};

const weeksOf = (chain, month, lastDay) => {
    const weeks = [];
    for (const [from, to] of [[1, 7], [8, 14], [15, 21], [22, 28], [29, 31]]) {
        const dates = datesOfMonth(month).slice(from - 1, Math.min(to, lastDay)).filter(d => chain[d]);
        if (!dates.length) continue;
        const perDay = sum(dates.map(d => chain[d])) / dates.length;
        const prev = weeks[weeks.length - 1];
        // Cụm chưa đủ 7 ngày thì không đủ thứ trong tuần nên không so với tuần trước
        const comparable = prev && dates.length === 7 && prev.days === 7;
        weeks.push({ from, to: Number(dates[dates.length - 1].slice(8)), days: dates.length, perDay, changePct: comparable ? pct(perDay, prev.perDay) : null });
    }
    return weeks;
};

const dayTypesOf = (chain, month, lastDay) => {
    const dates = datesOfMonth(month).slice(0, lastDay).filter(d => chain[d]);
    const avg = (list) => (list.length ? sum(list.map(d => chain[d])) / list.length : null);
    return { weekend: avg(dates.filter(isWeekendNight)), weekday: avg(dates.filter(d => !isWeekendNight(d))) };
};

// Ngày lệch từ 20% so với trung vị 8 ngày cùng thứ liền trước
const unusualDaysOf = (chain, month, lastDay) => datesOfMonth(month).slice(0, lastDay)
    .filter(d => chain[d] && !isTetDay(d))
    .map(d => {
        const before = [];
        for (let w = 1; w <= 8; w++) {
            const p = fromUtc(toUtc(d) - w * 7 * DAY_MS);
            if (chain[p] && !isTetDay(p)) before.push(chain[p]);
        }
        if (before.length < 4) return null;
        const usual = median(before);
        return { date: d, revenue: chain[d], usual, changePct: pct(chain[d], usual) };
    })
    .filter(x => x && Math.abs(x.changePct) >= UNUSUAL_DAY_PCT)
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, MAX_UNUSUAL_DAYS);

const kpiOf = (kpi, byFacility, month, lastDay) => {
    if (!kpi) return null;
    const facilities = [];
    for (const item of Object.values(kpi.data)) {
        const code = String(item?.name || '').normalize('NFC').trim().toUpperCase().replace(/^DUBAI\s*/, '');
        const series = byFacility[code];
        if (!series) continue;
        const dates = datesOfMonth(month).slice(0, lastDay).filter(d => series[d]);
        const target = sum(dates.map(d => Number(isWeekendNight(d) ? item.weekend_target : item.weekday_target) || 0));
        if (target > 0) {
            const actual = sum(dates.map(d => series[d].revenue));
            facilities.push({ facility: code, target, actual, pct: round1((actual / target) * 100) });
        }
    }
    if (!facilities.length) return null;
    const target = sum(facilities.map(f => f.target));
    const actual = sum(facilities.map(f => f.actual));
    return { target, actual, appliedFrom: kpi.appliedFrom, pct: round1((actual / target) * 100), facilities: facilities.sort((a, b) => a.pct - b.pct) };
};

const isCommission = (category) => /^hh/i.test(String(category || '').trim());

const expensesOf = (expenses, month, previous) => {
    if (!expenses) return null;
    const one = (m) => {
        const daily = expenses.daily.filter(r => r.month === m);
        if (!daily.length) return null;
        const items = expenses.items.filter(i => i.month === m && isCommission(i.category));
        const revenue = sum(daily.map(r => r.revenue));
        const expense = sum(daily.map(r => r.expense));
        const ratio = (e, r) => (r ? round1((e / r) * 100) : null);
        return {
            revenue, expense, net: revenue - expense, ratioPct: ratio(expense, revenue),
            commission: sum(items.map(i => i.amount)),
            lastDate: daily.map(r => r.last_date).sort().pop(),
            byFacility: Object.fromEntries(daily.map(r => [r.facility_code, {
                expense: r.expense, ratioPct: ratio(r.expense, r.revenue),
                commission: sum(items.filter(i => i.facility_code === r.facility_code).map(i => i.amount)),
            }])),
        };
    };
    const now = one(month);
    if (!now) return null;
    const before = one(previous);
    return { ...now, previousRatioPct: before ? before.ratioPct : null, previousByFacility: before ? before.byFacility : {} };
};

// Dự đoán làm trước ngày đầu tháng: ưu tiên bản đã lưu, không có thì tính lại từ số trước tháng đó
const openingForecast = (rows, snapshots, month, flatBandPct, pauses) => {
    const latest = {};
    for (const s of snapshots || []) {
        if (s.target_month !== month || s.made_on >= `${month}-01`) continue;
        if (!latest[s.facility_code] || s.made_on > latest[s.facility_code].made_on) latest[s.facility_code] = s;
    }
    if (latest.ALL) {
        return {
            source: 'saved', madeOn: latest.ALL.made_on,
            forecast: Number(latest.ALL.forecast), low: Number(latest.ALL.low), high: Number(latest.ALL.high),
            facilities: Object.values(latest).filter(s => s.facility_code !== 'ALL')
                .map(s => ({ facility: s.facility_code, forecast: Number(s.forecast) })),
        };
    }
    const today = fromUtc(toUtc(`${month}-01`) - DAY_MS);
    const f = buildRevenueForecast(rows, { today, flatBandPct, pauses }).next;
    if (f.chain.forecast === null || f.baseMonths.length < 3) return null;
    return {
        source: 'recomputed', madeOn: today, forecast: f.chain.forecast, low: f.chain.low, high: f.chain.high,
        facilities: f.facilities.filter(r => r.forecast !== null).map(r => ({ facility: r.facility, forecast: r.forecast })),
    };
};

// Cơ sở mới mở không có trong dự đoán thì không tính vào phần đúng sai
const reviewForecast = (opening, outlookFacilities) => {
    if (!opening) return null;
    const actualOf = Object.fromEntries(outlookFacilities.filter(r => r.daysWithData > 0).map(r => [r.facility, r.forecast]));
    const facilities = opening.facilities
        .filter(f => actualOf[f.facility] !== undefined)
        .map(f => ({ ...f, actual: actualOf[f.facility], gap: actualOf[f.facility] - f.forecast }))
        .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
    if (!facilities.length) return null;
    const actual = sum(facilities.map(f => f.actual));
    const complete = facilities.length === opening.facilities.length;
    return {
        source: opening.source, madeOn: opening.madeOn, forecast: opening.forecast, low: opening.low, high: opening.high,
        actual, errorPct: pct(opening.forecast, actual),
        withinBand: complete ? actual >= opening.low && actual <= opening.high : null,
        facilities,
    };
};

const TREND_WORD = { up: 'tăng', flat: 'bằng', down: 'giảm' };

const writeSummary = (c) => {
    const lines = [];
    const pausedNote = () => {
        if (c.paused.length) lines.push(`${c.paused.map(pauseText).join('; ')}. Phần so sánh chỉ tính các ngày cơ sở mở cửa; ngày nghỉ không phải thiếu số.`);
    };
    const provisional = c.status === 'provisional';
    const head = provisional
        ? `Tạm tính ${c.lastDay} ngày đầu ${monthLabel(c.month)}: doanh thu ${fmt(c.revenue)}`
        : `${monthLabel(c.month)} đã chốt: doanh thu ${fmt(c.revenue)}`;
    const y = c.vsLastYear;
    if (y) {
        const excluded = y.excluded.length ? `, không tính ${y.excluded.join(', ')} vì chưa đủ năm trước` : '';
        lines.push(`${head}, ${TREND_WORD[y.trend]} so với cùng kỳ năm trước (${fmtPct(y.changePct)}${excluded}).`);
    } else {
        lines.push(`${head}. Chưa có cùng kỳ năm trước để so.`);
    }
    if (provisional && c.outlook.forecast !== null) {
        lines.push(`Cả tháng đang hướng tới ${fmt(c.outlook.forecast)}, khoảng ${fmt(c.outlook.low)} đến ${fmt(c.outlook.high)}.`);
    }
    const main = y || c.vsPrevious;
    if (main) {
        const up = main.facilities.find(f => f.delta > 0);
        const down = [...main.facilities].reverse().find(f => f.delta < 0);
        const parts = [];
        if (up) parts.push(`${up.facility} kéo lên nhiều nhất (${signed(up.delta)})`);
        if (down) parts.push(`${down.facility} kéo xuống nhiều nhất (${signed(down.delta)})`);
        if (parts.length) lines.push(`So với ${y ? 'năm trước' : monthLabel(main.month)}: ${parts.join(', ')}.`);
        if (main.volumeEffect !== null) {
            lines.push(`Phần thay đổi ${signed(main.delta)} gồm ${signed(main.volumeEffect)} do số vé và ${signed(main.priceEffect)} do tiền thu trên mỗi vé.`);
        }
    }
    if (y && c.vsPrevious) {
        lines.push(`So với ${monthLabel(c.vsPrevious.month)}: ${TREND_WORD[c.vsPrevious.trend]} (${fmtPct(c.vsPrevious.changePct)} theo trung bình/ngày).`);
    }
    if (c.history && c.history.total >= 3) {
        const h = c.history;
        const streak = h.streak >= 2 ? `, tăng ${h.streak} tháng liên tiếp` : h.streak <= -2 ? `, giảm ${-h.streak} tháng liên tiếp` : '';
        lines.push(`Trung bình ${fmt(h.perDay)}/ngày, hạng ${h.rank}/${h.total} tháng đã có số${streak}.`);
    }
    const r = c.forecastReview;
    if (r && r.withinBand === false) {
        lines.push(`Dự đoán đầu tháng ${fmt(r.forecast)} lệch ${pctText(r.errorPct)} so với ${provisional ? 'mức đang hướng tới' : 'thực tế'}, nằm ngoài khoảng dao động.`);
    }
    pausedNote();
    return lines;
};

const writeChecks = (c) => {
    const checks = [];
    if (c.lagging.length) checks.push(`Kế toán chưa nhập số của ${c.lagging.join(', ')} tới ngày mới nhất, nên mới so được tới ngày ${c.lastDay}.`);
    if (c.missingFacilities.length) checks.push(`${c.missingFacilities.join(', ')} có số tháng trước nhưng chưa có số tháng này.`);
    if (c.missing.length) {
        const list = c.missing.map(m => `${m.facility} (${m.dates.slice(0, 4).map(dayLabel).join(', ')}${m.dates.length > 4 ? ` +${m.dates.length - 4}` : ''})`);
        checks.push(`Kiểm tra ngày chưa có số: ${list.join('; ')}.`);
    }
    const lowDays = c.unusualDays.filter(d => d.changePct < 0).slice(0, 3);
    if (lowDays.length) {
        checks.push(`Ngày ${lowDays.map(d => `${dayLabel(d.date)} (${fmtPct(d.changePct)})`).join(', ')} thấp hơn mức quen của cùng thứ: xem lý do, hoặc số đã nhập đủ chưa.`);
    }
    const lastWeek = c.weeks.filter(w => w.changePct !== null).pop();
    if (lastWeek && lastWeek.changePct <= -10) checks.push(`Tuần ${lastWeek.from}–${lastWeek.to} thấp hơn tuần trước ${pctText(lastWeek.changePct)}, cần theo dõi tiếp.`);
    if (c.vsLastYear) {
        for (const f of c.vsLastYear.facilities.filter(x => x.changePct <= -10).sort((a, b) => a.delta - b.delta).slice(0, 2)) {
            checks.push(`${f.facility} giảm ${pctText(f.changePct)} so với năm trước (${signed(f.delta)}).`);
        }
    }
    for (const g of c.sources.filter(x => x.changePct !== null && x.changePct <= -30 && x.previousPerDay >= c.perDay * 0.01).slice(0, 2)) {
        checks.push(`Nguồn "${g.label}" giảm ${pctText(g.changePct)} theo trung bình/ngày so với tháng trước.`);
    }
    if (c.expenses) {
        for (const [code, e] of Object.entries(c.expenses.byFacility)) {
            const before = c.expenses.previousByFacility[code];
            if (before && e.ratioPct !== null && before.ratioPct !== null && e.ratioPct - before.ratioPct >= 2) {
                checks.push(`Chi của ${code} lên ${pctText(e.ratioPct)} doanh thu, tháng trước ${pctText(before.ratioPct)}.`);
            }
        }
    }
    const p = c.vsPrevious;
    if (p && p.trend === 'up' && p.facilities.length > 1 && p.facilities[0].delta / p.delta >= 0.7) {
        checks.push(`Mức tăng so với tháng trước chủ yếu đến từ ${p.facilities[0].facility} (${signed(p.facilities[0].delta)} trong ${signed(p.delta)}).`);
    }
    return checks.slice(0, MAX_CHECKS);
};

// rows: [{date, facility_code, revenue, tickets, from_file}]; sources: kết quả compareSourcesWithPrevious;
// expenses: {daily, items}; kpi: {appliedFrom, data} đang áp dụng cho tháng đó; snapshots: bản dự đoán đã lưu (loại 'seasonal')
// pauses: [{facility_code, start_date, end_date|null}] khoảng cơ sở tạm dừng; ngày nghỉ không phải thiếu số
function buildMonthConclusion({ month, today, rows, sources = [], expenses = null, kpi = null, snapshots = [], flatBandPct, pauses = [] }) {
    const known = (rows || []).filter(r => r.date <= today);
    const byFacility = indexRows(known);
    const previous = addMonths(month, -1);
    const total = daysInMonth(month);
    const monthDates = datesOfMonth(month);
    const monthEnd = monthDates[total - 1];
    const cutoff = today > monthEnd ? monthEnd : today;
    const isPaused = makePauseChecker(pauses);
    const pausedOn = (code, d) => !byFacility[code]?.[d] && isPaused(code, d);
    const datesIn = (code, m) => Object.keys(byFacility[code]).filter(d => d.slice(0, 7) === m).sort();
    const elapsed = monthDates.filter(d => d <= cutoff);
    // Cơ sở đang hoạt động: có số trong tháng này hoặc tháng liền trước, trừ cơ sở tạm dừng từ đầu tháng tới nay
    const pausedAllMonth = (c) => !datesIn(c, month).length && elapsed.length > 0 && elapsed.every(d => pausedOn(c, d));
    const expected = Object.keys(byFacility).filter(c => (datesIn(c, month).length || datesIn(c, previous).length) && !pausedAllMonth(c)).sort();
    const active = expected.filter(c => datesIn(c, month).length);
    const paused = pausesWithin(pauses, monthDates).filter(p => byFacility[p.facility]);
    const base = { month, previousMonth: previous, daysInMonth: total, facilities: expected, paused };
    if (!active.length) return { ...base, status: 'no_data' };

    const lastDateOf = Object.fromEntries(active.map(c => [c, datesIn(c, month).pop()]));
    // Ngày cuối đã "xong" của cơ sở: ngày có số cuối, nối thêm các ngày tạm dừng liền sau (tới hôm nay)
    const coveredLast = (c) => {
        let last = lastDateOf[c];
        for (const d of monthDates) {
            if (d <= last) continue;
            if (d > cutoff || !pausedOn(c, d)) break;
            last = d;
        }
        return last;
    };
    const coveredOf = Object.fromEntries(active.map(c => [c, coveredLast(c)]));
    const commonLast = Object.values(coveredOf).sort()[0]; // Ngày mà mọi cơ sở đều đã có số hoặc đang nghỉ
    const newestLast = Object.values(lastDateOf).sort().pop();
    const lastDay = Number(commonLast.slice(8));
    const filed = active.length === expected.length
        && active.every(c => coveredOf[c] === monthEnd && byFacility[c][lastDateOf[c]].fromFile);
    const status = filed ? 'final' : 'provisional';
    const lagging = active.filter(c => coveredOf[c] < newestLast);
    if (status === 'provisional' && lastDay < MIN_DAYS) {
        // Chưa đủ ngày để kết luận, nhưng vẫn trả số tạm tính để đầu trang có câu trả lời
        const early = active.map(c => period(byFacility[c], month, lastDay));
        return {
            ...base, status: 'too_early', lastDay, lagging,
            revenue: lastDay > 0 ? sum(early.map(p => p.revenue)) : null,
            vsPrevious: lastDay > 0 ? compareWith(byFacility, month, previous, lastDay, flatBandPct) : null,
        };
    }

    const chain = chainByDate(byFacility);
    const missing = active.map(code => {
        const first = Object.keys(byFacility[code]).sort()[0]; // Cơ sở mới mở: chỉ tính từ ngày đầu tiên có số
        return { facility: code, dates: monthDates.slice(0, lastDay).filter(d => d >= first && !byFacility[code][d] && !pausedOn(code, d)) };
    }).filter(m => m.dates.length);

    const periods = active.map(c => ({ facility: c, ...period(byFacility[c], month, lastDay) }));
    const outlook = buildRevenueForecast(known, { today: cutoff, flatBandPct, pauses });
    const cur = outlook.current;
    const nxt = outlook.next;
    const pick = ({ forecast, low, high, bandPct, yoyPct, trend, lastYear, needPerDay }) => ({ forecast, low, high, bandPct, yoyPct, trend, lastYear, needPerDay });

    const c = {
        ...base, status, lastDay, missing, lagging,
        missingFacilities: expected.filter(x => !active.includes(x)),
        revenue: sum(periods.map(p => p.revenue)),
        perDay: sum(periods.filter(p => p.days).map(p => p.revenue / p.days)),
        tickets: periods.every(p => p.hasTickets) ? sum(periods.map(p => p.tickets)) : null,
        byFacility: periods.sort((a, b) => b.revenue - a.revenue),
        outlook: { ...pick(cur.chain), why: status === 'provisional' ? cur.why : null },
        vsLastYear: compareWith(byFacility, month, addMonths(month, -12), lastDay, flatBandPct),
        vsPrevious: compareWith(byFacility, month, previous, lastDay, flatBandPct),
        history: historyOf(byFacility, Object.keys(byFacility), month, lastDay),
        coreHistory: historyOf(byFacility, CORE_FACILITIES.filter(x => byFacility[x]), month, lastDay),
        weeks: weeksOf(chain, month, lastDay),
        dayTypes: dayTypesOf(chain, month, lastDay),
        previousDayTypes: dayTypesOf(chain, previous, lastDay),
        unusualDays: unusualDaysOf(chain, month, lastDay),
        sources,
        kpi: kpiOf(kpi, byFacility, month, lastDay),
        expenses: expensesOf(expenses, month, previous),
        forecastReview: reviewForecast(openingForecast(known, snapshots, month, flatBandPct, pauses), cur.facilities),
        next: { month: nxt.month, hasTet: nxt.hasTet, ...pick(nxt.chain), why: nxt.why },
    };
    c.summary = writeSummary(c);
    c.checks = writeChecks(c);
    return c;
}

module.exports = { buildMonthConclusion };
