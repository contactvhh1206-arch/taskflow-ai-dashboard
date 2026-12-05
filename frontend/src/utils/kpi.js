// KPI ngày theo cơ sở của đúng tháng đang xem, lấy từ server (bảng kpi_settings).
// Tháng chưa đặt KPI riêng thì dùng KPI của tháng gần nhất trước đó và nói rõ.
// Cơ sở không có KPI thì không so (không dùng số mặc định gõ cứng).
import { fetchKpiForMonth, fetchKpiMonths } from '../services/dataService.js';

export const kpiCode = (name) => String(name || '').normalize('NFC').trim().toUpperCase().replace(/^DUBAI\s*/, '');
const toApply = (month) => `${Number(month.slice(5, 7))}/${month.slice(0, 4)}`;
const order = (apply) => { const [m, y] = String(apply).split('/').map(Number); return y * 100 + m; };
const unwrap = (d) => {
  let i = 0;
  while (typeof d === 'string' && i < 5) { try { d = JSON.parse(d); i++; } catch { return {}; } }
  return d && typeof d === 'object' ? d : {};
};

export async function loadMonthKpis(month) {
  const target = order(toApply(month));
  const res = await fetchKpiMonths();
  const months = [...new Set(res?.data || [])].filter(a => order(a) <= target).sort((a, b) => order(b) - order(a));
  if (!months.length) return { byCode: {}, appliedMonth: null, exact: false };
  const r = await fetchKpiForMonth(months[0]);
  const byCode = {};
  for (const k of Object.values(unwrap(r?.data?.data))) {
    if (!k?.name) continue;
    const weekday = Number(k.weekday_target) || 0;
    const weekend = Number(k.weekend_target) || 0;
    if (weekday || weekend) byCode[kpiCode(k.name)] = { weekday: weekday || weekend, weekend: weekend || weekday };
  }
  return { byCode, appliedMonth: months[0], exact: months[0] === toApply(month) };
}

// KPI của một cơ sở trong một ngày; 0 = chưa đặt
export const kpiFor = (byCode, code, isWeekend) => {
  const k = byCode?.[code];
  return k ? (isWeekend ? k.weekend : k.weekday) : 0;
};

export const kpiSourceText = (info) => {
  if (!info) return '';
  if (!info.appliedMonth) return 'Tháng này chưa đặt KPI.';
  return info.exact ? `KPI tháng ${info.appliedMonth}.` : `Tháng này chưa đặt KPI riêng, đang dùng KPI tháng ${info.appliedMonth}.`;
};
