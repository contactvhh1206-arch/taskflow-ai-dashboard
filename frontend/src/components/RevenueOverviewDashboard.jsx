import React from 'react';
import HeatmapKPI from './HeatmapKPI';
import RevenueSummaryCharts from './RevenueSummaryCharts';
import MonthConclusionPanel from './MonthConclusionPanel';
import RevenueForecastPanel from './RevenueForecastPanel';
import RevenueSourcesPanel from './RevenueSourcesPanel';
import { facilityCode } from '../utils/financeSummary.js';
import AIBatchPreviewModal from './AIBatchPreviewModal';
import FinanceImportModal from './FinanceImportModal';
import { FINANCE_MONTH_KEY } from './FinanceReconciliation';
import { uploadFile } from '../utils/uploadFile.js';
import { parseFinanceWorkbook } from '../utils/financeWorkbook.js';
import { fetchFinanceConfig } from '../services/dataService.js';

export default function RevenueOverviewDashboard({ user, facilityList, globalFacilityFilter = 'ALL', setGlobalFacilityFilter = () => {} }) {
      const [selectedMonth, setSelectedMonth] = React.useState(new Date().toISOString().substring(0, 7));
      const [data, setData] = React.useState([]);
      const [dataState, setDataState] = React.useState('loading'); // loading | ready | error
      const pageRef = React.useRef(null);
      const [showHeatmap, setShowHeatmap] = React.useState(true);
      const [refreshToggle, setRefreshToggle] = React.useState(0);
      
      const [aiLoading, setAiLoading] = React.useState(false);
      const [aiError, setAiError] = React.useState('');
      const [batchData, setBatchData] = React.useState(null);
      const [workbookImport, setWorkbookImport] = React.useState(null); // { parsed, fileName }
      const fileInputRef = React.useRef(null);

      // File tổng tháng (.xlsx): đọc chính xác từng sheet, không qua AI
      const processWorkbook = async (file) => {
         const buf = await file.arrayBuffer();
         const wb = window.XLSX.read(new Uint8Array(buf), { type: 'array' });
         // Đọc lần đầu chỉ để biết file thuộc tháng nào, rồi đọc lại với cài đặt của đúng tháng đó
         const { month } = parseFinanceWorkbook(window.XLSX, wb);
         const config = await fetchFinanceConfig(month);
         const parsed = parseFinanceWorkbook(window.XLSX, wb, config);
         setWorkbookImport({ parsed, fileName: file.name });
      };

      const handleAIExtractClick = () => {
         fileInputRef.current?.click();
      };

      const processAIExtract = async (e) => {
         const file = e.target.files?.[0];
         if (!file) return;

         if (file.size > 10 * 1024 * 1024) {
            setAiError('File vượt quá 10MB. Vui lòng chọn file nhỏ hơn.');
            e.target.value = '';
            return;
         }
         
         setAiError('');
         if (/\.xlsx$/i.test(file.name)) {
            setAiLoading(true);
            try {
               await processWorkbook(file);
            } catch (err) {
               console.error('Lỗi đọc file tổng:', err);
               setAiError(err.message || 'Không đọc được file Excel.');
            } finally {
               setAiLoading(false);
               e.target.value = '';
            }
            return;
         }
         setAiLoading(true);
         try {
            const isImage = file.type.startsWith('image/');
            let contentData = '';

            if (isImage) {
               // Upload file to Supabase first
               const publicUrl = await uploadFile(file);

               const response = await fetch(`${import.meta.env.VITE_API_URL || 'https://taskflow-ai-dashboard.onrender.com'}/api/internal/extract-revenue`, {
                  method: 'POST',
                  headers: {
                     'Content-Type': 'application/json'
                  },
                  body: JSON.stringify({ imageUrl: publicUrl })
               });
               
               if (!response.ok) throw new Error("API Request Failed");
               const responseJson = await response.json();
               
               if (responseJson.success) {
                  // Normalize dates returned by AI from DD/MM/YYYY to YYYY-MM-DD
                  const normalizedData = responseJson.data.map(item => {
                     let d = item.date;
                     if (d && d.includes('/')) {
                        const parts = d.split('/');
                        if (parts.length === 3) {
                           d = `${parts[2].length === 2 ? '20'+parts[2] : parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
                        }
                     }
                     return { ...item, date: d };
                  });
                  setBatchData(normalizedData);
               } else {
                  throw new Error(responseJson.error || "Lỗi xử lý AI từ máy chủ.");
               }
               
            } else if (file.name.endsWith('.xlsx') || file.name.endsWith('.csv')) {
               const rawJsonData = await new Promise((resolve) => {
                  const reader = new FileReader();
                  reader.onload = (e) => {
                     const data = new Uint8Array(e.target.result);
                     const workbook = window.XLSX.read(data, {type: 'array'});
                     const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
                     const jsonData = window.XLSX.utils.sheet_to_json(firstSheet, { header: 1, raw: false });
                     // Limit to first 100 rows to save tokens and time
                     resolve(jsonData.slice(0, 100));
                  };
                  reader.readAsArrayBuffer(file);
               });
               
               // DYNAMIC PROMPT INJECTION
               const facNames = facilityList.map(f => f.name).join(', ');
               const [yearStr, monthStr] = selectedMonth.split('-');
               const systemPrompt = `Bạn là trợ lý kế toán. Hãy quét file Excel/CSV được cung cấp và bóc tách số liệu doanh thu. LƯU Ý RẤT QUAN TRỌNG: Dữ liệu này thuộc về THÁNG ${monthStr} NĂM ${yearStr}. Nếu trong file chỉ ghi ngày mà không ghi tháng/năm, bạn BẮT BUỘC phải tự động nội suy và điền đúng "${yearStr}-${monthStr}-DD" vào trường date. Hãy KHỚP CHÍNH XÁC số liệu vào các chi nhánh hiện có sau đây của hệ thống: [${facNames}]. Tuyệt đối không tự bịa ra tên chi nhánh khác. Trả về đúng định dạng JSON: { "data": [ { "date": "YYYY-MM-DD", "revenues": { "TenChiNhanh": SỐ_TIỀN_INT } } ] }`;
               
               const token = localStorage.getItem('taskflow_token');
               const response = await fetch(`${import.meta.env.VITE_API_URL || 'https://taskflow-ai-dashboard.onrender.com'}/api/internal/extract-revenue-text`, {
                  method: 'POST',
                  headers: {
                     'Authorization': `Bearer ${token}`,
                     'x-user-role': user?.role || '',
                     'x-facility-id': user?.facility_id || '',
                     'Content-Type': 'application/json'
                  },
                  body: JSON.stringify({
                     prompt: systemPrompt,
                     content: JSON.stringify(rawJsonData)
                  })
               });
               
               if (!response.ok) {
                  throw new Error(`API AI phản hồi lỗi: ${response.status}`);
               }
               
               const responseJson = await response.json();
               let parsedAiData = [];
               
               if (responseJson.success) {
                   // Normalize dates returned by AI
                   parsedAiData = responseJson.data.map(item => {
                      let d = String(item.date).trim();
                      
                      // Case 1: T2, T3, T4... (Days of week) -> We can't parse this easily, so we just try to extract any numbers. If none, fallback to 1st of month.
                      if (/^T\d+$/i.test(d) || /^(CN|Chủ Nhật)$/i.test(d)) {
                         d = `${yearStr}-${monthStr}-01`; // Fallback if AI literally outputs "T7"
                      }
                      
                      // Case 2: DD/MM/YYYY or DD-MM-YYYY
                      if (d.includes('/')) {
                         const parts = d.split('/');
                         if (parts.length === 3) {
                            d = `${parts[2].length === 2 ? '20'+parts[2] : parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
                         } else if (parts.length === 2) { // DD/MM
                            d = `${yearStr}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
                         }
                      } else if (d.includes('-')) {
                         const parts = d.split('-');
                         // If it's DD-MM-YYYY
                         if (parts.length === 3 && parts[0].length <= 2) {
                             d = `${parts[2].length === 2 ? '20'+parts[2] : parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
                         }
                      } else if (!isNaN(d) && d.length <= 2) {
                         // Case 3: Just a day number (e.g., "15")
                         d = `${yearStr}-${monthStr}-${d.padStart(2, '0')}`;
                      }
                      
                      // Validate if it matches YYYY-MM-DD, otherwise fallback
                      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
                          d = `${yearStr}-${monthStr}-01`;
                      }
                      
                      return { ...item, date: d };
                   });
               } else {
                   throw new Error(responseJson.error || "Lỗi xử lý AI.");
               }

               if (responseJson.usage) {
                  const token = localStorage.getItem('taskflow_token');
                  fetch(`${import.meta.env.VITE_API_URL || 'https://taskflow-ai-dashboard.onrender.com'}/api/internal/log-tokens`, {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      'Authorization': `Bearer ${token}`,
                      'x-user-role': user?.role || '',
                      'x-facility-id': user?.facility_id || ''
                    },
                    body: JSON.stringify({
                      username: user?.name || user?.username || 'unknown',
                      prompt_tokens: responseJson.usage.prompt_tokens || 0,
                      completion_tokens: responseJson.usage.completion_tokens || 0,
                      total_tokens: responseJson.usage.total_tokens || 0
                    })
                  }).catch(e => console.error("Lỗi log token:", e));
               }
               
               setBatchData(parsedAiData);
            }
         } catch (err) {
            console.error("OpenRouter API Error:", err.message || err);
            setAiError('Lỗi kết nối AI. Vui lòng kiểm tra lại API Key hoặc thử lại sau.');
         } finally {
            setAiLoading(false);
            if(fileInputRef.current) fileInputRef.current.value = '';
         }
      };

      const handleBatchUpsert = async (data) => {
         const token = localStorage.getItem('taskflow_token');
         const { saveReport } = await import('../services/dataService.js');
         
         const newReports = [];
         const skippedDates = [];

         // Bươc 2: Chạy lệnh BULK INSERT toàn bô mảng data mơi
         data.forEach(row => {
            const dateStr = row.date;
            const revData = facilityList.map(f => {
               const facNameShort = f.name.replace('DUBAI ', '');
               return {
                  id: f.id,
                  name: f.name,
                  revenue: row.revenues[f.name] || row.revenues[facNameShort] || 0,
                  note: 'AI Auto Extracted'
               };
            });
            const totalRev = revData.reduce((acc, curr) => acc + Number(curr.revenue), 0);

            // File thường có sẵn dòng cho cả tháng; ngày chưa có số (mọi cơ sở = 0) thì không lưu,
            // tránh tạo bản ghi 0 đồng khiến Cố vấn AI cảnh báo nhầm là kế toán ghi 0.
            if (totalRev === 0) {
               skippedDates.push(dateStr);
               return;
            }

            newReports.push({
               id: 'rep_' + Date.now() + Math.random().toString(36).substr(2, 5),
               date: dateStr,
               createdBy: 'Finance Dept (AI)',
               timestamp: Date.now(),
               totalRevenue: totalRev,
               data: revData
            });
         });
         
         if (newReports.length > 0) {
            await saveReport(newReports, token, user?.role, user?.facility_id);
         }
         setBatchData(null);
         const skippedNote = skippedDates.length > 0
            ? `\nBỏ qua ${skippedDates.length} ngày chưa có số liệu: ${skippedDates.map(d => d.split('-').reverse().slice(0, 2).join('/')).join(', ')}`
            : '';
         alert(`Đã lưu thành công ${newReports.length} báo cáo lên Database!${skippedNote}`);
         setRefreshToggle(prev => prev + 1);
      };

      React.useEffect(() => {
        const loadData = async () => {
             try {
                const token = localStorage.getItem('taskflow_token');
                const { fetchReports } = await import('../services/dataService.js');
                const allReports = await fetchReports(token, user?.role, user?.facility_id) || [];
             
             const [yearStr, monthStr] = selectedMonth.split('-');
             const year = parseInt(yearStr, 10);
             const month = parseInt(monthStr, 10) - 1;
             
             const start = new Date(year, month, 1); start.setHours(0,0,0,0);
             const end = new Date(year, month + 1, 0); end.setHours(23,59,59,999);

             const timeFiltered = allReports.filter(r => {
                if (!r.date) return false;
                const rParts = r.date.split('-');
                const rDate = new Date(rParts[0], rParts[1]-1, rParts[2]);
                return rDate >= start && rDate <= end;
             });

             const isAllowedAll = ['SUPER_ADMIN', 'VICE_PRESIDENT', 'ADMIN', 'FINANCE_DEPT', 'DEPARTMENT_HEAD'].includes(user.role);
             const allowedFacs = Array.isArray(user.facility_id) ? user.facility_id : [user.facility_id];
             const hasAll = allowedFacs.includes('ALL');

             const aggregated = {};
             const activeFacs = facilityList.filter(f => f.is_active !== false);
             const defaultFacs = activeFacs.length > 0 ? activeFacs : Array.from({length: 6}, (_, i) => ({id: `f${i+1}`, name: `Cơ sở ${i+1}`}));
             
             defaultFacs.forEach(f => {
                const fname = String(f.name || '').toUpperCase();
                if (['MARKETING', 'MAKETING', 'FINANCE', 'BGD'].some(k => fname.includes(k))) return;

                if (isAllowedAll || hasAll || allowedFacs.includes(f.id) || allowedFacs.includes(f.name)) {
                   aggregated[f.name] = { id: f.id, name: f.name, revenue: 0, is_active: f.is_active !== false };
                }
             });

             timeFiltered.forEach(r => {
                const rData = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
                if (rData && Array.isArray(rData)) {
                   rData.forEach(facData => {
                      const fname = String(facData.name || '').toUpperCase();
                      if (fname.includes('MARKETING') || fname.includes('MAKETING') || fname.includes('FINANCE') || fname.includes('BGD')) return;
                      if (aggregated[facData.name]) {
                         aggregated[facData.name].revenue += Number(facData.revenue || 0);
                      }
                   });
                }
             });
             
             const finalData = Object.values(aggregated).filter(f => f.is_active || f.revenue > 0);
             setData(finalData);
             setDataState('ready');
             } catch (e) {
                console.error(e);
                setDataState('error');
             }
        };
        loadData();
      }, [selectedMonth, facilityList, refreshToggle, user]);

      // Một bộ lọc cơ sở cho cả trang: dùng chung ô "Tất cả cơ sở" trên đầu app
      const facilityByCode = React.useMemo(() => Object.fromEntries((facilityList || []).map(f => [facilityCode(f.name), f.name])), [facilityList]);
      const filterCode = facilityCode(globalFacilityFilter);
      const facility = globalFacilityFilter && globalFacilityFilter !== 'ALL' && facilityByCode[filterCode] ? filterCode : null;
      const setFacility = (code) => setGlobalFacilityFilter(code ? facilityByCode[code] : 'ALL');

      // Mục lục: trang dài, trên điện thoại nhảy thẳng tới phần cần xem
      const SECTIONS = [
         ['rev-conclusion', 'Kết luận'],
         ['rev-forecast', 'Dự đoán'],
         ['rev-charts', 'Thu chi'],
         ['rev-sources', 'Nguồn khách'],
         ['rev-heatmap', 'KPI từng ngày'],
      ];
      // Chỉ cuộn khung của trang. scrollIntoView cuộn luôn cả khung app bên ngoài (overflow-hidden), làm lệch thanh trên.
      const jumpTo = (id) => {
         if (id === 'rev-heatmap') setShowHeatmap(true);
         requestAnimationFrame(() => {
            const page = pageRef.current;
            const el = document.getElementById(id);
            if (!page || !el) return;
            const top = el.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop - 64;
            page.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
         });
      };

      const formatCurrency = (value) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value);
      const formatCurrencyShort = (value) => {
         if (Math.abs(value) >= 1e9) return (value / 1e9).toFixed(1) + ' Tỷ';
         if (Math.abs(value) >= 1e6) return (value / 1e6).toFixed(1) + ' Tr';
         return new Intl.NumberFormat('vi-VN').format(value);
      };

      return (
         <div ref={pageRef} className="flex flex-col gap-4 md:gap-6 p-3 md:p-6 overflow-y-auto custom-scrollbar h-[calc(100vh-120px)] animate-fade-in bg-gray-50 dark:bg-[#121212]">
           {/* Header & Filter */}
           <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 shrink-0">
             <div className="w-full md:w-auto">
               <h2 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                 <span className="material-symbols-outlined text-teal-600" aria-hidden="true">pie_chart</span> Tổng quan doanh thu
               </h2>
               <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Đơn vị: nghìn đồng</p>
             </div>
             <div className="flex flex-col items-start md:items-end gap-2 w-full md:w-auto">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full">
                   {user.role === 'FINANCE_DEPT' && (
                     <>
                        <input type="file" accept=".png,.jpg,.jpeg,.xlsx,.csv" className="hidden" ref={fileInputRef} onChange={processAIExtract} />
                        <button onClick={handleAIExtractClick} className="order-2 sm:order-none px-3 py-1.5 self-start sm:self-auto justify-center bg-white hover:bg-gray-50 dark:bg-[#1e1e1e] dark:hover:bg-[#252525] text-gray-700 dark:text-gray-300 rounded-lg text-sm font-bold transition flex items-center gap-1.5 border border-gray-200 dark:border-gray-700">
                          <span className="material-symbols-outlined text-[18px]">upload_file</span>
                          Nhập dữ liệu
                        </button>
                     </>
                   )}
                    <div className="flex items-center justify-between gap-2 w-full sm:w-auto">
                      <label className="text-sm font-bold text-gray-700 dark:text-gray-300 whitespace-nowrap">Tháng tra cứu:</label>
                      <input 
                         type="month"
                         value={selectedMonth} 
                         onChange={e => setSelectedMonth(e.target.value)}
                         className="flex-1 sm:flex-none min-w-[170px] bg-gray-50 dark:bg-[#252525] border border-gray-200 dark:border-gray-700 rounded-lg px-2 md:px-4 py-2 outline-none focus:border-teal-500 text-sm font-medium dark:text-white cursor-pointer hover:border-teal-400 transition-colors"
                      />
                    </div>
                </div>
                {aiError && <div className="text-red-500 text-xs mt-1 font-medium">{aiError}</div>}
             </div>
           </div>

           <nav aria-label="Mục lục trang" className="sticky -top-3 md:-top-6 z-20 -mx-3 md:-mx-6 px-3 md:px-6 py-2 bg-gray-50/95 dark:bg-[#121212]/95 backdrop-blur-sm shrink-0">
             <ul className="flex gap-2 overflow-x-auto no-scrollbar">
               {SECTIONS.map(([id, label]) => (
                 <li key={id} className="shrink-0">
                   <button onClick={() => jumpTo(id)} className="px-3 py-1.5 min-h-[36px] rounded-full border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#1e1e1e] text-sm font-bold text-gray-700 dark:text-gray-300 hover:border-teal-500 hover:text-teal-700 dark:hover:text-teal-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-600">
                     {label}
                   </button>
                 </li>
               ))}
               {facility && (
                 <li className="shrink-0 flex items-center gap-2 pl-1 text-sm text-gray-700 dark:text-gray-300">
                   Đang xem <b>{facility}</b>
                   <button onClick={() => setFacility(null)} className="min-h-[36px] text-xs font-bold text-teal-700 dark:text-teal-400 underline">Xem cả chuỗi</button>
                 </li>
               )}
             </ul>
           </nav>

           <div id="rev-conclusion" className="scroll-mt-16 shrink-0">
             <MonthConclusionPanel selectedMonth={selectedMonth} refreshToggle={refreshToggle} facility={facility} />
           </div>

           <div id="rev-forecast" className="scroll-mt-16 shrink-0">
             <RevenueForecastPanel user={user} refreshToggle={refreshToggle} selectedMonth={selectedMonth} facility={facility} />
           </div>

           <div id="rev-charts" className="scroll-mt-16 shrink-0">
             {dataState === 'error' ? (
               <div className="bg-white dark:bg-[#1e1e1e] rounded-xl border border-gray-200 dark:border-gray-800 p-4">
                 <p className="text-sm text-red-600 dark:text-red-400" role="alert">Không tải được doanh thu theo ngày nên phần Thu chi chưa hiện được.</p>
                 <button onClick={() => { setDataState('loading'); setRefreshToggle(v => v + 1); }} className="mt-2 min-h-[36px] text-sm font-bold text-teal-700 dark:text-teal-400 hover:underline">Thử lại</button>
               </div>
             ) : dataState === 'ready' && data.length === 0 ? (
               <p className="text-sm text-gray-500 dark:text-gray-400">Tài khoản này chưa được xem cơ sở nào.</p>
             ) : (
               <RevenueSummaryCharts selectedMonth={selectedMonth} facilityList={data} refreshToggle={refreshToggle} facility={facility} onFacilityChange={setFacility} />
             )}
           </div>

           <div id="rev-sources" className="scroll-mt-16 shrink-0">
             <RevenueSourcesPanel selectedMonth={selectedMonth} refreshToggle={refreshToggle} facility={facility} />
           </div>

           <button
             id="rev-heatmap"
             onClick={() => setShowHeatmap(v => !v)}
             aria-expanded={showHeatmap}
             className="scroll-mt-16 self-start flex items-center gap-1 min-h-[36px] text-sm font-bold text-gray-700 dark:text-gray-300 hover:text-teal-700 dark:hover:text-teal-400 shrink-0"
           >
             <span className="material-symbols-outlined text-[20px]">{showHeatmap ? 'expand_less' : 'expand_more'}</span>
             {showHeatmap ? 'Thu gọn KPI từng ngày' : 'Xem KPI từng ngày'}
           </button>
           {showHeatmap && <HeatmapKPI user={user} facilityList={data} selectedMonth={selectedMonth} refreshToggle={refreshToggle} facility={facility} />}

           {aiLoading && (
             <div className="fixed inset-0 z-[100] bg-white/80 dark:bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center">
               <div className="w-12 h-12 border-4 border-purple-500 border-t-transparent rounded-full animate-spin"></div>
               <p className="mt-4 text-purple-700 dark:text-purple-400 font-bold text-lg animate-pulse">Đang đọc số liệu...</p>
             </div>
           )}
           {batchData && (
             <AIBatchPreviewModal data={batchData} facilities={facilityList} onCancel={() => setBatchData(null)} onConfirm={handleBatchUpsert} />
           )}
           {workbookImport && (
             <FinanceImportModal
               parsed={workbookImport.parsed}
               fileName={workbookImport.fileName}
               facilityList={facilityList}
               user={user}
               onCancel={() => setWorkbookImport(null)}
               onDone={(month) => {
                  setWorkbookImport(null);
                  setSelectedMonth(month);
                  try { sessionStorage.setItem(FINANCE_MONTH_KEY, month); } catch { /* bỏ qua */ }
                  setRefreshToggle(prev => prev + 1);
                  alert(`Đã lưu dữ liệu tháng ${month.split('-').reverse().join('/')}. Xem chi tiết ở mục "Đối chiếu tài chính".`);
               }}
             />
           )}
         </div>
      );
    }

    