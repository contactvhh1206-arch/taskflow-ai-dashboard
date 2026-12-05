const test = require('node:test');
const assert = require('node:assert');
const { makePauseChecker, pausesWithin, pauseText } = require('../src/services/facilityPauses');
const { buildRevenueForecast } = require('../src/services/revenueForecast');
const { buildMonthConclusion } = require('../src/services/monthConclusion');
const { formatExplain } = require('../src/services/forecastExplain');

const dailyRows = (code, from, to, perDay, tickets = 1, fromFile = true) => {
    const rows = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) {
        rows.push({ date: new Date(t).toISOString().slice(0, 10), facility_code: code, revenue: perDay, tickets, from_file: fromFile });
    }
    return rows;
};
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
// 41, ACE, PA đủ số từ 07/2025; PAK có số từ 07/2025 rồi nghỉ từ 04/12/2026
const history = ['41', 'ACE', 'PA', 'PAK'].flatMap(c => dailyRows(c, '2025-07-01', '2026-11-30', 100));
const PAK_PAUSE = [{ facility_code: 'PAK', start_date: '2026-12-04', end_date: null }];

test('khoảng nghỉ: có ngày kết thúc và chưa có ngày mở lại', () => {
    const paused = makePauseChecker([
        { facility_code: 'PAK', start_date: '2026-12-04', end_date: null },
        { facility_code: 'PA', start_date: '2026-12-10', end_date: '2026-12-12' },
    ]);
    assert.strictEqual(paused('PAK', '2026-12-03'), false);
    assert.strictEqual(paused('PAK', '2026-12-04'), true);
    assert.strictEqual(paused('PAK', '2027-06-01'), true);
    assert.strictEqual(paused('PA', '2026-12-12'), true);
    assert.strictEqual(paused('PA', '2026-12-13'), false);
    assert.strictEqual(paused('41', '2026-12-10'), false);
    const within = pausesWithin(PAK_PAUSE, ['2026-12-01', '2026-12-04', '2026-12-05']);
    assert.deepStrictEqual(within, [{ facility: 'PAK', from: '2026-12-04', to: null, days: 2, note: null }]);
    assert.strictEqual(pauseText(within[0]), 'PAK tạm dừng từ 04/12/2026 (chưa có ngày mở lại)');
});

test('dự đoán: ngày nghỉ tính 0, không phải thiếu số, không kéo tụt toàn chuỗi', () => {
    const rows = [
        ...history,
        ...['41', 'ACE', 'PA'].flatMap(c => dailyRows(c, '2026-12-01', '2026-12-10', 100)),
        ...dailyRows('PAK', '2026-12-01', '2026-12-03', 100),
    ];
    const f = buildRevenueForecast(rows, { today: '2026-12-10', pauses: PAK_PAUSE });
    const pak = f.current.facilities.find(r => r.facility === 'PAK');
    close(pak.forecast, 300); // chỉ 3 ngày đã có, phần còn lại nghỉ
    assert.strictEqual(pak.method, 'actual_run_rate');
    assert.strictEqual(pak.bandPct, 0);
    assert.deepStrictEqual(pak.missingDates, []);
    assert.strictEqual(pak.pausedDays, 28);
    assert.strictEqual(pak.remainingDays, 0);
    assert.strictEqual(f.current.chain.daysWithData, 10); // không bị kéo xuống 3 vì PAK
    assert.strictEqual(f.current.chain.method, 'actual_run_rate');
    assert.deepStrictEqual(f.current.paused.map(p => [p.facility, p.days]), [['PAK', 28]]);
    // Tháng sau PAK vẫn nghỉ: tính 0, phần giải thích nói rõ
    const next = f.next.facilities.find(r => r.facility === 'PAK');
    close(next.forecast, 0);
    const why = formatExplain(f.next.why).join('\n');
    assert.match(why, /Tạm dừng: PAK 31 ngày/);
    assert.match(why, /Trừ ngày tạm dừng/);
});

test('dự đoán: không có khoảng nghỉ thì ngày trống vẫn là thiếu số', () => {
    const rows = [
        ...history,
        ...['41', 'ACE', 'PA'].flatMap(c => dailyRows(c, '2026-12-01', '2026-12-10', 100)),
        ...dailyRows('PAK', '2026-12-01', '2026-12-03', 100),
        ...dailyRows('PAK', '2026-12-10', '2026-12-10', 100),
    ];
    const pak = buildRevenueForecast(rows, { today: '2026-12-10' }).current.facilities.find(r => r.facility === 'PAK');
    assert.strictEqual(pak.missingDates.length, 6);
    assert.ok(pak.forecast > 400);
});

test('dự đoán: ngày đã có số trong khoảng nghỉ vẫn được tính', () => {
    const rows = [...history, ...dailyRows('PAK', '2026-12-01', '2026-12-05', 100)];
    const pak = buildRevenueForecast(rows, { today: '2026-12-05', pauses: PAK_PAUSE }).current.facilities.find(r => r.facility === 'PAK');
    close(pak.done, 500);
    close(pak.forecast, 500);
    assert.strictEqual(pak.pausedDays, 26);
});

test('dự đoán: nghỉ vài ngày giữa tháng sau, chỉ trừ đúng những ngày đó', () => {
    const rows = ['41', 'ACE', 'PA'].flatMap(c => dailyRows(c, '2025-07-01', '2026-10-31', 100));
    const pause = [{ facility_code: '41', start_date: '2026-11-10', end_date: '2026-11-14' }];
    const f = buildRevenueForecast(rows, { today: '2026-10-31', pauses: pause });
    close(f.next.facilities.find(r => r.facility === '41').forecast, 2500);
    close(f.next.chain.forecast, 8500);
});

const build = (month, today, rows, extra = {}) => buildMonthConclusion({ month, today, rows, flatBandPct: 3, ...extra });

test('kết luận: cơ sở tạm dừng không chặn kết luận, không bị gọi là nhập chậm', () => {
    const rows = [
        ...history,
        ...['41', 'ACE', 'PA'].flatMap(c => dailyRows(c, '2026-12-01', '2026-12-10', 100)),
        ...dailyRows('PAK', '2026-12-01', '2026-12-03', 100),
    ];
    // Không biết PAK nghỉ: kẹt ở ngày 3, quy cho PAK
    const stuck = build('2026-12', '2026-12-10', rows);
    assert.strictEqual(stuck.status, 'too_early');
    assert.deepStrictEqual(stuck.lagging, ['PAK']);
    // Có khoảng nghỉ: so được tới ngày 10, PAK không thiếu số
    const c = build('2026-12', '2026-12-10', rows, { pauses: PAK_PAUSE });
    assert.strictEqual(c.status, 'provisional');
    assert.strictEqual(c.lastDay, 10);
    assert.deepStrictEqual(c.lagging, []);
    assert.deepStrictEqual(c.missing, []);
    close(c.revenue, 3 * 1000 + 300);
    assert.deepStrictEqual(c.paused.map(p => p.facility), ['PAK']);
    assert.ok(c.summary.some(l => l.includes('PAK tạm dừng từ 04/12/2026')));
    assert.ok(!c.checks.some(l => l.includes('PAK') && l.includes('chưa có số')));
});

test('kết luận: cơ sở nghỉ cả tháng không nằm trong danh sách thiếu, tháng vẫn chốt được', () => {
    const rows = [...history, ...['41', 'ACE', 'PA'].flatMap(c => dailyRows(c, '2026-12-01', '2026-12-31', 100))];
    const pause = [{ facility_code: 'PAK', start_date: '2026-11-25', end_date: null }];
    const before = build('2026-12', '2027-01-02', rows);
    assert.deepStrictEqual(before.missingFacilities, ['PAK']);
    assert.strictEqual(before.status, 'provisional');
    const c = build('2026-12', '2027-01-02', rows, { pauses: pause });
    assert.deepStrictEqual(c.missingFacilities, []);
    assert.strictEqual(c.status, 'final');
    assert.deepStrictEqual(c.paused.map(p => [p.facility, p.days]), [['PAK', 31]]);
});

test('kết luận: cơ sở nghỉ xong mở lại mà chưa nhập số thì vẫn là thiếu số', () => {
    const rows = [
        ...history,
        ...['41', 'ACE', 'PA'].flatMap(c => dailyRows(c, '2026-12-01', '2026-12-10', 100)),
        ...dailyRows('PAK', '2026-12-01', '2026-12-03', 100),
    ];
    const pause = [{ facility_code: 'PAK', start_date: '2026-12-04', end_date: '2026-12-06' }];
    const c = build('2026-12', '2026-12-10', rows, { pauses: pause });
    assert.strictEqual(c.lastDay, 6);
    assert.deepStrictEqual(c.lagging, ['PAK']);
});

test('giải thích: cơ sở mới 3 ngày số mà nghỉ hết phần còn lại không bị ghi là "đã có từ 5 ngày số"', () => {
    const rows = [
        ...history,
        ...['41', 'ACE', 'PA'].flatMap(c => dailyRows(c, '2026-12-01', '2026-12-04', 100)),
        ...dailyRows('PAK', '2026-12-01', '2026-12-03', 100),
    ];
    const f = buildRevenueForecast(rows, { today: '2026-12-05', pauses: PAK_PAUSE });
    const why = formatExplain(f.current.why).join('\n');
    assert.match(why, /PAK nghỉ hết các ngày còn lại, dựa vào số thật/);
    assert.doesNotMatch(why, /PAK đã có từ 5 ngày số/);
    assert.match(why, /Các ngày không có số của PAK đều là ngày nghỉ; không còn phần ước tính/);
    assert.doesNotMatch(why, /Các cơ sở đã đủ số mọi ngày/);
});
