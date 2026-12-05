const test = require('node:test');
const assert = require('node:assert');
const { buildMonthConclusion } = require('../src/services/monthConclusion');
const { compareSourcesWithPrevious } = require('../src/services/revenueSources');

const dailyRows = (code, from, to, perDay, tickets = 1, fromFile = true) => {
    const rows = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) {
        rows.push({ date: new Date(t).toISOString().slice(0, 10), facility_code: code, revenue: perDay, tickets, from_file: fromFile });
    }
    return rows;
};
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const build = (month, today, rows, extra = {}) => buildMonthConclusion({ month, today, rows, flatBandPct: 3, ...extra });

test('trạng thái: chưa có số, quá sớm, tạm tính, đã chốt', () => {
    const before = dailyRows('41', '2026-10-01', '2026-10-31', 100);
    assert.strictEqual(build('2026-11', '2026-11-30', before).status, 'no_data');
    assert.strictEqual(build('2026-11', '2026-11-04', [...before, ...dailyRows('41', '2026-11-01', '2026-11-04', 100)]).status, 'too_early');
    assert.strictEqual(build('2026-11', '2026-11-05', [...before, ...dailyRows('41', '2026-11-01', '2026-11-05', 100)]).status, 'provisional');
    assert.strictEqual(build('2026-11', '2026-12-01', [...before, ...dailyRows('41', '2026-11-01', '2026-11-30', 100)]).status, 'final');
});

test('chỉ chốt khi mọi cơ sở có file tổng tới ngày cuối tháng', () => {
    const before = [...dailyRows('41', '2026-10-01', '2026-10-31', 100), ...dailyRows('PQ', '2026-10-01', '2026-10-31', 100)];
    const full = dailyRows('41', '2026-11-01', '2026-11-30', 100);
    // PQ chưa có số tháng này
    const noPq = build('2026-11', '2026-12-01', [...before, ...full]);
    assert.strictEqual(noPq.status, 'provisional');
    assert.deepStrictEqual(noPq.missingFacilities, ['PQ']);
    // PQ chỉ có báo cáo hằng ngày, chưa có file
    assert.strictEqual(build('2026-11', '2026-12-01', [...before, ...full, ...dailyRows('PQ', '2026-11-01', '2026-11-30', 100, 0, false)]).status, 'provisional');
    // PQ nhập chậm: chỉ so tới ngày chung
    const slow = build('2026-11', '2026-12-01', [...before, ...full, ...dailyRows('PQ', '2026-11-01', '2026-11-20', 100)]);
    assert.strictEqual(slow.lastDay, 20);
    assert.deepStrictEqual(slow.lagging, ['PQ']);
    close(slow.revenue, 20 * 200);
});

test('so cùng số ngày: tháng đang chạy không bị so với cả tháng trước', () => {
    const c = build('2026-11', '2026-11-10', [...dailyRows('41', '2026-10-01', '2026-10-31', 100), ...dailyRows('41', '2026-11-01', '2026-11-10', 110)]);
    close(c.vsPrevious.delta, 100);
    assert.strictEqual(c.vsPrevious.changePct, 10);
    assert.strictEqual(c.vsPrevious.trend, 'up');
    assert.strictEqual(c.vsLastYear, null);
    assert.match(c.summary[0], /Tạm tính 10 ngày đầu T11\/2026/);
});

test('đóng góp từng cơ sở và tách vé/giá cộng lại đúng bằng phần thay đổi', () => {
    const c = build('2026-11', '2026-12-01', [
        ...dailyRows('41', '2025-11-01', '2025-11-30', 1000, 10), ...dailyRows('ACE', '2025-11-01', '2025-11-30', 500, 5),
        ...dailyRows('41', '2026-10-01', '2026-10-31', 1000, 10), ...dailyRows('ACE', '2026-10-01', '2026-10-31', 500, 5),
        ...dailyRows('41', '2026-11-01', '2026-11-30', 1320, 12), ...dailyRows('ACE', '2026-11-01', '2026-11-30', 400, 5),
    ]);
    const y = c.vsLastYear;
    assert.deepStrictEqual(y.facilities.map(f => f.facility), ['41', 'ACE']);
    close(y.facilities.reduce((a, f) => a + f.delta, 0), y.delta);
    close(y.volumeEffect + y.priceEffect, y.delta);
    // 41: 10→12 vé, 100→110/vé; ACE: cùng số vé, giá giảm
    close(y.facilities[0].volumeEffect, 30 * 2 * 105);
    close(y.facilities[1].volumeEffect, 0);
    assert.match(c.summary.join(' '), /41 kéo lên nhiều nhất/);
    assert.match(c.summary.join(' '), /ACE kéo xuống nhiều nhất/);
});

test('cơ sở chưa có năm trước bị loại khỏi so sánh năm, vẫn nằm trong doanh thu', () => {
    const c = build('2026-11', '2026-12-01', [
        ...dailyRows('41', '2025-11-01', '2025-11-30', 100), ...dailyRows('41', '2026-10-01', '2026-11-30', 100),
        ...dailyRows('PAV', '2026-10-01', '2026-11-30', 900),
    ]);
    assert.deepStrictEqual(c.vsLastYear.excluded, ['PAV']);
    assert.strictEqual(c.vsLastYear.changePct, 0);
    close(c.revenue, 30000);
});

test('thiếu số vé ở một ngày thì không tách vé và giá', () => {
    const c = build('2026-11', '2026-11-10', [...dailyRows('41', '2026-10-01', '2026-10-31', 100), ...dailyRows('41', '2026-11-01', '2026-11-10', 110, 0, false)]);
    assert.strictEqual(c.vsPrevious.volumeEffect, null);
    assert.strictEqual(c.tickets, null);
});

test('hạng trong lịch sử và chuỗi tăng liên tiếp', () => {
    const c = build('2026-11', '2026-12-01', [
        ...dailyRows('41', '2026-08-01', '2026-08-31', 120), ...dailyRows('41', '2026-09-01', '2026-09-30', 100),
        ...dailyRows('41', '2026-10-01', '2026-10-31', 105), ...dailyRows('41', '2026-11-01', '2026-11-30', 110),
    ]);
    assert.strictEqual(c.history.rank, 2);
    assert.strictEqual(c.history.total, 4);
    assert.strictEqual(c.history.streak, 2);
    assert.strictEqual(c.history.best.month, '2026-08');
});

test('ngày bất thường và ngày chưa có số vào mục cần kiểm tra', () => {
    const rows = [...dailyRows('41', '2026-08-01', '2026-10-31', 100), ...dailyRows('41', '2026-11-01', '2026-11-20', 100)]
        .filter(r => r.date !== '2026-11-07')
        .map(r => (r.date === '2026-11-12' ? { ...r, revenue: 60 } : r));
    const c = build('2026-11', '2026-11-20', rows);
    assert.deepStrictEqual(c.unusualDays.map(d => d.date), ['2026-11-12']);
    assert.strictEqual(c.unusualDays[0].changePct, -40);
    assert.deepStrictEqual(c.missing, [{ facility: '41', dates: ['2026-11-07'] }]);
    assert.match(c.checks.join(' '), /chưa có số: 41 \(07\/11\)/);
    assert.match(c.checks.join(' '), /12\/11 \(−40%\)/);
});

test('KPI chỉ tính ngày đã có số, T6–T7 theo chỉ tiêu cuối tuần', () => {
    const rows = [...dailyRows('41', '2026-10-01', '2026-10-31', 100), ...dailyRows('41', '2026-11-01', '2026-11-07', 100)];
    const c = build('2026-11', '2026-11-07', rows, { kpi: { appliedFrom: '2026-06', data: { a: { name: 'DUBAI 41', weekday_target: 100, weekend_target: 250 } } } });
    close(c.kpi.target, 5 * 100 + 2 * 250);
    assert.strictEqual(c.kpi.pct, 70);
    assert.strictEqual(c.kpi.appliedFrom, '2026-06');
    assert.strictEqual(build('2026-11', '2026-11-07', rows).kpi, null);
});

test('chi phí: tỷ lệ, hoa hồng và cảnh báo chi tăng', () => {
    const rows = [...dailyRows('PQ', '2026-10-01', '2026-10-31', 100), ...dailyRows('PQ', '2026-11-01', '2026-11-30', 100)];
    const expenses = {
        daily: [
            { month: '2026-11', facility_code: 'PQ', revenue: 3000, expense: 600, last_date: '2026-11-30' },
            { month: '2026-10', facility_code: 'PQ', revenue: 3100, expense: 310, last_date: '2026-10-31' },
        ],
        items: [{ month: '2026-11', facility_code: 'PQ', category: 'hH dẫn khách', amount: 400 }],
    };
    const c = build('2026-11', '2026-12-01', rows, { expenses });
    assert.strictEqual(c.expenses.net, 2400);
    assert.strictEqual(c.expenses.ratioPct, 20);
    assert.strictEqual(c.expenses.commission, 400);
    assert.match(c.checks.join(' '), /Chi của PQ lên 20% doanh thu, tháng trước 10%/);
});

test('dự đoán đúng sai: ưu tiên bản đã lưu, không lấy bản làm trong tháng', () => {
    const rows = [...dailyRows('41', '2026-08-01', '2026-10-31', 100), ...dailyRows('41', '2026-11-01', '2026-11-30', 130)];
    const snap = (made_on, facility_code, forecast) => ({ made_on, target_month: '2026-11', facility_code, forecast, low: forecast * 0.94, high: forecast * 1.06 });
    const c = build('2026-11', '2026-12-01', rows, { snapshots: [snap('2026-10-30', 'ALL', 3000), snap('2026-10-30', '41', 3000), snap('2026-11-03', 'ALL', 3900)] });
    assert.strictEqual(c.forecastReview.source, 'saved');
    assert.strictEqual(c.forecastReview.madeOn, '2026-10-30');
    assert.strictEqual(c.forecastReview.withinBand, false);
    close(c.forecastReview.facilities[0].gap, 900);
    const re = build('2026-11', '2026-12-01', rows);
    assert.strictEqual(re.forecastReview.source, 'recomputed');
    close(re.forecastReview.forecast, 3000);
});

test('tháng cũ không dùng số của các tháng sau', () => {
    const rows = [...dailyRows('41', '2026-06-01', '2026-09-30', 100), ...dailyRows('41', '2026-10-01', '2026-11-30', 900)];
    const c = build('2026-09', '2026-12-01', rows);
    assert.strictEqual(c.status, 'final');
    assert.strictEqual(c.next.month, '2026-10');
    close(c.next.forecast, 3100);
    assert.strictEqual(c.history.total, 4);
});

test('nguồn khách so tháng trước theo TB/ngày, bỏ nhóm tháng trước chưa ghi mã', () => {
    const row = (month, promo_code, km_kind, revenue) => ({ month, facility_code: '41', ticket_type: 'D', promo_code, km_kind, revenue, ticket_count: 1 });
    const days = [{ month: '2026-11', facility_code: '41', days: 10 }, { month: '2026-10', facility_code: '41', days: 31 }];
    const r = compareSourcesWithPrevious([row('2026-11', 'CM', 'percent', 50), row('2026-10', 'CM', 'percent', 310)], days, { month: '2026-11', previous: '2026-10' });
    assert.strictEqual(r[0].key, 'camapro');
    assert.strictEqual(r[0].changePct, -50);
    const days2 = [{ month: '2026-04', facility_code: '41', days: 10 }, { month: '2026-03', facility_code: '41', days: 10 }];
    const r2 = compareSourcesWithPrevious([row('2026-04', '', 'commission', 50), row('2026-03', '', 'commission', 10)], days2, { month: '2026-04', previous: '2026-03' });
    assert.deepStrictEqual(r2, []);
});

test('quá sớm vẫn trả số tạm tính và so với cùng kỳ tháng trước', () => {
    const rows = [
        ...dailyRows('41', '2026-10-01', '2026-10-31', 100),
        ...dailyRows('PQ', '2026-10-01', '2026-10-31', 50),
        ...dailyRows('41', '2026-11-01', '2026-11-04', 110),
        ...dailyRows('PQ', '2026-11-01', '2026-11-04', 40),
    ];
    const c = build('2026-11', '2026-11-04', rows);
    assert.strictEqual(c.status, 'too_early');
    close(c.revenue, 600);
    close(c.vsPrevious.changePct, 0);
    assert.deepStrictEqual(c.vsPrevious.facilities.map(f => [f.facility, f.changePct]), [['41', 10], ['PQ', -20]]);
});
