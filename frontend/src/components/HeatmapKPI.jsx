import React from 'react';
import { fetchFacilityPauses } from '../services/dataService.js';
import { makePauseChecker } from '../utils/facilityPauses.js';
import { kpiFor, kpiSourceText, loadMonthKpis } from '../utils/kpi.js';

// "DUBAI PAK" → "PAK", khớp mã cơ sở ở backend
const facilityCode = (name) => String(name || '').normalize('NFC').trim().toUpperCase().replace(/^DUBAI\s*/, '');
const fmt = (n) => new Intl.NumberFormat('vi-VN').format(n);
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

// Hôm nay là ngày mấy của tháng đang xem: tháng đã qua = cả tháng, tháng chưa tới = 0
const elapsedDays = (yearStr, monthStr, daysInMonth) => {
  const now = new Date();
  const cur = now.getFullYear() * 100 + now.getMonth() + 1;
  const sel = Number(yearStr) * 100 + Number(monthStr);
  if (sel < cur) return daysInMonth;
  if (sel > cur) return 0;
  return now.getDate();
};

// Trạng thái một ô: đủ chữ để không phải dựa vào màu
const STATE = {
  met: { cls: 'bg-green-100 dark:bg-green-900/30 text-green-900 dark:text-green-300 font-bold', label: 'Đạt' },
  below: { cls: 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-300', label: 'Dưới KPI' },
  noKpi: { cls: 'bg-white dark:bg-[#1e1e1e] text-gray-900 dark:text-gray-100', label: 'Chưa đặt KPI' },
  paused: { cls: 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200', label: 'Nghỉ' },
  empty: { cls: 'bg-white dark:bg-[#1e1e1e] text-gray-500 dark:text-gray-400', label: 'Chưa có số' },
};

// facility: mã cơ sở đang lọc (null = mọi cơ sở), dùng chung bộ lọc cơ sở trên đầu trang
export default function HeatmapKPI({ user, facilityList, selectedMonth, refreshToggle, facility = null }) {
       const [dailyData, setDailyData] = React.useState({});
       const [weeklyData, setWeeklyData] = React.useState([]);
       const [expandedWeeks, setExpandedWeeks] = React.useState({});
       const [loading, setLoading] = React.useState(true);
       const [kpiTrigger, setKpiTrigger] = React.useState(0);
       const [pauses, setPauses] = React.useState([]);
       const [kpiInfo, setKpiInfo] = React.useState(null);
       const [loadError, setLoadError] = React.useState(false);
       const [reloadKey, setReloadKey] = React.useState(0);

       // Vai trò không xem được tài chính sẽ bị chặn: khi đó coi như không có cơ sở nào nghỉ
       React.useEffect(() => {
          fetchFacilityPauses().then(r => setPauses(r?.data || [])).catch(() => setPauses([]));
       }, [refreshToggle]);
       const isPaused = React.useMemo(() => makePauseChecker(pauses), [pauses]);
       React.useEffect(() => { setExpandedWeeks({}); }, [selectedMonth]);
       
       React.useEffect(() => {
          const handler = () => setKpiTrigger(prev => prev + 1);
          window.addEventListener('taskflow_kpis_updated', handler);
          return () => window.removeEventListener('taskflow_kpis_updated', handler);
       }, []);
       
       // KPI của đúng tháng đang xem, lấy từ server
       React.useEffect(() => {
          let alive = true;
          loadMonthKpis(selectedMonth).then(k => { if (alive) setKpiInfo(k); }).catch(() => { if (alive) setKpiInfo(null); });
          return () => { alive = false; };
       }, [selectedMonth, refreshToggle, kpiTrigger]);

       const [yearStr, monthStr] = selectedMonth.split('-');
       const formattedMonthStr = `${monthStr}/${yearStr}`;

       React.useEffect(() => {
          setLoading(true);
          setLoadError(false);
          const loadData = async () => {
             try {
                const token = localStorage.getItem('taskflow_token');
                const { fetchReports } = await import('../services/dataService.js');
                const allReports = await fetchReports(token, user?.role, user?.facility_id) || [];
                
                const year = parseInt(yearStr, 10);
                const month = parseInt(monthStr, 10) - 1;
                
                const daysInMonth = new Date(year, month + 1, 0).getDate();
                
                const defaultFacs = facilityList.length > 0 ? facilityList : Array.from({length: 6}, (_, i) => ({id: `f${i+1}`, name: `Cơ sở ${i+1}`}));
                
                const matrix = {};
                for (let i = 1; i <= daysInMonth; i++) {
                   matrix[i] = {};
                   defaultFacs.forEach(f => { matrix[i][f.name] = 0; });
                }
                
                allReports.forEach(r => {
                   if (!r.date) return;
                   const parts = r.date.split('-');
                   const rYear = parseInt(parts[0], 10);
                   const rMonth = parseInt(parts[1], 10) - 1;
                   const rDay = parseInt(parts[2], 10);
                   
                   if (rYear === year && rMonth === month && matrix[rDay]) {
                      const rData = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
                      if (rData && Array.isArray(rData)) {
                         rData.forEach(facData => {
                            if (matrix[rDay][facData.name] !== undefined) {
                               matrix[rDay][facData.name] += Number(facData.revenue || 0);
                            }
                         });
                      }
                   }
                });

                const weeks = [
                   { id: 1, label: 'TUẦN 1 (01-07)', start: 1, end: 7, sums: {} },
                   { id: 2, label: 'TUẦN 2 (08-14)', start: 8, end: 14, sums: {} },
                   { id: 3, label: 'TUẦN 3 (15-21)', start: 15, end: 21, sums: {} },
                   { id: 4, label: 'TUẦN 4 (22-28)', start: 22, end: 28, sums: {} }
                ];
                if (daysInMonth > 28) {
                   const endDay = daysInMonth;
                   let rangeLabel = `29-30`;
                   if (endDay === 31) rangeLabel = `29-30-31`;
                   if (endDay === 29) rangeLabel = `29`;
                   weeks.push({ id: 5, label: `TUẦN 5 (${rangeLabel})`, start: 29, end: daysInMonth, sums: {} });
                }
                
                weeks.forEach(w => {
                    defaultFacs.forEach(f => {
                       w.sums[f.name] = 0;
                       for (let i = w.start; i <= w.end; i++) {
                          w.sums[f.name] += matrix[i][f.name];
                       }
                    });
                });

                setDailyData(matrix);
                setWeeklyData(weeks);
                setLoading(false);
             } catch (e) {
                console.error(e);
                setLoadError(true);
                setLoading(false);
             }
          };
          loadData();
       }, [facilityList, selectedMonth, refreshToggle, user, yearStr, monthStr, reloadKey]);

       // 0 = cơ sở chưa đặt KPI tháng này: không tô xanh/đỏ
       const getTarget = (facName, isWeekend) => kpiFor(kpiInfo?.byCode, facilityCode(facName), isWeekend);

       const defaultFacs = facilityList.length > 0 ? facilityList : Array.from({length: 6}, (_, i) => ({id: `f${i+1}`, name: `Cơ sở ${i+1}`}));
       const isAllowedAll = ['SUPER_ADMIN', 'VICE_PRESIDENT', 'ADMIN', 'FINANCE_DEPT', 'DEPARTMENT_HEAD'].includes(user.role);
       const allowedFacs = Array.isArray(user.facility_id) ? user.facility_id : [user.facility_id];
       const hasAll = allowedFacs.includes('ALL');

       const visibleFacs = defaultFacs
          .filter(f => isAllowedAll || hasAll || allowedFacs.includes(f.id) || allowedFacs.includes(f.name))
          .filter(f => !facility || facilityCode(f.name) === facility);

       if (loading) {
         return (
           <div className="bg-white dark:bg-[#1e1e1e] p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm shrink-0 mt-2 h-64 flex items-center justify-center">
              <div className="w-8 h-8 border-4 border-teal-500 border-t-transparent rounded-full animate-spin"></div>
           </div>
         );
       }

       // Lỗi tải: báo rõ, không hiện bảng toàn "-" (trông như kế toán chưa nhập số)
       if (loadError) {
         return (
           <div className="bg-white dark:bg-[#1e1e1e] p-4 md:p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm shrink-0 mt-2">
             <p className="text-sm text-red-600 dark:text-red-400" role="alert">Không tải được số để vẽ bảng KPI từng ngày.</p>
             <button onClick={() => setReloadKey(k => k + 1)} className="mt-2 min-h-[36px] text-sm font-bold text-teal-700 dark:text-teal-400 hover:underline">Thử lại</button>
           </div>
         );
       }

       const daysInMonth = new Date(Number(yearStr), Number(monthStr), 0).getDate();
       const elapsed = elapsedDays(yearStr, monthStr, daysInMonth);
       // Mặc định chỉ mở tuần đang chạy của tháng hiện tại (tháng đã qua thì gập hết); bấm dòng tuần để mở/gập
       const now = new Date();
       const isCurrentMonth = Number(yearStr) === now.getFullYear() && Number(monthStr) === now.getMonth() + 1;
       const isOpen = (week) => expandedWeeks[week.id] ?? (isCurrentMonth && elapsed >= week.start && elapsed <= week.end);
       const toggle = (week) => setExpandedWeeks(prev => ({ ...prev, [week.id]: !isOpen(week) }));
       const dateOf = (d) => `${yearStr}-${monthStr}-${String(d).padStart(2, '0')}`;

       const cellOf = (fac, d) => {
          const isWeekend = [5, 6].includes(new Date(Number(yearStr), Number(monthStr) - 1, d).getDay());
          const rev = Number(dailyData[d]?.[fac.name] || 0);
          const target = getTarget(fac.name, isWeekend);
          if (rev > 0) {
             if (!target) return { state: 'noKpi', rev, target };
             // Làm tròn xuống: 99,5% vẫn là chưa đạt, không được ghi 100%
             return { state: rev >= target ? 'met' : 'below', rev, target, pct: Math.floor((rev / target) * 100) };
          }
          return { state: isPaused(facilityCode(fac.name), dateOf(d)) ? 'paused' : 'empty', rev, target };
       };
       const cellText = (c) => (c.rev > 0 ? fmt(c.rev) : c.state === 'paused' ? 'Nghỉ' : '–');
       const cellTitle = (fac, d, c) => [
          `${facilityCode(fac.name)}, ngày ${d}/${monthStr}`,
          c.rev > 0 ? `Thực tế ${fmt(c.rev)}` : STATE[c.state].label,
          c.target ? `Chỉ tiêu ${fmt(c.target)}` : 'Chưa đặt chỉ tiêu',
          c.pct !== undefined ? `${c.pct}% chỉ tiêu` : '',
       ].filter(Boolean).join('. ');
       const daysOf = (week) => Array.from({ length: week.end - week.start + 1 }, (_, i) => week.start + i).filter(d => d <= Math.max(elapsed, 0) || elapsed === 0);
       const weekLabel = (week, index) => `Tuần ${index + 1} (${String(week.start).padStart(2, '0')}–${String(week.end).padStart(2, '0')})`;
       const notYet = (week) => elapsed > 0 && week.start > elapsed;

       return (
          <div className="bg-white dark:bg-[#1e1e1e] p-4 md:p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm shrink-0 mt-2 flex flex-col w-full">
             <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 gap-3">
                <div className="min-w-0">
                  <h3 className="font-bold text-gray-800 dark:text-gray-200 flex items-center gap-2 shrink-0 text-base md:text-lg">
                    <span className="material-symbols-outlined text-teal-600" aria-hidden="true">grid_on</span>
                    Đạt KPI từng ngày, tháng {formattedMonthStr}
                  </h3>
                  {kpiInfo !== null && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{kpiSourceText(kpiInfo)} Bấm vào một tuần để mở hoặc gập.</p>}
                </div>
                <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-gray-700 dark:text-gray-300" aria-label="Chú thích màu">
                  {['met', 'below', 'noKpi', ...(pauses.length ? ['paused'] : []), 'empty'].map(k => (
                    <li key={k} className="flex items-center gap-1">
                      <span className={`w-3 h-3 inline-block rounded border border-gray-300 dark:border-gray-600 ${STATE[k].cls}`} aria-hidden="true"></span>
                      {STATE[k].label}{k === 'empty' ? ' (–)' : ''}
                    </li>
                  ))}
                </ul>
             </div>

             {/* Điện thoại: danh sách theo tuần, mỗi ngày một hàng ô cơ sở, ghi chữ trạng thái */}
             <div className="md:hidden flex flex-col gap-2">
                {weeklyData.map((week, index) => (
                  <section key={week.id} className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
                    <button onClick={() => toggle(week)} aria-expanded={isOpen(week)}
                      className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 bg-gray-100 dark:bg-[#252525] text-left">
                      <span className="text-sm font-bold text-gray-900 dark:text-white">{weekLabel(week, index)}</span>
                      <span className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300 tabular-nums">
                        {notYet(week) ? 'Chưa tới' : `Tổng ${fmt(visibleFacs.reduce((a, f) => a + (week.sums[f.name] || 0), 0))}`}
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">{isOpen(week) ? 'expand_less' : 'expand_more'}</span>
                      </span>
                    </button>
                    {isOpen(week) && (
                      <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                        {daysOf(week).map(d => {
                          const dow = new Date(Number(yearStr), Number(monthStr) - 1, d).getDay();
                          return (
                            <li key={d} className="px-3 py-2">
                              <p className={`text-xs mb-1 ${dow === 5 || dow === 6 ? 'font-bold text-gray-900 dark:text-white' : 'text-gray-600 dark:text-gray-400'}`}>{d}/{monthStr} ({DOW[dow]})</p>
                              <ul className="grid grid-cols-3 gap-1">
                                {visibleFacs.map(fac => {
                                  const c = cellOf(fac, d);
                                  return (
                                    <li key={fac.name} className={`rounded px-1.5 py-1 text-xs tabular-nums ${STATE[c.state].cls}`}>
                                      <span className="block font-bold">{facilityCode(fac.name)}</span>
                                      <span className="block">{cellText(c)}</span>
                                      <span className="block text-[11px]">{c.pct !== undefined ? `${c.pct}% KPI` : c.state === 'paused' ? 'Tạm dừng' : STATE[c.state].label}</span>
                                    </li>
                                  );
                                })}
                              </ul>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                ))}
             </div>

             {/* Máy tính: bảng, không giới hạn chiều cao để khỏi cuộn lồng trong trang */}
             <div className="hidden md:block overflow-x-auto border border-gray-200 dark:border-gray-700 rounded-lg">
                <table className="w-full text-sm text-center border-collapse min-w-[800px]">
                   <caption className="sr-only">Doanh thu từng ngày so với KPI, tháng {formattedMonthStr}</caption>
                   <thead className="bg-gray-100 dark:bg-[#252525]">
                     <tr>
                       <th scope="col" className="px-4 py-2.5 border border-gray-200 dark:border-gray-700 font-bold text-left min-w-[150px]">Ngày</th>
                       {visibleFacs.map(fac => (
                         <th key={fac.name} scope="col" className="px-4 py-2.5 border border-gray-200 dark:border-gray-700 font-bold min-w-[110px]">{facilityCode(fac.name)}</th>
                       ))}
                     </tr>
                   </thead>
                   <tbody>
                     {weeklyData.map((week, index) => (
                        <React.Fragment key={`week-${week.id}`}>
                           <tr className="bg-gray-50 dark:bg-[#232323]">
                              <th scope="row" className="p-0 border border-gray-200 dark:border-gray-700 text-left">
                                 <button onClick={() => toggle(week)} aria-expanded={isOpen(week)}
                                   className="w-full flex items-center justify-between gap-2 px-4 py-2.5 font-bold text-gray-900 dark:text-white hover:bg-gray-100 dark:hover:bg-[#2c2c2c] focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-600">
                                    <span>{weekLabel(week, index)}{notYet(week) ? <span className="ml-2 text-xs font-medium text-gray-500 dark:text-gray-400">chưa tới</span> : null}</span>
                                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">{isOpen(week) ? 'expand_less' : 'expand_more'}</span>
                                 </button>
                              </th>
                              {visibleFacs.map(fac => (
                                 <td key={`week-sum-${fac.name}`} className="px-4 py-2.5 border border-gray-200 dark:border-gray-700 font-bold text-gray-900 dark:text-white tabular-nums">
                                     {week.sums[fac.name] > 0 ? fmt(week.sums[fac.name]) : '–'}
                                 </td>
                              ))}
                           </tr>
                           {isOpen(week) && daysOf(week).map(d => {
                              const dow = new Date(Number(yearStr), Number(monthStr) - 1, d).getDay();
                              return (
                                <tr key={d}>
                                  <th scope="row" className={`px-4 py-2 border border-gray-200 dark:border-gray-700 text-left whitespace-nowrap ${dow === 5 || dow === 6 ? 'font-bold text-gray-900 dark:text-white' : 'font-medium text-gray-600 dark:text-gray-400'}`}>
                                    {d}/{monthStr} ({DOW[dow]})
                                  </th>
                                  {visibleFacs.map(fac => {
                                     const c = cellOf(fac, d);
                                     return (
                                       <td key={fac.name} title={cellTitle(fac, d, c)} className={`px-4 py-2 border border-gray-200 dark:border-gray-700 tabular-nums ${STATE[c.state].cls}`}>
                                          {cellText(c)}
                                          <span className="sr-only">, {c.pct !== undefined ? `${STATE[c.state].label}, ${c.pct}% chỉ tiêu` : STATE[c.state].label}</span>
                                       </td>
                                     );
                                  })}
                                </tr>
                              );
                           })}
                        </React.Fragment>
                     ))}
                   </tbody>
                </table>
             </div>
          </div>
       );
    }
