import React from 'react';
import { createFacilityPause, deleteFacilityPause, fetchFacilityPauses, updateFacilityPause } from '../services/dataService.js';

// Cơ sở tạm dừng nhận khách. Ngày nằm trong khoảng nghỉ không bị coi là thiếu số:
// kết luận tháng không chờ, dự đoán tính 0, heatmap ghi "Nghỉ", Cố vấn AI được báo.
const FACILITIES = ['41', 'ACE', 'PQ', 'PA', 'PAV', 'PAK'];
const dayLabel = (d) => (d ? d.split('-').reverse().join('/') : '');
const errorText = (e) => e.response?.data?.error || e.message;
const input = 'bg-gray-50 dark:bg-[#252525] border border-gray-200 dark:border-gray-700 rounded-lg px-2 py-1.5 text-sm dark:text-white';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

export default function FacilityPausesCard({ canEdit }) {
  const [pauses, setPauses] = React.useState(null);
  const [ready, setReady] = React.useState(true);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [form, setForm] = React.useState({ facility_code: 'PAK', start_date: today(), end_date: '', note: '' });
  const [endDraft, setEndDraft] = React.useState({});

  const load = React.useCallback(async () => {
    try {
      const r = await fetchFacilityPauses();
      setPauses(r?.data || []);
      setReady(r?.ready !== false);
      setError('');
    } catch (e) {
      setPauses([]);
      setError(errorText(e));
    }
  }, []);
  React.useEffect(() => { load(); }, [load]);

  const run = async (action) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e) => {
    e.preventDefault();
    const ok = await run(() => createFacilityPause({ ...form, end_date: form.end_date || null, note: form.note || null }));
    if (ok) setForm(f => ({ ...f, end_date: '', note: '' }));
  };
  const setEnd = (p) => run(() => updateFacilityPause(p.id, { ...p, end_date: endDraft[p.id] || null }));
  const remove = (p) => {
    if (!window.confirm(`Xóa khoảng tạm dừng của ${p.facility_code} từ ${dayLabel(p.start_date)}? Các ngày đó sẽ lại bị tính là thiếu số.`)) return;
    run(() => deleteFacilityPause(p.id));
  };

  const todayStr = today();
  return (
    <section className="bg-white dark:bg-[#1e1e1e] rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm" aria-labelledby="facility-pauses-title">
      <div className="px-5 py-3 border-b border-gray-100 dark:border-gray-800">
        <h3 id="facility-pauses-title" className="font-bold text-gray-900 dark:text-white">Cơ sở tạm dừng</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
          Ngày cơ sở nghỉ không bị tính là thiếu số: kết luận tháng không chờ số của cơ sở đó, dự đoán tính 0 đồng cho ngày nghỉ.
        </p>
      </div>
      <div className="p-4 flex flex-col gap-4">
        {!ready && (
          <p className="text-sm rounded-lg px-3 py-2 border bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-900/40">
            Chưa lưu được: cần chạy migration 013_facility_pauses.sql trên Supabase.
          </p>
        )}
        {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}

        {pauses === null ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Đang tải...</p>
        ) : pauses.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Không có cơ sở nào đang hoặc đã từng tạm dừng.</p>
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-800">
            {pauses.map(p => {
              const current = p.start_date <= todayStr && (!p.end_date || p.end_date >= todayStr);
              return (
                <li key={p.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                  <div className="flex-1 min-w-0 text-sm text-gray-800 dark:text-gray-200">
                    <span className="font-bold">{p.facility_code}</span>
                    {current && <span className="ml-2 rounded bg-gray-200 dark:bg-gray-700 px-1.5 py-0.5 text-[11px] font-bold text-gray-700 dark:text-gray-200">Đang nghỉ</span>}
                    <span className="block sm:inline sm:ml-2">
                      từ {dayLabel(p.start_date)} {p.end_date ? `tới hết ${dayLabel(p.end_date)}` : '· chưa có ngày mở lại'}
                    </span>
                    {p.note && <span className="block text-xs text-gray-500 dark:text-gray-400">{p.note}</span>}
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-2 flex-wrap">
                      {!p.end_date && (
                        <>
                          <label className="sr-only" htmlFor={`pause-end-${p.id}`}>Ngày nghỉ cuối của {p.facility_code}</label>
                          <input id={`pause-end-${p.id}`} type="date" min={p.start_date} className={input}
                            value={endDraft[p.id] || ''} onChange={e => setEndDraft(d => ({ ...d, [p.id]: e.target.value }))} />
                          <button type="button" disabled={busy || !endDraft[p.id]} onClick={() => setEnd(p)}
                            className="px-3 py-1.5 rounded-lg text-sm font-bold border border-teal-600 text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-900/20 disabled:border-gray-300 disabled:text-gray-400 disabled:hover:bg-transparent">
                            Đặt ngày nghỉ cuối
                          </button>
                        </>
                      )}
                      <button type="button" disabled={busy} onClick={() => remove(p)}
                        className="px-3 py-1.5 rounded-lg text-sm font-bold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20">
                        Xóa
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {canEdit && ready && (
          <form onSubmit={add} className="flex flex-col gap-3 border-t border-gray-100 dark:border-gray-800 pt-4">
            <h4 className="font-bold text-sm text-gray-700 dark:text-gray-300">Thêm khoảng tạm dừng</h4>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
                Cơ sở
                <select className={input} value={form.facility_code} onChange={e => setForm(f => ({ ...f, facility_code: e.target.value }))}>
                  {FACILITIES.map(code => <option key={code} value={code}>{code}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
                Nghỉ từ ngày
                <input required type="date" className={input} value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300">
                Ngày nghỉ cuối
                <input type="date" min={form.start_date} className={input} value={form.end_date} onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))} />
                <span className="font-normal text-gray-500 dark:text-gray-400">Để trống nếu chưa biết ngày mở lại</span>
              </label>
              <label className="flex flex-col gap-1 text-xs font-bold text-gray-600 dark:text-gray-300 col-span-2 md:col-span-1">
                Ghi chú
                <input className={input} maxLength={300} value={form.note} placeholder="Ví dụ: sửa chữa" onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
              </label>
            </div>
            <div>
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg text-sm font-bold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50">
                Lưu khoảng tạm dừng
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
