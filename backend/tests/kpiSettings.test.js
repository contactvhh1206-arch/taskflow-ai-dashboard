const test = require('node:test');
const assert = require('node:assert');
const { pickKpi, countKpiDays } = require('../src/services/kpiSettings');

const row = (apply_month, v) => ({ apply_month, data: { a: { name: 'DUBAI 41', weekday_target: v } } });
const rows = [row('6/2026', 1), row('10/2026', 2), row('9/2026', 3), row('1/2027', 4)];
const valueOf = (month, list = rows) => pickKpi(list, month)?.data.a.weekday_target ?? null;

test('KPI không đổi thì dùng tiếp bản gần nhất trước đó', () => {
    assert.strictEqual(valueOf('2026-11'), 2);
    assert.strictEqual(pickKpi(rows, '2026-11').appliedFrom, '2026-10');
    assert.strictEqual(valueOf('2026-07'), 1);
    assert.strictEqual(valueOf('2026-09'), 3);
    assert.strictEqual(valueOf('2027-03'), 4);
});

test('không lấy KPI của tháng sau cho tháng trước', () => {
    assert.strictEqual(pickKpi(rows, '2026-05'), null);
    assert.strictEqual(pickKpi([], '2026-11'), null);
});

test('đọc được dữ liệu bị stringify nhiều lần, bỏ bản hỏng hoặc rỗng', () => {
    const nested = { apply_month: '06/2026', data: JSON.stringify(JSON.stringify(row('x', 7).data)) };
    assert.strictEqual(valueOf('2026-11', [nested]), 7);
    const bad = [nested, { apply_month: '10/2026', data: '{hỏng' }, { apply_month: '9/2026', data: {} }, { apply_month: 'abc', data: row('x', 9).data }, { apply_month: null, data: null }];
    assert.strictEqual(valueOf('2026-11', bad), 7);
});

test('cuối tuần KPI là T6–T7, không phải T7–CN', () => {
    assert.deepStrictEqual(countKpiDays(2026, 11), { weekday: 22, weekend: 8 });
    assert.deepStrictEqual(countKpiDays(2026, 10), { weekday: 21, weekend: 10 });
    assert.deepStrictEqual(countKpiDays(2028, 2), { weekday: 21, weekend: 8 });
});
