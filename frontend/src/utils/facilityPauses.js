// Khoảng cơ sở tạm dừng nhận khách (GET /api/finance/pauses). Ngày nghỉ không phải thiếu số.
const dayLabel = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;

// p: { facility, from, to } từ backend dự đoán/kết luận, hoặc { facility_code, start_date, end_date } từ /pauses
export const pauseLabel = (p) => {
  const facility = p.facility || p.facility_code;
  const from = p.from || p.start_date;
  const to = p.to === undefined ? p.end_date : p.to;
  return `${facility} tạm dừng từ ${dayLabel(from)}${to ? ` tới hết ${dayLabel(to)}` : ' (chưa có ngày mở lại)'}`;
};

// pauses từ /pauses → (code, 'YYYY-MM-DD') => true nếu ngày đó cơ sở nghỉ
export const makePauseChecker = (pauses) => (code, date) => (pauses || []).some(p =>
  p.facility_code === code && date >= p.start_date && date <= (p.end_date || '9999-12-31'));
