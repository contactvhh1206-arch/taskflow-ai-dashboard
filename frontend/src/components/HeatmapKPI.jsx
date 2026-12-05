import React from 'react';
import { fetchFacilityPauses } from '../services/dataService.js';
import { makePauseChecker } from '../utils/facilityPauses.js';
import { kpiFor, kpiSourceText, loadMonthKpis } from '../utils/kpi.js';

// "DUBAI PAK" → "PAK", khớp mã cơ sở ở backend
const facilityCode = (name) => String(name || '').normalize('NFC').trim().toUpperCase().replace(/^DUBAI\s*/, '');

// facility: mã cơ sở đang lọc (null = mọi cơ sở), dùng chung bộ lọc cơ sở trên đầu trang
export default function HeatmapKPI({ user, facilityList, selectedMonth, refreshToggle, facility = null }) {
       const [dailyData, setDailyData] = React.useState({});
       const [weeklyData, setWeeklyData] = React.useState([]);
       const [expandedWeeks, setExpandedWeeks] = React.useState({ 1: true, 2: true, 3: true, 4: true, 5: true });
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

       return (
          <div className="bg-white dark:bg-[#1e1e1e] p-4 md:p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm shrink-0 mt-2 flex flex-col w-full">
             <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
                <div className="min-w-0">
                <h3 className="font-bold text-gray-800 dark:text-gray-200 flex items-center gap-2 shrink-0 text-base md:text-lg">
                  <span className="material-symbols-outlined text-teal-600">grid_on</span>
                  Đạt KPI từng ngày, tháng {formattedMonthStr}
                </h3>
                {kpiInfo !== null && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{kpiSourceText(kpiInfo)}</p>}
                </div>
                <div className="flex flex-wrap gap-3 text-xs font-medium">
                  <span className="flex items-center gap-1"><span className="w-3 h-3 bg-green-100 dark:bg-green-900/30 border border-green-300 dark:border-green-800 inline-block rounded"></span> Đạt KPI</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 inline-block rounded"></span> Dưới KPI</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-3 bg-gray-50 dark:bg-[#1a1a1a] border border-gray-200 dark:border-gray-700 inline-block rounded"></span> Chưa có</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-3 bg-white dark:bg-[#1e1e1e] border border-gray-300 dark:border-gray-600 inline-block rounded"></span> Có số, chưa đặt KPI</span>
                  {pauses.length > 0 && <span className="flex items-center gap-1"><span className="w-3 h-3 bg-gray-200 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 inline-block rounded"></span> Tạm dừng</span>}
                </div>
             </div>
             
             <div className="overflow-x-auto md:overflow-auto custom-scrollbar relative md:max-h-[500px] border border-gray-200 dark:border-gray-700 rounded-lg">
                <table className="w-full text-xs md:text-sm text-center border-collapse min-w-full md:min-w-[800px]">
                   <thead className="bg-gray-100 dark:bg-[#252525] sticky top-0 z-20 shadow-sm text-[10px] md:text-sm">
                     <tr>
                       <th className="px-1 md:px-4 py-2 md:py-3 border border-gray-200 dark:border-gray-700 font-bold sticky left-0 bg-gray-100 dark:bg-[#252525] z-30 w-[45px] min-w-[45px] md:min-w-[120px]">
                         Ngày
                       </th>
                       {visibleFacs.map(fac => (
                         <th key={fac.name} className="px-0.5 md:px-4 py-2 md:py-3 border border-gray-200 dark:border-gray-700 font-bold min-w-[40px] md:min-w-[120px]">
                           {fac.name.replace('DUBAI ', '')}
                         </th>
                       ))}
                     </tr>
                   </thead>
                   <tbody>
                     {weeklyData.map((week, index) => (
                        <React.Fragment key={`week-${week.id}`}>
                           <tr onClick={() => setExpandedWeeks(prev => ({...prev, [week.id]: !prev[week.id]}))} className="cursor-pointer bg-orange-500 hover:bg-orange-600 dark:bg-[#d95d1e] dark:hover:bg-[#c24f15] text-white transition-colors group select-none">
                              <td className="px-1 md:px-4 py-1.5 md:py-3 border border-orange-600 dark:border-orange-800 font-bold sticky left-0 z-10 bg-orange-500 group-hover:bg-orange-600 dark:bg-[#d95d1e] dark:group-hover:bg-[#c24f15] whitespace-nowrap text-left transition-colors text-[10px] md:text-sm">
                                 <div className="flex items-center justify-between">
                                    <span>Tuần {index + 1} ({String(week.start).padStart(2,'0')}-{String(week.end).padStart(2,'0')})</span>
                                    <span className="material-symbols-outlined text-[14px] md:text-[18px]">{expandedWeeks[week.id] ? 'expand_less' : 'expand_more'}</span>
                                 </div>
                              </td>
                              {visibleFacs.map(fac => (
                                 <td key={`week-sum-${fac.name}`} className="px-0.5 md:px-4 py-1.5 md:py-3 border border-orange-600 dark:border-orange-800 font-bold text-[10px] md:text-sm">
                                     {week.sums[fac.name] > 0 ? new Intl.NumberFormat('vi-VN').format(week.sums[fac.name]) : '-'}
                                 </td>
                              ))}
                           </tr>
                           {expandedWeeks[week.id] && Array.from({length: week.end - week.start + 1}, (_, i) => week.start + i).map(d => {
                              const dateObj = new Date(parseInt(yearStr, 10), parseInt(monthStr, 10) - 1, d);
                              const dayOfWeek = dateObj.getDay(); 
                              const isWeekend = dayOfWeek === 5 || dayOfWeek === 6; 
                              const dayLabel = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][dayOfWeek];
                              
                              return (
                                <tr key={d}>
                                  <td className={`px-0.5 md:px-4 py-1.5 md:py-2 border border-gray-200 dark:border-gray-700 font-medium sticky left-0 z-10 whitespace-nowrap text-[10px] md:text-sm ${isWeekend ? 'bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-400' : 'bg-gray-50 dark:bg-[#1a1a1a]'}`}>
                                    {d}/{monthStr} ({dayLabel})
                                  </td>
                                  {visibleFacs.map(fac => {
                                     const rev = Number(dailyData[d][fac.name] || 0);
                                     const target = getTarget(fac.name, isWeekend);
                                     const hasTarget = target > 0;
                                     const isMet = hasTarget && rev >= target;
                                     const hasData = rev > 0;
                                     const pausedDay = !hasData && isPaused(facilityCode(fac.name), `${yearStr}-${monthStr}-${String(d).padStart(2, '0')}`);
                                     
                                     let bgColorClass = 'bg-white dark:bg-[#1e1e1e] text-gray-400';
                                     if (pausedDay) bgColorClass = 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300';
                                     if (hasData && !hasTarget) bgColorClass = 'bg-white dark:bg-[#1e1e1e] text-gray-800 dark:text-gray-200';
                                     else if (hasData) {
                                        bgColorClass = isMet ? 'bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-400 font-bold' : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400';
                                     }

                                     return (
                                       <td key={fac.name} className={`px-0.5 md:px-4 py-1.5 md:py-2 border border-gray-200 dark:border-gray-700 transition-colors ${bgColorClass} text-[10px] md:text-sm`}>
                                          <div className="flex flex-col items-center group relative cursor-pointer">
                                             <span>{hasData ? new Intl.NumberFormat('vi-VN').format(rev) : pausedDay ? 'Nghỉ' : '-'}</span>
                                             {hasData && (
                                                <div className="absolute bottom-full mb-2 bg-gray-900 text-white text-[11px] px-3 py-2 rounded opacity-0 group-hover:opacity-100 transition-opacity z-40 whitespace-nowrap pointer-events-none shadow-lg">
                                                   <strong>{fac.name} - Ngày {d}</strong><br/>
                                                   Chỉ tiêu: {hasTarget ? new Intl.NumberFormat('vi-VN').format(target) : 'chưa đặt'}<br/>
                                                   Thực tế: {new Intl.NumberFormat('vi-VN').format(rev)}<br/>
                                                   {hasTarget && <span className={isMet ? 'text-green-400' : 'text-red-400'}>
                                                     {isMet ? '✅ Vượt chỉ tiêu' : `🔴 Chưa đạt (${new Intl.NumberFormat('vi-VN').format(rev)} < ${new Intl.NumberFormat('vi-VN').format(target)})`}
                                                   </span>}
                                                </div>
                                             )}
                                          </div>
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
