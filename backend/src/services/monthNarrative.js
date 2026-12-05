// Nhận định bằng chữ cho kết luận tháng. AI chỉ được dùng số code đã tính; số lạ thì bỏ bài viết.
const crypto = require('crypto');
const { formatExplain } = require('./forecastExplain');
const { pauseText } = require('./facilityPauses');

const MAX_ATTEMPTS = 2;
const TIMEOUT_MS = 60000;
const MAX_TOKENS = 8000; // Bằng Cố vấn AI: model suy luận tính cả phần nghĩ vào mức này
const MAX_FREE_INTEGER = 31; // Ngày, tuần, số cơ sở... được viết tự do nếu không kèm % hay đơn vị tiền

const fmt = (v) => (v === null || v === undefined ? 'không có' : Math.round(v).toLocaleString('vi-VN'));
const pctText = (v) => (v === null || v === undefined ? 'không có' : `${v > 0 ? '+' : ''}${String(v).replace('.', ',')}%`);
const signed = (v) => (v === null || v === undefined ? 'không tách được' : `${v > 0 ? '+' : ''}${fmt(v)}`);
const monthLabel = (m) => `${m.slice(5)}/${m.slice(0, 4)}`;
const dayLabel = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;

const compareLines = (title, v) => [
    `${title}: ${signed(v.delta)} (${pctText(v.changePct)}), do số vé ${signed(v.volumeEffect)}, do tiền thu mỗi vé ${signed(v.priceEffect)}.`,
    ...v.facilities.map(f => `- ${f.facility}: ${signed(f.delta)} (${pctText(f.changePct)}), do số vé ${signed(f.volumeEffect)}, do tiền thu mỗi vé ${signed(f.priceEffect)}`),
    ...(v.excluded.length ? [`- Không so: ${v.excluded.join(', ')}`] : []),
];

// Khối dữ liệu dùng chung cho nút AI nhận định và Cố vấn AI
const formatConclusionBlock = (c) => {
    if (c.status === 'no_data') return `Tháng ${monthLabel(c.month)} chưa có số.`;
    if (c.status === 'too_early') {
        const lag = (c.lagging || []).length ? ` Kế toán chưa nhập số của ${c.lagging.join(', ')} tới ngày mới nhất.` : '';
        const paused = (c.paused || []).length ? ` ${c.paused.map(pauseText).join('; ')}; ngày nghỉ không phải thiếu số.` : '';
        return `Tháng ${monthLabel(c.month)} mới đủ số tới ngày ${c.lastDay}, chưa đủ để kết luận.${lag}${paused}`;
    }
    const lines = [
        `Tháng ${monthLabel(c.month)}, ${c.status === 'final' ? 'ĐÃ CHỐT' : `TẠM TÍNH tới ngày ${c.lastDay}, CHƯA CHỐT`}.`,
        'Kết luận hệ thống:', ...c.summary.map(x => `- ${x}`),
    ];
    if (c.checks.length) lines.push('Cần kiểm tra:', ...c.checks.map(x => `- ${x}`));
    if (c.vsLastYear) lines.push(...compareLines(`So với ${monthLabel(c.vsLastYear.month)} (cùng số ngày)`, c.vsLastYear));
    if (c.vsPrevious) lines.push(...compareLines(`So với ${monthLabel(c.vsPrevious.month)} (cùng số ngày)`, c.vsPrevious));
    lines.push('Từng tuần (trung bình/ngày):', ...c.weeks.map(w => `- Ngày ${w.from}–${w.to}: ${fmt(w.perDay)}${w.changePct === null ? '' : ` (${pctText(w.changePct)} so với tuần trước)`}`));
    lines.push(`T6–T7: ${fmt(c.dayTypes.weekend)}/ngày, tháng trước ${fmt(c.previousDayTypes.weekend)}. Ngày khác: ${fmt(c.dayTypes.weekday)}/ngày, tháng trước ${fmt(c.previousDayTypes.weekday)}.`);
    if (c.unusualDays.length) lines.push(`Ngày lệch nhiều so với cùng thứ: ${c.unusualDays.map(d => `${dayLabel(d.date)} ${fmt(d.revenue)} (${pctText(d.changePct)})`).join('; ')}.`);
    if (c.coreHistory && c.coreHistory.total >= 3) lines.push(`Riêng 41, ACE, PA: hạng ${c.coreHistory.rank}/${c.coreHistory.total} tháng theo trung bình/ngày. PQ, PAK, PAV mở trong năm 2025.`);
    if (c.kpi) lines.push(`KPI: toàn chuỗi ${pctText(c.kpi.pct).replace('+', '')}; ${c.kpi.facilities.map(f => `${f.facility} ${pctText(f.pct).replace('+', '')}`).join('; ')}.`);
    if (c.sources.length) lines.push(`Nguồn khách so với tháng trước: ${c.sources.slice(0, 6).map(s => `${s.label} ${fmt(s.perDay)}/ngày (${pctText(s.changePct)})`).join('; ')}.`);
    if (c.expenses) lines.push(`Chi phát sinh ${fmt(c.expenses.expense)} (${pctText(c.expenses.ratioPct).replace('+', '')} doanh thu, tháng trước ${pctText(c.expenses.previousRatioPct).replace('+', '')}), hoa hồng ${fmt(c.expenses.commission)}, doanh thu trừ chi phát sinh ${fmt(c.expenses.net)}. CHƯA gồm lương và mặt bằng nên KHÔNG phải lợi nhuận.`);
    if (c.forecastReview) {
        const r = c.forecastReview;
        lines.push(`Dự đoán đầu tháng ${fmt(r.forecast)} (${r.source === 'saved' ? 'bản đã lưu' : 'số tính lại'}), ${c.status === 'final' ? 'thực tế' : 'đang hướng tới'} ${fmt(r.actual)}, lệch ${pctText(r.errorPct)}. Lệch theo cơ sở: ${r.facilities.map(f => `${f.facility} ${signed(f.gap)}`).join('; ')}.`);
    }
    lines.push(`Dự đoán ${monthLabel(c.next.month)}: ${fmt(c.next.forecast)}, khoảng ${fmt(c.next.low)} đến ${fmt(c.next.high)}, so năm trước ${pctText(c.next.yoyPct)}, cần ${fmt(c.next.needPerDay)}/ngày để bằng năm trước.`, ...formatExplain(c.next.why));
    return lines.join('\n');
};

const hashOf = (text) => crypto.createHash('sha256').update(text).digest('hex');

// "4.807.410" và "4,807,410" là 4807410; "5,2" và "5.2" là 5.2
const parseNumber = (token) => {
    if (/^\d{1,3}([.,]\d{3})+$/.test(token)) return Number(token.replace(/[.,]/g, ''));
    return Number(token.replace(',', '.'));
};
const NUMBER_RE = /\d+(?:[.,]\d+)*/g;
const numbersIn = (text) => [...text.matchAll(NUMBER_RE)].map(m => parseNumber(m[0])).filter(Number.isFinite);

// Trả các số trong bài viết không có trong dữ liệu
const findUnknownNumbers = (text, source) => {
    const allowed = new Set(numbersIn(source));
    const unknown = [];
    for (const m of text.matchAll(NUMBER_RE)) {
        const value = parseNumber(m[0]);
        const after = text.slice(m.index + m[0].length, m.index + m[0].length + 10);
        // "4,8 triệu" là tự làm tròn, không truy được về số gốc
        if (/^\s*(triệu|tỷ|tỉ|nghìn|ngàn|tr|k)(?!\p{L})/iu.test(after)) { unknown.push(`${m[0]}${after.match(/^\s*\S+/)[0]}`); continue; }
        if (allowed.has(value)) continue;
        const isPercent = /^\s*(%|phần trăm)/iu.test(after);
        if (!isPercent && Number.isInteger(value) && value <= MAX_FREE_INTEGER && !/[.,]/.test(m[0])) continue;
        unknown.push(m[0]);
    }
    return [...new Set(unknown)];
};

const SYSTEM_PROMPT = `Bạn là cố vấn doanh thu của chuỗi 6 cơ sở Hub Dubai. Viết nhận định cuối tháng cho ban lãnh đạo bằng tiếng Việt đơn giản.
QUY TẮC BẮT BUỘC:
1. Chỉ dùng số có trong DỮ LIỆU, chép nguyên. Cấm tự tính, cấm làm tròn, cấm viết kiểu "triệu", "tỷ", "nghìn".
2. Không khẳng định nguyên nhân mà dữ liệu không nói. Viết "có thể do..." và nêu cách kiểm tra. Cấm nhắc thời tiết, sự kiện, tin tức bên ngoài, tên người.
3. "Doanh thu trừ chi phát sinh" không phải lợi nhuận.
4. Nếu dữ liệu ghi CHƯA CHỐT thì nói rõ là tạm tính.
5. Phần vì sao dự đoán: giải thích bằng "Cách ra con số dự đoán", nói yếu tố nào kéo lên, yếu tố nào kéo xuống, và điều dễ làm sai nhất.
6. Không lặp lại nguyên phần "Kết luận hệ thống"; hãy nói điều đó có nghĩa gì.
ĐỊNH DẠNG: văn bản thường, không bảng, không dấu **, không quá 280 từ, gồm 4 phần có tiêu đề đúng như sau:
Nhận định:
Vì sao dự đoán tháng sau ra con số đó:
Rủi ro:
Việc nên làm:
Mỗi phần 2–3 gạch đầu dòng bắt đầu bằng "- ".`;

const callModel = async ({ model, apiKey, messages }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': process.env.SITE_URL || 'https://hubdb.app',
                'X-Title': process.env.SITE_NAME || 'HUBDB',
            },
            body: JSON.stringify({ model, messages, max_tokens: MAX_TOKENS }),
            signal: controller.signal,
        });
        if (!response.ok) throw new Error(`API AI lỗi ${response.status}`);
        const data = await response.json();
        if (data.error) throw new Error(data.error.message || 'API AI lỗi');
        const choice = data.choices?.[0];
        return { text: (choice?.message?.content || '').trim(), cut: choice?.finish_reason === 'length', finish: choice?.finish_reason || 'không rõ', usage: data.usage || {} };
    } finally {
        clearTimeout(timer);
    }
};

// Viết tối đa 2 lần; bài có số lạ hoặc bị cắt thì không dùng
const writeNarrative = async ({ block, model, apiKey, call = callModel }) => {
    const messages = [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: `DỮ LIỆU:\n${block}` }];
    const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    let reason = '';
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const r = await call({ model, apiKey, messages });
        for (const k of Object.keys(usage)) usage[k] += Number(r.usage[k]) || 0;
        if (!r.text || r.cut) {
            reason = r.cut ? 'AI hết mức độ dài khi đang viết' : `AI trả lời trống (${r.finish || 'không rõ'})`;
            console.warn(`[Nhận định tháng] ${reason}, model ${model}, token viết ${Number(r.usage.completion_tokens) || 0}`);
            continue;
        }
        const unknown = findUnknownNumbers(r.text, block);
        if (!unknown.length) return { content: r.text, usage };
        reason = `AI viết số không có trong dữ liệu: ${unknown.slice(0, 5).join(', ')}`;
        messages.push({ role: 'assistant', content: r.text }, { role: 'user', content: `Các số sau không có trong DỮ LIỆU: ${unknown.join(', ')}. Viết lại toàn bộ, bỏ các số đó.` });
    }
    const error = new Error(reason);
    error.rejected = true;
    error.usage = usage;
    throw error;
};

module.exports = { formatConclusionBlock, hashOf, findUnknownNumbers, writeNarrative };
