// Số tiền trên Hub tính bằng nghìn đồng. Đổi ra tỷ/triệu để đọc nhanh.
const dec = (v, digits) => {
  const s = v.toFixed(digits);
  return (s.includes('.') ? s.replace(/\.?0+$/, '') : s).replace('.', ',');
};

// 5172301 -> "5,17 tỷ"; 702700 -> "703 triệu"; 850 -> "850 nghìn"
export const money = (thousands) => {
  if (thousands === null || thousands === undefined || Number.isNaN(Number(thousands))) return '—';
  const v = Number(thousands);
  const a = Math.abs(v);
  if (a >= 1e6) return `${dec(v / 1e6, 2)} tỷ`;
  if (a >= 1e3) return `${dec(v / 1e3, a >= 1e5 ? 0 : 1)} triệu`;
  return `${Math.round(v)} nghìn`;
};

// Khoảng ước tính: "4,25–5,19 tỷ" (cùng đơn vị theo số lớn hơn)
export const moneyRange = (low, high) => {
  const a = Math.max(Math.abs(low || 0), Math.abs(high || 0));
  if (a >= 1e6) return `${dec(low / 1e6, 2)}–${dec(high / 1e6, 2)} tỷ`;
  if (a >= 1e3) return `${dec(low / 1e3, 0)}–${dec(high / 1e3, 0)} triệu`;
  return `${Math.round(low)}–${Math.round(high)} nghìn`;
};
