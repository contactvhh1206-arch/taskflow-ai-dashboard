// Dự đoán doanh thu: hàm thuần, không đọc DB, không dùng AI, cùng dữ liệu luôn ra cùng kết quả.
// Tháng sau = TB/ngày 3 tháng gần nhất × số ngày × hệ số mùa (41, ACE, PA năm trước).
// Tháng đang chạy = số đã có + các ngày còn lại. Mức của ngày còn lại trộn giữa số tháng này và mức 3 tháng trước × mùa,
// rồi nhân theo thứ trong tuần (học từ 6 tháng trước). Càng nhiều ngày có số thì càng dựa vào tháng này.
// Ngày chưa có số không tính là 0 đồng. Ngày Tết được quy về ngày thường trước khi lấy trung bình.
// Ngày cơ sở tạm dừng (facility_pauses) thì tính 0 đồng và không bị coi là thiếu số.

const { explainForecast } = require('./forecastExplain');
const { makePauseChecker, noPause, pausesWithin } = require('./facilityPauses');

const CORE_FACILITIES = ['41', 'ACE', 'PA']; // Đủ dữ liệu từ 01/2025; PQ, PAK, PAV mở trong năm 2025
const TET_DATES = ['2025-01-29', '2026-02-17', '2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03'];
const TET_BEFORE = 7;
const TET_AFTER = 10;
const TET_WEIGHT = 0.77; // Đo được −23,5% (2025) và −23,3% (2026) trong đợt 18 ngày
const FULL_MONTH_MIN_DAYS = 20;
const NOWCAST_MIN_DAYS = 5;
const PRIOR_WEIGHT_DAYS = 6; // Mức các tháng trước nặng bằng 6 ngày số thật; thử trên T04–T10/2026
const WEEKDAY_HISTORY_DAYS = 182;
const WEEKDAY_MIN_DAYS = 56;
const SHORT_TICKETS_MIN_DAYS = 3; // Còn ít ngày hơn thì số vé thiếu/ngày phóng đại, không có ý nghĩa
const DEFAULT_FLAT_BAND_PCT = 3;

// Tháng sau: mức ±6% cũ để lọt 2/8 tháng (T05 và T11/2026) nên nới ±10%
const NEXT_BAND = { chain: 10, facility: 15 };
const NEXT_BAND_TET = { chain: 13, facility: 20 }; // Chưa kiểm chứng được, nên để rộng hơn
const NOWCAST_BANDS = [ // Đo trên T04–T10/2026: toàn chuỗi quanh lần sai nặng nhất, từng cơ sở quanh P90
    { fromDay: 25, chain: 2, facility: 5 },
    { fromDay: 20, chain: 3, facility: 8 },
    { fromDay: 15, chain: 7, facility: 12 },
    { fromDay: 10, chain: 8, facility: 13 },
    { fromDay: 5, chain: 10, facility: 18 },
];

// Thử trên 74 tuần: mức 15% báo tới 38 tuần (quá nhiều), mức 20% báo 19 tuần
const WARNING_DROP_PCT = 20;

const DAY_MS = 86400000;
const toUtc = (date) => Date.parse(`${date}T00:00:00Z`);
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);
const monthOf = (date) => date.slice(0, 7);
const pad = (n) => String(n).padStart(2, '0');

const addMonths = (month, n) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
const lastYear = (month) => addMonths(month, -12);
const daysInMonth = (month) => {
    const [y, m] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const datesOfMonth = (month) => Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${pad(i + 1)}`);

const TET_RANGES = TET_DATES.map(d => [toUtc(d) - TET_BEFORE * DAY_MS, toUtc(d) + TET_AFTER * DAY_MS]);
const isTetDay = (date) => {
    const t = toUtc(date);
    return TET_RANGES.some(([a, b]) => t >= a && t <= b);
};
const dayWeight = (date) => (isTetDay(date) ? TET_WEIGHT : 1);
const monthHasTet = (month) => datesOfMonth(month).some(isTetDay);
const monthWeight = (month) => datesOfMonth(month).reduce((a, d) => a + dayWeight(d), 0);
const datesWeight = (dates) => dates.reduce((a, d) => a + dayWeight(d), 0);

const roundPct = (x) => Math.round(x * 10) / 10;
const pct = (value, base) => (base ? roundPct((value / base - 1) * 100) : null);

const classify = (yoyPct, flatBandPct) => {
    if (yoyPct === null) return null;
    if (yoyPct > flatBandPct) return 'up';
    if (yoyPct < -flatBandPct) return 'down';
    return 'flat';
};

// { facility: { date: { revenue, tickets } } }, bỏ các ngày 0 đồng (ngày chưa có số)
const indexRows = (rows) => {
    const byFacility = {};
    for (const r of rows) {
        const revenue = Number(r.revenue) || 0;
        if (revenue <= 0) continue;
        const f = (byFacility[r.facility_code] = byFacility[r.facility_code] || {});
        f[r.date] = { revenue, tickets: Number(r.tickets) || 0 };
    }
    return byFacility;
};

const monthDays = (series, month) => Object.keys(series || {}).filter(d => monthOf(d) === month).sort();
const monthRevenue = (series, month) => monthDays(series, month).reduce((a, d) => a + series[d].revenue, 0);
const isFullMonth = (series, month) => monthDays(series, month).length >= FULL_MONTH_MIN_DAYS;

// TB/ngày đã quy Tết về ngày thường
const normalPerDay = (series, days) =>
    (days.length ? days.reduce((a, d) => a + series[d].revenue / dayWeight(d), 0) / days.length : null);

const baseMonths = (byFacility, targetMonth) => {
    const months = new Set();
    for (const series of Object.values(byFacility)) {
        for (const d of Object.keys(series)) {
            if (monthOf(d) < targetMonth) months.add(monthOf(d));
        }
    }
    return [...months]
        .filter(m => Object.values(byFacility).some(s => isFullMonth(s, m)))
        .sort()
        .slice(-3);
};

const seasonalDetail = (byFacility, targetMonth, window) => {
    const corePerDay = (month) => {
        let sum = 0;
        for (const code of CORE_FACILITIES) {
            const s = byFacility[code];
            if (!s || !isFullMonth(s, month)) return null;
            sum += normalPerDay(s, monthDays(s, month));
        }
        return sum;
    };
    const target = corePerDay(lastYear(targetMonth));
    const bases = window.map(m => corePerDay(lastYear(m)));
    if (target === null || !bases.length || bases.some(b => b === null)) return null;
    const base = bases.reduce((a, b) => a + b, 0) / bases.length;
    return { factor: target / base, target, base, month: lastYear(targetMonth), baseMonths: window.map(lastYear), facilities: CORE_FACILITIES };
};

const avgTicket = (series, window) => {
    let revenue = 0;
    let tickets = 0;
    for (const m of window) {
        for (const d of monthDays(series, m)) {
            if (series[d].tickets > 0) {
                revenue += series[d].revenue;
                tickets += series[d].tickets;
            }
        }
    }
    return tickets ? revenue / tickets : null;
};

const baseLevel = (series, window) => {
    const months = window.filter(m => isFullMonth(series, m)).map(m => {
        const days = monthDays(series, m);
        return { month: m, perDay: normalPerDay(series, days), days: days.length, tetDays: days.filter(isTetDay).length };
    });
    if (!months.length) return null;
    return { months, perDay: months.reduce((a, x) => a + x.perDay, 0) / months.length };
};

// dates: các ngày cơ sở mở cửa trong tháng (mặc định cả tháng)
const projectMonth = (series, month, window, factor, dates = datesOfMonth(month)) => {
    const level = baseLevel(series, window);
    return level && level.perDay * datesWeight(dates) * (factor === null ? 1 : factor);
};

// Số gốc để giải thích; năm trước chỉ lấy khi đủ mọi tháng gốc
const seasonalBasis = (series, window) => {
    const level = baseLevel(series, window);
    if (!level) return null;
    const before = baseLevel(series, level.months.map(x => lastYear(x.month)));
    return { ...level, lastYearPerDay: before && before.months.length === level.months.length ? before.perDay : null };
};

// Hệ số theo thứ (0 = CN), học từ 6 tháng trước tháng cần đoán; thiếu số thì coi mọi ngày như nhau
const weekdayOf = (date) => new Date(toUtc(date)).getUTCDay();
const weekdayFactors = (series, month) => {
    const start = toUtc(`${month}-01`);
    const history = Object.keys(series).filter(d => {
        const t = toUtc(d);
        return t < start && t >= start - WEEKDAY_HISTORY_DAYS * DAY_MS && !isTetDay(d);
    });
    if (history.length < WEEKDAY_MIN_DAYS) return null;
    const mean = history.reduce((a, d) => a + series[d].revenue, 0) / history.length;
    const factors = [];
    for (let w = 0; w < 7; w++) {
        const list = history.filter(d => weekdayOf(d) === w);
        if (!list.length) return null;
        factors.push(list.reduce((a, d) => a + series[d].revenue, 0) / list.length / mean);
    }
    return factors;
};

// openDates: các ngày cơ sở mở cửa (gồm mọi ngày đã có số)
const projectCurrentMonth = (series, month, days, window, factor, openDates) => {
    const factors = weekdayFactors(series, month);
    const weight = (d) => dayWeight(d) * (factors ? factors[weekdayOf(d)] : 1);
    const sumWeight = (list) => list.reduce((a, d) => a + weight(d), 0);
    const all = openDates;
    const known = new Set(days);
    const done = monthRevenue(series, month);
    const own = done / sumWeight(days);
    let level = own;
    let ownShare = 1;
    let priorLevel = null;
    const prior = factor === null ? null : projectMonth(series, month, window, factor, all);
    if (prior !== null) {
        ownShare = days.length / (days.length + PRIOR_WEIGHT_DAYS);
        priorLevel = sumWeight(all) ? prior / sumWeight(all) : 0;
        level = ownShare * own + (1 - ownShare) * priorLevel;
    }
    const restDates = all.filter(d => !known.has(d));
    const restWeight = sumWeight(restDates);
    return {
        forecast: done + level * restWeight,
        basis: {
            rest: level * restWeight, restDays: restDates.length, ownShare, ownRest: own * restWeight,
            priorRest: priorLevel === null ? null : priorLevel * restWeight, weekdayAdjusted: factors !== null,
        },
    };
};

const forecastFacility = (code, series, month, ctx) => {
    const { window, factor, flatBandPct, isPaused, today } = ctx;
    const days = monthDays(series, month);
    const known = new Set(days);
    const done = monthRevenue(series, month);
    const all = datesOfMonth(month);
    // Ngày đã có số luôn tính là mở cửa, kể cả khi nằm trong khoảng tạm dừng
    const paused = (d) => !known.has(d) && isPaused(code, d);
    const openDates = all.filter(d => !paused(d));
    const restOpen = openDates.filter(d => !known.has(d));
    // Đủ 5 ngày số, hoặc các ngày còn lại đều tạm dừng (tháng đã khép lại với số thật)
    const useActual = days.length >= NOWCAST_MIN_DAYS || (days.length > 0 && restOpen.length === 0);
    const { forecast, basis } = useActual
        ? projectCurrentMonth(series, month, days, window, factor, openDates)
        : { forecast: projectMonth(series, month, window, factor, openDates), basis: seasonalBasis(series, window) };
    // Phần mất đi vì tạm dừng, để phần giải thích tách khỏi mức mùa
    const pausedLoss = !useActual && forecast !== null && openDates.length < all.length
        ? projectMonth(series, month, window, factor) - forecast
        : 0;
    const remaining = restOpen.length;
    const lyMonth = lastYear(month);
    const ly = isFullMonth(series, lyMonth) ? monthRevenue(series, lyMonth) : null;
    const yoyPct = forecast !== null && ly !== null ? pct(forecast, ly) : null;
    const ticketPrice = avgTicket(series, window);

    let needPerDay = null;
    let shortTicketsPerDay = null;
    if (ly !== null && remaining > 0) {
        needPerDay = Math.max(0, (ly - done) / remaining);
        if (forecast !== null && ticketPrice && remaining >= SHORT_TICKETS_MIN_DAYS) {
            shortTicketsPerDay = Math.max(0, (ly - forecast) / remaining / ticketPrice);
        }
    }

    // Đếm từ đầu tháng tới ngày có số cuối cùng của cơ sở; ngày tạm dừng không phải thiếu số
    let missingDates = [];
    if (days.length) {
        missingDates = all.filter(d => d < days[days.length - 1] && !known.has(d) && !paused(d));
    }
    const pausedDates = all.filter(paused);

    return {
        facility: code,
        method: useActual ? 'actual_run_rate' : 'seasonal',
        forecast,
        done,
        daysWithData: days.length,
        // Số ngày tới hôm nay đã "xong": có số hoặc tạm dừng. Dùng cho toàn chuỗi để cơ sở nghỉ không kéo tụt
        coveredDays: days.length + pausedDates.filter(d => d <= today).length,
        remainingDays: remaining,
        pausedDays: pausedDates.length,
        pausedLoss,
        lastDataDate: days[days.length - 1] || null,
        missingDates,
        lastYear: ly,
        yoyPct,
        trend: classify(yoyPct, flatBandPct),
        needPerDay,
        shortTicketsPerDay,
        ticketPrice,
        basis,
    };
};

const bandFor = (row, month, scope) => {
    if (row.remainingDays === 0) return 0; // Không còn ngày nào phải ước tính
    if (row.method === 'actual_run_rate') {
        const days = row.coveredDays === undefined ? row.daysWithData : row.coveredDays;
        return (NOWCAST_BANDS.find(b => days >= b.fromDay) || NOWCAST_BANDS[NOWCAST_BANDS.length - 1])[scope];
    }
    return (monthHasTet(month) ? NEXT_BAND_TET : NEXT_BAND)[scope];
};

const withBand = (row, month, scope) => {
    if (row.forecast === null) return { ...row, bandPct: null, low: null, high: null };
    const bandPct = bandFor(row, month, scope);
    return { ...row, bandPct, low: row.forecast * (1 - bandPct / 100), high: row.forecast * (1 + bandPct / 100) };
};

// Toàn chuỗi = cộng các cơ sở. Chỉ so với năm trước trên các cơ sở có đủ số cả hai năm.
const chainRow = (rows, month, flatBandPct) => {
    const valid = rows.filter(r => r.forecast !== null);
    const comparable = valid.filter(r => r.lastYear !== null);
    const sum = (arr, k) => arr.reduce((a, r) => a + (r[k] || 0), 0);
    const forecastComparable = sum(comparable, 'forecast');
    const ly = comparable.length ? sum(comparable, 'lastYear') : null;
    const yoyPct = ly !== null ? pct(forecastComparable, ly) : null;
    const minDays = valid.length ? Math.min(...valid.map(r => r.coveredDays)) : 0;
    const remaining = daysInMonth(month) - minDays;
    const method = valid.length && valid.every(r => r.method === 'actual_run_rate') ? 'actual_run_rate' : 'seasonal';
    // Tính trên tổng chuỗi, không cộng từng cơ sở: cơ sở vượt bù được cho cơ sở thiếu
    const priced = comparable.filter(r => r.ticketPrice);
    const chainTickets = priced.reduce((a, r) => a + r.forecast / r.ticketPrice, 0);
    const chainPrice = chainTickets ? sum(priced, 'forecast') / chainTickets : null;
    const shortTicketsPerDay = ly !== null && chainPrice && remaining >= SHORT_TICKETS_MIN_DAYS
        ? Math.max(0, (ly - forecastComparable) / remaining / chainPrice)
        : null;
    return {
        facility: 'ALL',
        method,
        forecast: valid.length ? sum(valid, 'forecast') : null,
        done: sum(rows, 'done'),
        daysWithData: minDays,
        coveredDays: minDays,
        remainingDays: valid.some(r => r.remainingDays > 0) ? remaining : 0,
        pausedDays: 0,
        lastDataDate: rows.map(r => r.lastDataDate).filter(Boolean).sort().pop() || null,
        missingDates: [],
        lastYear: ly,
        yoyPct,
        trend: classify(yoyPct, flatBandPct),
        needPerDay: ly !== null && remaining > 0 ? Math.max(0, (ly - sum(comparable, 'done')) / remaining) : null,
        shortTicketsPerDay,
        comparedFacilities: comparable.map(r => r.facility),
        excludedFromComparison: valid.filter(r => r.lastYear === null).map(r => r.facility),
    };
};

const forecastMonth = (byFacility, month, flatBandPct, { isPaused = noPause, today = '0000-00-00', pauses = [] } = {}) => {
    const window = baseMonths(byFacility, month);
    const detail = seasonalDetail(byFacility, month, window);
    const factor = detail && detail.factor;
    const ctx = { window, factor, flatBandPct, isPaused, today };
    const raw = Object.keys(byFacility).sort().map(code => forecastFacility(code, byFacility[code], month, ctx));
    const result = {
        month,
        daysInMonth: daysInMonth(month),
        weight: monthWeight(month),
        hasTet: monthHasTet(month),
        baseMonths: window,
        seasonalFactor: factor,
        seasonalDetail: detail,
        paused: pausesWithin(pauses, datesOfMonth(month)),
        chain: withBand(chainRow(raw, month, flatBandPct), month, 'chain'),
        facilities: raw.map(r => withBand(r, month, 'facility')),
    };
    return { ...result, why: explainForecast(result) };
};

// 7 ngày gần nhất so với TB 7 ngày của 4 tuần trước đó; phải đủ số và không vướng Tết
const earlyWarnings = (byFacility, dropPct) => {
    const out = [];
    for (const [code, series] of Object.entries(byFacility)) {
        const dates = Object.keys(series).sort();
        if (!dates.length) continue;
        const last = toUtc(dates[dates.length - 1]);
        const range = (fromBack, n) => Array.from({ length: n }, (_, i) => fromUtc(last - (fromBack + i) * DAY_MS));
        const recent = range(0, 7);
        const before = range(7, 28);
        if ([...recent, ...before].some(d => isTetDay(d) || !series[d])) continue;
        const recentSum = recent.reduce((a, d) => a + series[d].revenue, 0);
        const beforeWeek = before.reduce((a, d) => a + series[d].revenue, 0) / 4;
        const changePct = pct(recentSum, beforeWeek);
        if (changePct !== null && changePct <= -dropPct) {
            out.push({ facility: code, lastDate: fromUtc(last), recentWeek: recentSum, previousWeekAvg: beforeWeek, changePct });
        }
    }
    return out;
};

// rows: [{ date: 'YYYY-MM-DD', facility_code, revenue, tickets? }]; today: 'YYYY-MM-DD' giờ Việt Nam
// pauses: [{ facility_code, start_date, end_date|null }] khoảng cơ sở tạm dừng
function buildRevenueForecast(rows, { today, flatBandPct = DEFAULT_FLAT_BAND_PCT, warningDropPct = WARNING_DROP_PCT, pauses = [] } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(today || '')) throw new Error('today phải có dạng YYYY-MM-DD');
    const known = indexRows((rows || []).filter(r => r.date <= today));
    const current = monthOf(today);
    const allDates = Object.values(known).flatMap(s => Object.keys(s)).sort();
    const opts = { isPaused: makePauseChecker(pauses), today, pauses };
    return {
        asOf: today,
        lastDataDate: allDates[allDates.length - 1] || null,
        flatBandPct,
        current: forecastMonth(known, current, flatBandPct, opts),
        next: forecastMonth(known, addMonths(current, 1), flatBandPct, opts),
        warnings: earlyWarnings(known, warningDropPct),
    };
}

// Chấm điểm: lấy bản dự đoán cuối cùng làm trước ngày đầu tháng, so với số thật của tháng đã hết
function scoreSnapshots(snapshots, rows, { today } = {}) {
    const byFacility = indexRows((rows || []).filter(r => r.date <= today));
    const currentMonth = monthOf(today);
    const latest = {};
    for (const s of snapshots || []) {
        if (s.target_month >= currentMonth || s.made_on >= `${s.target_month}-01`) continue;
        const key = `${s.target_month}|${s.facility_code}`;
        if (!latest[key] || s.made_on > latest[key].made_on) latest[key] = s;
    }
    const scored = [];
    for (const s of Object.values(latest)) {
        let actual = null;
        if (s.facility_code === 'ALL') {
            const list = Object.values(byFacility).filter(series => isFullMonth(series, s.target_month));
            if (list.length) actual = list.reduce((a, series) => a + monthRevenue(series, s.target_month), 0);
        } else if (byFacility[s.facility_code] && isFullMonth(byFacility[s.facility_code], s.target_month)) {
            actual = monthRevenue(byFacility[s.facility_code], s.target_month);
        }
        if (actual === null) continue;
        const forecast = Number(s.forecast);
        scored.push({
            month: s.target_month,
            facility: s.facility_code,
            madeOn: s.made_on,
            forecast,
            actual,
            errorPct: pct(forecast, actual),
            withinBand: actual >= Number(s.low) && actual <= Number(s.high),
        });
    }
    return scored.sort((a, b) => b.month.localeCompare(a.month) || a.facility.localeCompare(b.facility));
}

module.exports = {
    buildRevenueForecast,
    scoreSnapshots,
    isTetDay,
    addMonths,
    daysInMonth,
    datesOfMonth,
    classify,
    pct,
    DEFAULT_FLAT_BAND_PCT,
};
