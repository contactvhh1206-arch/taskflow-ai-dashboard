// Rút bài học từ hội thoại: chỉ từ lời người dùng, mỗi bài phải có lời gốc kiểm được.
const CATEGORIES = new Set(['operations', 'revenue', 'directive', 'incident', 'preference']);
const MIN_QUOTE_LENGTH = 12;  // Ngắn hơn thì trùng ngẫu nhiên ("ok", "duyệt")
const MAX_QUOTE_LENGTH = 200;

// Chỉ lấy lời người dùng: lời Cố vấn AI là gợi ý, không phải chỉ thị
const userLines = (messages) => messages
    .filter(m => m.role === 'user' && typeof m.content === 'string' && m.content.trim())
    .map(m => m.content.trim());

const normalize = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

const buildExtractionPrompt = (lines) => `Bạn là AI phân tích lời người quản lý nói với Cố vấn AI của chuỗi Hub Dubai. Dưới đây CHỈ có lời người quản lý.

NHIỆM VỤ: Trích các CHỈ THỊ, QUY TẮC, KINH NGHIỆM, SỞ THÍCH mà chính người quản lý NÓI RÕ và còn dùng được về sau.

CHỈ trích khi người quản lý:
1. Ra chỉ thị hoặc quy tắc rõ ràng (ví dụ: "Từ nay khi sự cố X xảy ra thì phải làm Y")
2. Nói rõ một phương án đã được duyệt hoặc đã áp dụng
3. Kể kinh nghiệm xử lý sự cố thực tế, hoặc giải thích thuật ngữ, quy định nội bộ
4. Nói sở thích trình bày (ví dụ: "tôi muốn xem dạng bảng")

KHÔNG trích: câu hỏi (kể cả "đánh giá...", "phân tích..."), lời chào, yêu cầu làm một lần, nội dung chỉ đúng trong một tuần hoặc một tháng, suy diễn của bạn, và điều người quản lý chỉ hỏi chứ chưa quyết.

Mỗi bài phải kèm "quote": chép NGUYÊN VĂN một đoạn liên tục trong lời người quản lý chứng minh bài đó (ít nhất ${MIN_QUOTE_LENGTH} ký tự). Không có đoạn như vậy thì bỏ bài đó.

Trả về JSON (KHÔNG thêm chữ ngoài JSON):
{
  "insights": [
    {
      "text": "Bài học ngắn gọn 1-2 câu, không thêm ý ngoài quote",
      "quote": "đoạn chép nguyên văn",
      "category": "operations|revenue|directive|incident|preference",
      "importance": 7
    }
  ]
}

Nếu không có, trả về: {"insights": []}

--- LỜI NGƯỜI QUẢN LÝ ---
${lines.map((x, i) => `[${i + 1}] ${x}`).join('\n\n')}
--- KẾT THÚC ---`;

// Bỏ bài có lời gốc không nằm trong lời người dùng
const acceptInsights = (insights, lines) => {
    if (!Array.isArray(insights)) return [];
    const haystack = lines.map(normalize);
    const seen = new Set();
    const accepted = [];
    for (const item of insights) {
        const text = typeof item?.text === 'string' ? item.text.trim() : '';
        const quote = typeof item?.quote === 'string' ? item.quote.replace(/\s+/g, ' ').trim() : '';
        const key = normalize(quote);
        if (!text || key.length < MIN_QUOTE_LENGTH || !haystack.some(x => x.includes(key))) continue;
        if (seen.has(normalize(text))) continue;
        seen.add(normalize(text));
        const importance = Math.round(Number(item.importance));
        accepted.push({
            text: `${text} (Lời gốc: "${quote.length > MAX_QUOTE_LENGTH ? `${quote.slice(0, MAX_QUOTE_LENGTH)}...` : quote}")`,
            category: CATEGORIES.has(item.category) ? item.category : 'operations',
            importance: importance >= 1 && importance <= 10 ? importance : 5,
        });
    }
    return accepted;
};

module.exports = { userLines, buildExtractionPrompt, acceptInsights };
