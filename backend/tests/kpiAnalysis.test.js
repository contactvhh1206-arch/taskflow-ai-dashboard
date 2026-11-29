const test = require('node:test');
const assert = require('node:assert');
const { formatKpiAnalysis } = require('../src/services/kpiAnalysis');

const A = { facility_id: 1, name: 'DUBAI 41', weekday_target: 100, weekend_target: 120 };
const B = { facility_id: 2, name: 'DUBAI PAV', weekday_target: 50, weekend_target: 50 };
const days = (n, items) => Array.from({ length: n }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, items }));
const run = (reports, extra = {}) => formatKpiAnalysis({ year: 2026, month: 11, today: '2026-11-29', appliedFrom: '2026-06', facilities: [A, B], reports, ...extra });
const both = [{ id: 1, name: 'DUBAI 41', revenue: 110 }, { id: 2, name: 'DUBAI PAV', revenue: 40 }];

test('trung bình chỉ chia cho ngày đã có số, không tính hôm nay', () => {
    const text = run(days(28, both));
    assert.match(text, /Doanh thu 28 ngày đã có số: 3\.080 /);
    assert.match(text, /Trung bình mỗi ngày đã có số: 110\/ngày/);
    assert.match(text, /chỉ tiêu của 28 ngày đó \(2\.960\): 104,1%/); // 20×100 + 8×120
    assert.match(text, /KPI cả tháng: 3\.160/);
    assert.ok(!/NaN|undefined|null|Infinity/.test(text));
});

test('so sánh tính sẵn: thứ tự chỉ tiêu, mức tăng cuối tuần, tổng', () => {
    const text = run(days(28, both));
    assert.match(text, /cao xuống thấp: DUBAI 41 100; DUBAI PAV 50\./);
    assert.match(text, /DUBAI 41 \+20%; DUBAI PAV \+0%/);
    assert.match(text, /doanh thu 4\.200 \/ chỉ tiêu các ngày đã có số 4\.360 = 96,3%/);
    assert.match(text, /doanh thu 4\.200 \/ chỉ tiêu cả tháng 4\.660 = 90,1%/);
    assert.match(text, /mọi cơ sở vượt\): DUBAI 41 \+120\./);
    assert.match(text, /mọi cơ sở hụt\): DUBAI PAV -280\./);
    assert.match(text, /DUBAI PAV 190 \(CAO HƠN 50\)/);
});

test('ngày trống ở giữa được nêu và nằm trong số ngày còn cần', () => {
    const text = run(days(28, both).filter(r => r.date !== '2026-11-10'));
    assert.match(text, /Doanh thu 27 ngày/);
    assert.match(text, /Ngày đã qua chưa có số: 10\/11/);
    assert.match(text, /trong 3 ngày chưa có số/);
    assert.ok(!/29\/11/.test(text));
});

test('tháng đã hết, tháng chưa có số, một cơ sở', () => {
    assert.match(run(days(30, both), { today: '2026-12-05' }), /✅ ĐẠT KPI\n/);
    assert.match(run(days(29, both), { today: '2026-12-05' }), /TẠM TÍNH, còn 1 ngày chưa có số/);
    const empty = run([]);
    assert.match(empty, /chỉ tiêu cả tháng 4\.660, chưa có doanh thu/);
    assert.match(empty, /CHƯA CÓ SỐ DOANH THU/);
    assert.ok(!/NaN|undefined|null|Infinity/.test(empty));
    assert.ok(!/SO SÁNH ĐÃ TÍNH SẴN \(/.test(run(days(5, both), { facilities: [A] })));
});

test('mọi ngày đã có số mà chưa đạt thì không báo cần thêm mỗi ngày', () => {
    const text = run(days(30, both), { today: '2026-11-30' });
    assert.match(text, /CHƯA ĐẠT KPI CẢ THÁNG, mọi ngày đã có số/);
    assert.ok(!/trong 0 ngày/.test(text));
});

test('ghép theo id trước, không có thì theo tên, không cộng trùng', () => {
    assert.match(run(days(1, [{ id: 1, name: 'DUBAI 41', revenue: 110 }])), /Doanh thu 1 ngày đã có số: 110 /);
    assert.match(run(days(1, [{ name: 'DUBAI 41', revenue: 70 }])), /Doanh thu 1 ngày đã có số: 70 /);
});
