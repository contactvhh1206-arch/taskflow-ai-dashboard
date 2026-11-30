const test = require('node:test');
const assert = require('node:assert');
const { buildRevenueForecast } = require('../src/services/revenueForecast');
const { formatExplain } = require('../src/services/forecastExplain');

const daily = (code, from, to, perDay) => {
    const rows = [];
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) {
        rows.push({ date: new Date(t).toISOString().slice(0, 10), facility_code: code, revenue: perDay, tickets: 0 });
    }
    return rows;
};
const core = (from, to, perDay) => ['41', 'ACE', 'PA'].flatMap(c => daily(c, from, to, perDay));
const text = (why) => formatExplain(why).join('\n');

test('tháng sau: mức gốc, nhân ngày và phần mùa cộng lại bằng dự đoán', () => {
    const rows = [...core('2025-08-01', '2025-10-31', 1000), ...core('2025-11-01', '2025-11-30', 1200), ...core('2026-08-01', '2026-10-31', 1000)];
    const m = buildRevenueForecast(rows, { today: '2026-10-31' }).next;
    const t = text(m.why);
    assert.match(t, /trung bình 3\.000\/ngày của T08\/2026, T09\/2026, T10\/2026/);
    assert.match(t, /Nhân 30 ngày của T11\/2026: 90\.000/);
    assert.match(t, /\(\+20%\)\. Áp mức này: \+18\.000/);
    assert.match(t, /Dự đoán T11\/2026: 108\.000/);
    assert.match(t, /Khoảng ±10%/);
});

test('tháng gốc bất thường và kết quả khi chỉ lấy một tháng', () => {
    const rows = [...core('2025-08-01', '2025-11-30', 1000), ...core('2026-08-01', '2026-09-30', 1000), ...core('2026-10-01', '2026-10-31', 1600)];
    const t = text(buildRevenueForecast(rows, { today: '2026-10-31' }).next.why);
    assert.match(t, /T10\/2026 cao hơn mức gốc 33,3%, nên kéo dự đoán lên/);
    assert.match(t, /T08\/2026 ra 90\.000, T09\/2026 ra 90\.000, T10\/2026 ra 144\.000/);
    assert.match(t, /41 \+6\.000, ACE \+6\.000/);
});

test('tháng đang chạy: số thật cộng phần ước tính, hai mức ghép đúng tỷ lệ', () => {
    const rows = [...core('2025-08-01', '2025-11-30', 1000), ...core('2026-05-01', '2026-10-31', 1000), ...core('2026-11-01', '2026-11-24', 1500)];
    const m = buildRevenueForecast(rows, { today: '2026-11-24' }).current;
    const t = text(m.why);
    assert.match(t, /Đã có thật: 108\.000/);
    assert.match(t, /Ước tính 6 ngày chưa có số: 25\.200\. Chỉ theo đà tháng này thì ra 27\.000, chỉ theo các tháng trước và mùa thì ra 18\.000; .* 80%/);
    assert.match(t, /Dự đoán T11\/2026: 133\.200/);
});

test('cơ sở đủ 5 ngày và cơ sở chưa đủ được tách riêng', () => {
    const rows = [...core('2026-08-01', '2026-10-31', 1000), ...daily('41', '2026-11-01', '2026-11-06', 1000)];
    const t = text(buildRevenueForecast(rows, { today: '2026-11-06' }).current.why);
    assert.match(t, /41 đã có từ 5 ngày số/);
    assert.match(t, /ACE, PA chưa đủ 5 ngày số/);
});

test('Tết tách thành bước riêng; thiếu dữ liệu không ra giá trị rỗng', () => {
    const t = text(buildRevenueForecast(core('2026-10-01', '2026-12-31', 1000), { today: '2026-12-31' }).next.why);
    assert.match(t, /Trừ đợt Tết .*: −/);
    assert.match(t, /Không chỉnh theo mùa/);
    assert.ok(!/NaN|undefined|null|Infinity/.test(t));
    assert.strictEqual(buildRevenueForecast(daily('41', '2026-10-01', '2026-10-03', 1000), { today: '2026-10-03' }).current.why, null);
    assert.deepStrictEqual(formatExplain(null), []);
});

test('tháng đã đủ số thì không còn phần ước tính', () => {
    const t = text(buildRevenueForecast(core('2026-10-01', '2026-10-31', 1000), { today: '2026-10-31' }).current.why);
    assert.match(t, /không còn phần ước tính/);
});
