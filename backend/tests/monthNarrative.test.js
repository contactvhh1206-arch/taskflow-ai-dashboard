const test = require('node:test');
const assert = require('node:assert');
const { buildMonthConclusion } = require('../src/services/monthConclusion');
const { formatConclusionBlock, hashOf, findUnknownNumbers, writeNarrative } = require('../src/services/monthNarrative');

const rows = [];
for (let t = Date.parse('2026-08-01T00:00:00Z'); t <= Date.parse('2026-11-28T00:00:00Z'); t += 86400000) {
    const date = new Date(t).toISOString().slice(0, 10);
    rows.push({ date, facility_code: '41', revenue: date >= '2026-11-01' ? 90000 : 80000, tickets: 85, from_file: true });
}
const conclusion = buildMonthConclusion({ month: '2026-11', today: '2026-11-29', rows, flatBandPct: 3 });
const block = formatConclusionBlock(conclusion);
const ok = (text) => ({ text, cut: false, usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });

test('khối dữ liệu nói rõ chưa chốt và không có giá trị rỗng', () => {
    assert.match(block, /CHƯA CHỐT/);
    assert.match(block, /2\.520\.000/);
    assert.ok(!/NaN|undefined|null/.test(block));
    assert.match(formatConclusionBlock({ status: 'no_data', month: '2026-11' }), /chưa có số/);
    assert.match(formatConclusionBlock({ status: 'too_early', month: '2026-11', lastDay: 3 }), /chưa đủ để kết luận/);
});

test('mỗi câu kết luận của hệ thống tự qua được bước kiểm số', () => {
    for (const line of [...conclusion.summary, ...conclusion.checks, ...conclusion.next.why.steps, ...conclusion.next.why.risks]) assert.deepStrictEqual(findUnknownNumbers(line, block), []);
});

test('bắt số lạ, phần trăm lạ và số tự làm tròn', () => {
    const source = 'Doanh thu 4.807.410, tăng +5,2%, T11/2026';
    assert.deepStrictEqual(findUnknownNumbers('Doanh thu 4.807.410 tăng 5,2%', source), []);
    assert.deepStrictEqual(findUnknownNumbers('Doanh thu 4,807,410 tăng 5.2% trong T11/2026', source), []);
    assert.deepStrictEqual(findUnknownNumbers('Kiểm tra 3 cơ sở trong 2 tuần, ngày 27/11', source), []);
    assert.deepStrictEqual(findUnknownNumbers('Tăng 7% so với trước', source), ['7']);
    assert.deepStrictEqual(findUnknownNumbers('Tăng 7 phần trăm', source), ['7']);
    assert.deepStrictEqual(findUnknownNumbers('Doanh thu 4.807.411', source), ['4.807.411']);
    assert.deepStrictEqual(findUnknownNumbers('Khoảng 5 triệu', source), ['5 triệu']);
    assert.deepStrictEqual(findUnknownNumbers('Thêm 120 vé', source), ['120']);
    assert.deepStrictEqual(findUnknownNumbers('Khoảng 5tr', source), ['5tr']);
    assert.deepStrictEqual(findUnknownNumbers('Tuần 2 trước đó, 3 kỳ', source), []);
});

test('bài đạt thì nhận ngay, cộng đủ token', async () => {
    const r = await writeNarrative({ block, call: async () => ok('Nhận định:\n- Tốt') });
    assert.strictEqual(r.content, 'Nhận định:\n- Tốt');
    assert.strictEqual(r.usage.total_tokens, 15);
});

test('bài có số lạ: yêu cầu viết lại một lần', async () => {
    const seen = [];
    const r = await writeNarrative({ block, call: async ({ messages }) => { seen.push(messages.length); return ok(seen.length === 1 ? 'Tăng 77%' : 'Tăng tốt'); } });
    assert.deepStrictEqual(seen, [2, 4]);
    assert.strictEqual(r.content, 'Tăng tốt');
    assert.strictEqual(r.usage.total_tokens, 30);
});

test('vẫn sai sau hai lần hoặc bị cắt ngang thì không dùng bài đó', async () => {
    await assert.rejects(writeNarrative({ block, call: async () => ok('Tăng 77%') }), e => e.rejected && /77/.test(e.message) && e.usage.total_tokens === 30);
    await assert.rejects(writeNarrative({ block, call: async () => ({ text: 'Nhận định', cut: true, usage: {} }) }), e => e.rejected && /hết mức độ dài/.test(e.message));
    await assert.rejects(writeNarrative({ block, call: async () => ({ text: '', cut: false, finish: 'stop', usage: {} }) }), e => e.rejected && /trả lời trống \(stop\)/.test(e.message));
});

test('số đổi thì dấu vết đổi', () => {
    assert.strictEqual(hashOf(block), hashOf(formatConclusionBlock(conclusion)));
    assert.notStrictEqual(hashOf(block), hashOf(`${block}.`));
});
