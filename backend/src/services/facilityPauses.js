// Khoảng cơ sở tạm dừng nhận khách (migration 013_facility_pauses.sql). Hàm thuần, không đọc DB.
// Ngày cơ sở nghỉ không phải "thiếu số": không chờ, không tính vào trung bình, dự đoán tính 0.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const OPEN_END = '9999-12-31';

// pauses: [{ facility_code, start_date, end_date|null }] → (code, date) => true nếu ngày đó cơ sở nghỉ
const makePauseChecker = (pauses) => {
    const byCode = {};
    for (const p of pauses || []) {
        if (!p || !DATE_RE.test(p.start_date || '')) continue;
        (byCode[p.facility_code] = byCode[p.facility_code] || []).push([p.start_date, p.end_date || OPEN_END]);
    }
    return (code, date) => (byCode[code] || []).some(([from, to]) => date >= from && date <= to);
};

const noPause = () => false;

// Các khoảng nghỉ chạm vào danh sách ngày: [{ facility, from, to|null, days, note }]
const pausesWithin = (pauses, dates) => {
    const out = [];
    for (const p of pauses || []) {
        if (!p || !DATE_RE.test(p.start_date || '')) continue;
        const to = p.end_date || OPEN_END;
        const days = dates.filter(d => d >= p.start_date && d <= to).length;
        if (days) out.push({ facility: p.facility_code, from: p.start_date, to: p.end_date || null, days, note: p.note || null });
    }
    return out.sort((a, b) => a.facility.localeCompare(b.facility) || a.from.localeCompare(b.from));
};

const dayLabel = (d) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const pauseText = (p) => `${p.facility} tạm dừng từ ${dayLabel(p.from)}${p.to ? ` tới hết ${dayLabel(p.to)}` : ' (chưa có ngày mở lại)'}`;

module.exports = { makePauseChecker, noPause, pausesWithin, pauseText };
