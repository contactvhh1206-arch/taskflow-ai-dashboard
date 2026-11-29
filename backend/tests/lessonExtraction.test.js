const test = require('node:test');
const assert = require('node:assert');
const { userLines, buildExtractionPrompt, acceptInsights } = require('../src/services/lessonExtraction');

const messages = [
    { role: 'user', content: 'Đánh giá KPI tháng 11' },
    { role: 'assistant', content: 'ACE sụt cấu trúc, mục tiêu nên là hòa vốn.' },
    { role: 'user', content: 'Từ nay KTV nghỉ lụi\nphải ghi vào ô nghỉ không phép' },
    { role: 'user', content: '  ' },
    { role: 'assistant', content: null },
];
const lines = userLines(messages);
const item = (over) => ({ text: 'Bài học', quote: 'nghỉ lụi phải ghi vào ô nghỉ không phép', category: 'directive', importance: 8, ...over });

test('chỉ lấy lời người dùng, lời AI không vào prompt', () => {
    assert.strictEqual(lines.length, 2);
    const prompt = buildExtractionPrompt(lines);
    assert.ok(prompt.includes('KTV nghỉ lụi'));
    assert.ok(!/sụt cấu trúc|hòa vốn/.test(prompt));
});

test('nhận bài có lời gốc đúng, bỏ qua khác biệt khoảng trắng và hoa thường', () => {
    const [a] = acceptInsights([item({ quote: 'TỪ NAY KTV nghỉ lụi   phải ghi vào ô' })], lines);
    assert.strictEqual(a.category, 'directive');
    assert.match(a.text, /^Bài học \(Lời gốc: "TỪ NAY KTV/);
});

test('bỏ bài lấy từ lời AI, bài bịa, thiếu lời gốc hoặc lời gốc quá ngắn', () => {
    const bad = [
        item({ quote: 'ACE sụt cấu trúc, mục tiêu nên là hòa vốn' }),
        item({ quote: 'từ nay cấm giảm giá quá 20%' }),
        item({ quote: undefined }), item({ quote: 'Từ nay' }), item({ text: '' }), null,
    ];
    assert.deepStrictEqual(acceptInsights(bad, lines), []);
    assert.deepStrictEqual(acceptInsights('x', lines), []);
});

test('loại lạ, độ quan trọng sai và bài trùng', () => {
    const r = acceptInsights([item({ category: 'x', importance: 99 }), item({})], lines);
    assert.strictEqual(r.length, 1);
    assert.deepStrictEqual([r[0].category, r[0].importance], ['operations', 5]);
});
