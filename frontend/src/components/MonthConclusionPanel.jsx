import React from 'react';
import ForecastWhy from './ForecastWhy.jsx';
import { pauseLabel } from '../utils/facilityPauses.js';
import { createNarrative, fetchMonthConclusion, fetchNarrative } from '../services/dataService.js';
import { money } from '../utils/money.js';

// Kết luận và phân tích tháng đang tra cứu; mọi số và câu chữ do backend tính (backend/src/services/monthConclusion.js).
const fmt = (v) => (v === null || v === undefined ? '—' : new Intl.NumberFormat('vi-VN').format(Math.round(v)));
const fmtPct = (v, signed = true) => (v === null || v === undefined ? '—' : `${signed && v > 0 ? '+' : ''}${String(v).replace('.', ',')}%`);
const fmtDelta = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${fmt(v)}`);
const monthLabel = (m) => `T${m.slice(5, 7)}/${m.slice(0, 4)}`;
const shortDay = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const deltaColor = (v) => (v > 0 ? 'text-emerald-700 dark:text-emerald-400' : v < 0 ? 'text-red-700 dark:text-red-400' : '');

const TREND = { up: 'Tăng', flat: 'Bằng', down: 'Giảm' };
const SHELL = 'bg-white dark:bg-[#1e1e1e] p-4 md:p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm shrink-0';

const Tile = ({ label, value, note }) => (
  <div className="rounded-lg bg-gray-50 dark:bg-[#252525] p-4 min-w-0">
    <p className="text-xs font-bold text-gray-500 dark:text-gray-400">{label}</p>
    <p className="text-xl font-bold text-gray-900 dark:text-white mt-1 tabular-nums">{value}</p>
    <p className="text-xs text-gray-600 dark:text-gray-400 mt-1 tabular-nums">{note}</p>
  </div>
);

const Block = ({ title, children }) => (
  <div className="min-w-0">
    <h4 className="text-sm font-bold text-gray-900 dark:text-white mb-2">{title}</h4>
    <div className="text-sm text-gray-700 dark:text-gray-300">{children}</div>
  </div>
);

const Th = ({ children, left }) => <th scope="col" className={`py-2 pr-3 font-bold ${left ? 'text-left' : 'text-right'}`}>{children}</th>;
const Table = ({ caption, head, children }) => (
  <div className="overflow-x-auto">
    <table className="w-full text-sm tabular-nums">
      <caption className="sr-only">{caption}</caption>
      <thead><tr className="text-xs text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">{head}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);
const ROW = 'border-b border-gray-100 dark:border-gray-800';

// Bảng đóng góp của từng cơ sở vào mức tăng/giảm
function Contribution({ compare, title }) {
  const worst = Math.max(1, ...compare.facilities.map(f => Math.abs(f.delta)));
  return (
    <Block title={title}>
      <Table caption={title} head={<><Th left>Cơ sở</Th><Th>Chênh lệch</Th><Th>%</Th><Th>Do số vé</Th><Th>Do tiền/vé</Th></>}>
        {compare.facilities.map(f => (
          <tr key={f.facility} className={ROW}>
            <th scope="row" className="py-2 pr-3 text-left font-bold">
              {f.facility}
              <span className="block h-1 mt-1 w-20 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden" aria-hidden="true">
                <span className={`block h-full ${f.delta >= 0 ? 'bg-emerald-600' : 'bg-red-600'}`} style={{ width: `${(Math.abs(f.delta) / worst) * 100}%` }} />
              </span>
            </th>
            <td className={`py-2 pr-3 text-right font-bold ${deltaColor(f.delta)}`}>{fmtDelta(f.delta)}</td>
            <td className="py-2 pr-3 text-right">{fmtPct(f.changePct)}</td>
            <td className="py-2 pr-3 text-right">{fmtDelta(f.volumeEffect)}</td>
            <td className="py-2 pr-3 text-right">{fmtDelta(f.priceEffect)}</td>
          </tr>
        ))}
        <tr className="font-bold">
          <th scope="row" className="py-2 pr-3 text-left">Tổng</th>
          <td className={`py-2 pr-3 text-right ${deltaColor(compare.delta)}`}>{fmtDelta(compare.delta)}</td>
          <td className="py-2 pr-3 text-right">{fmtPct(compare.changePct)}</td>
          <td className="py-2 pr-3 text-right">{fmtDelta(compare.volumeEffect)}</td>
          <td className="py-2 pr-3 text-right">{fmtDelta(compare.priceEffect)}</td>
        </tr>
      </Table>
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
        Quy về cùng số ngày. Số đêm T6–T7: {compare.weekendNights} so với {compare.baseWeekendNights}.
        {compare.excluded.length > 0 && ` Không so: ${compare.excluded.join(', ')}.`}
      </p>
    </Block>
  );
}

const WhyToggle = ({ title, why }) => (why ? (
  <details className="group rounded-lg border border-gray-200 dark:border-gray-700 p-3">
    <summary className="cursor-pointer list-none flex items-center gap-1 text-sm font-bold text-teal-700 dark:text-teal-400">
      <span className="material-symbols-outlined text-[20px] group-open:rotate-180" aria-hidden="true">expand_more</span>
      {title}
    </summary>
    <div className="mt-3"><ForecastWhy why={why} /></div>
  </details>
) : null);

// Sáu cơ sở so với cùng kỳ tháng trước, cơ sở giảm nhiều nhất đứng đầu.
// Cơ sở tạm dừng là trạng thái riêng: màu xám, xếp cuối, % chỉ tính trên các ngày còn mở cửa.
// selected: cơ sở đang lọc ở đầu trang, được tô đậm.
function FacilityStrip({ compare, paused, selected = null }) {
  if (!compare || !compare.facilities.length) return null;
  const pauseOf = Object.fromEntries((paused || []).map(p => [p.facility, p]));
  const list = [...compare.facilities].sort((a, b) =>
    (pauseOf[a.facility] ? 1 : 0) - (pauseOf[b.facility] ? 1 : 0) || (a.changePct ?? 0) - (b.changePct ?? 0));
  const anyPaused = list.some(f => pauseOf[f.facility]);
  return (
    <div>
      <p className="text-xs font-bold text-gray-500 dark:text-gray-400 mb-2">Từng cơ sở so với cùng kỳ {monthLabel(compare.month)}, giảm nhiều nhất trước</p>
      <ul className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-px bg-gray-200 dark:bg-gray-700 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700">
        {list.map(f => {
          const pause = pauseOf[f.facility];
          const isSelected = selected === f.facility;
          return (
            <li key={f.facility} aria-current={isSelected ? 'true' : undefined}
              className={`px-3 py-2.5 min-w-0 ${pause ? 'bg-gray-50 dark:bg-[#252525]' : 'bg-white dark:bg-[#1e1e1e]'} ${isSelected ? 'ring-2 ring-inset ring-teal-600' : ''}`}>
              <p className="flex items-center gap-1.5 text-sm font-bold text-gray-900 dark:text-white">
                {f.facility}
                {pause && <span className="rounded bg-gray-200 dark:bg-gray-700 px-1.5 py-0.5 text-[11px] font-bold text-gray-700 dark:text-gray-200">Tạm dừng</span>}
              </p>
              <p className={`text-base font-bold tabular-nums ${pause ? 'text-gray-600 dark:text-gray-300' : deltaColor(f.changePct)}`}>{fmtPct(f.changePct)}</p>
              <p className="text-xs text-gray-600 dark:text-gray-400 tabular-nums">{pause ? `Nghỉ từ ${shortDay(pause.from)}` : fmt(f.revenue)}</p>
            </li>
          );
        })}
      </ul>
      {anyPaused && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Cơ sở tạm dừng: % tính trên trung bình các ngày còn mở cửa, không tính ngày nghỉ là giảm.</p>}
      {compare.excluded.length > 0 && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Chưa so được: {compare.excluded.join(', ')}.</p>}
    </div>
  );
}

const trendWord = (t) => ({ up: 'tăng', flat: 'gần bằng', down: 'giảm' }[t]);

// Nhận định AI: chỉ gọi khi bấm nút; bài đã viết được lưu và dùng lại khi số chưa đổi
function Narrative({ month, refreshToggle }) {
  const [state, setState] = React.useState({ ready: false, narrative: null, busy: false, error: '' });

  React.useEffect(() => {
    let alive = true;
    setState({ ready: false, narrative: null, busy: false, error: '' });
    fetchNarrative(month)
      .then(d => { if (alive) setState(s => ({ ...s, ready: d.ready, narrative: d.narrative })); })
      .catch(() => { /* không có bài cũ thì thôi, phần kết luận vẫn dùng được */ });
    return () => { alive = false; };
  }, [month, refreshToggle]);

  const monthRef = React.useRef(month);
  monthRef.current = month;
  const write = async () => {
    setState(s => ({ ...s, busy: true, error: '' }));
    try {
      const narrative = await createNarrative(month);
      if (monthRef.current === month) setState(s => ({ ...s, busy: false, narrative }));
    } catch (e) {
      if (monthRef.current === month) setState(s => ({ ...s, busy: false, error: e.response?.data?.error || e.message || 'Không viết được.' }));
    }
  };

  const { ready, narrative, busy, error } = state;
  if (!ready) return null;
  return (
    <div className="rounded-lg border border-purple-200 dark:border-purple-900/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-gray-900 dark:text-white">Nhận định của AI</p>
        {(!narrative || narrative.stale) && (
          <button
            onClick={write}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg text-sm font-bold bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {busy ? 'Đang viết...' : narrative ? 'Viết lại theo số mới' : 'Nhờ AI viết nhận định'}
          </button>
        )}
      </div>
      {narrative?.stale && <p className="text-xs text-amber-800 dark:text-amber-300 mt-1">Số đã thay đổi từ lúc viết bài này.</p>}
      {narrative && <p className="mt-2 text-sm text-gray-800 dark:text-gray-200 whitespace-pre-line">{narrative.content}</p>}
      {error && <p className="text-sm text-red-600 dark:text-red-400 mt-1" role="alert">{error}</p>}
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">Mỗi lần viết tốn token. Số trong bài được đối chiếu với dữ liệu, còn lời giải thích là suy đoán của AI.</p>
    </div>
  );
}

function Details({ c }) {
  const r = c.forecastReview;
  const h = c.history;
  const e = c.expenses;
  return (
    <div className="flex flex-col gap-6 border-t border-gray-200 dark:border-gray-700 pt-4">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {c.vsLastYear && <Contribution compare={c.vsLastYear} title={`So với ${monthLabel(c.vsLastYear.month)}`} />}
        {c.vsPrevious && <Contribution compare={c.vsPrevious} title={`So với ${monthLabel(c.vsPrevious.month)}`} />}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        <Block title="Diễn biến trong tháng">
          <ul className="tabular-nums">
            {c.weeks.map(w => (
              <li key={w.from}>Ngày {w.from}–{w.to}: {fmt(w.perDay)}/ngày{w.changePct !== null && <span className={deltaColor(w.changePct)}> ({fmtPct(w.changePct)})</span>}</li>
            ))}
            <li className="mt-1">T6–T7: {fmt(c.dayTypes.weekend)}/ngày, tháng trước {fmt(c.previousDayTypes.weekend)}</li>
            <li>Ngày khác: {fmt(c.dayTypes.weekday)}/ngày, tháng trước {fmt(c.previousDayTypes.weekday)}</li>
          </ul>
        </Block>

        <Block title="Ngày lệch nhiều so với cùng thứ">
          {c.unusualDays.length === 0 ? <p>Không có ngày nào lệch từ 20%.</p> : (
            <ul className="tabular-nums">
              {c.unusualDays.map(d => (
                <li key={d.date}>{shortDay(d.date)}: {fmt(d.revenue)} <span className={deltaColor(d.changePct)}>({fmtPct(d.changePct)})</span>, quen {fmt(d.usual)}</li>
              ))}
            </ul>
          )}
        </Block>

        {h && h.total >= 3 && (
          <Block title="So với lịch sử">
            <ul className="tabular-nums">
              <li>Hạng {h.rank}/{h.total} tháng theo trung bình/ngày</li>
              <li>Cao nhất: {monthLabel(h.best.month)} ({fmt(h.best.perDay)}/ngày){h.rank === 1 && h.runnerUp ? `, kế tiếp ${monthLabel(h.runnerUp.month)} (${fmt(h.runnerUp.perDay)})` : ''}</li>
              {h.average !== null && <li>Trung bình các tháng trước: {fmt(h.average)}/ngày</li>}
              {c.coreHistory && <li>Riêng 41, ACE, PA: hạng {c.coreHistory.rank}/{c.coreHistory.total}</li>}
            </ul>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">PQ, PAK, PAV mở trong năm 2025 nên xếp hạng toàn chuỗi có phần do mở thêm cơ sở.</p>
          </Block>
        )}

        {c.kpi && (
          <Block title="So với KPI">
            <p className="tabular-nums">Toàn chuỗi {fmtPct(c.kpi.pct, false)} ({fmt(c.kpi.actual)} / {fmt(c.kpi.target)})</p>
            <ul className="tabular-nums mt-1">
              {c.kpi.facilities.map(f => <li key={f.facility}>{f.facility}: {fmtPct(f.pct, false)}</li>)}
            </ul>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Chỉ tiêu áp dụng từ {monthLabel(c.kpi.appliedFrom)}.</p>
          </Block>
        )}

        {c.sources.length > 0 && (
          <Block title="Nguồn khách so với tháng trước">
            <ul className="tabular-nums">
              {c.sources.slice(0, 6).map(s => (
                <li key={s.key}>{s.label}: {fmt(s.perDay)}/ngày <span className={deltaColor(s.deltaPerDay)}>({s.changePct === null ? fmtDelta(s.deltaPerDay) : fmtPct(s.changePct)})</span></li>
              ))}
            </ul>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Theo trung bình/ngày của các ngày đã có file tổng.</p>
          </Block>
        )}

        {e && (
          <Block title="Chi phát sinh">
            <ul className="tabular-nums">
              <li>Chi: {fmt(e.expense)} ({fmtPct(e.ratioPct, false)} doanh thu{e.previousRatioPct !== null ? `, tháng trước ${fmtPct(e.previousRatioPct, false)}` : ''})</li>
              <li>Trong đó hoa hồng: {fmt(e.commission)}</li>
              <li>Doanh thu trừ chi: {fmt(e.net)}</li>
            </ul>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Theo file tổng tới {shortDay(e.lastDate)}. Chưa gồm lương và mặt bằng nên không phải lợi nhuận.</p>
          </Block>
        )}
      </div>

      {r && (
        <Block title="Dự đoán đầu tháng đúng hay sai">
          <p className="tabular-nums">
            Dự đoán {fmt(r.forecast)} (khoảng {fmt(r.low)} – {fmt(r.high)}), {c.status === 'final' ? 'thực tế' : 'đang hướng tới'} {fmt(r.actual)}, dự đoán {r.errorPct > 0 ? 'cao hơn' : r.errorPct < 0 ? 'thấp hơn' : 'khớp'} {r.errorPct !== 0 && fmtPct(Math.abs(r.errorPct), false)}.
            {r.withinBand !== null && (r.withinBand ? ' Nằm trong khoảng.' : ' Nằm ngoài khoảng.')}
          </p>
          <p className="tabular-nums mt-1">Lệch theo cơ sở: {r.facilities.slice(0, 4).map(f => `${f.facility} ${fmtDelta(f.gap)}`).join(', ')}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {r.source === 'saved' ? `Bản dự đoán đã lưu ngày ${shortDay(r.madeOn)}.` : 'Tháng này chưa lưu dự đoán, đây là số tính lại bằng công thức hiện tại từ dữ liệu trước tháng.'}
          </p>
        </Block>
      )}
    </div>
  );
}

// facility: cơ sở đang lọc ở đầu trang. Kết luận luôn là toàn chuỗi; ô của cơ sở đó được tô đậm.
export default function MonthConclusionPanel({ selectedMonth, refreshToggle, facility = null }) {
  const [state, setState] = React.useState({ loading: true, error: '', data: null });
  const [open, setOpen] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, error: '' }));
    fetchMonthConclusion(selectedMonth)
      .then(data => { if (alive) setState({ loading: false, error: '', data }); })
      .catch(e => { if (alive) setState({ loading: false, error: e.response?.data?.error || e.message || 'Không tải được.', data: null }); });
    return () => { alive = false; };
  }, [selectedMonth, refreshToggle, reloadKey]);

  const { loading, error } = state;
  const c = state.data && state.data.month === selectedMonth ? state.data : null;
  const ready = c && (c.status === 'final' || c.status === 'provisional');

  return (
    <section className={`${SHELL} flex flex-col gap-4 ${loading && c ? 'opacity-70' : ''}`} aria-label="Kết luận tháng">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
          <span className="material-symbols-outlined text-teal-600" aria-hidden="true">summarize</span>
          Kết luận {monthLabel(selectedMonth)}
        </h3>
        {ready && (
          <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${c.status === 'final' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200'}`}>
            {c.status === 'final' ? 'Đã chốt' : `Tạm tính tới ngày ${c.lastDay}/${c.daysInMonth}, chưa chốt`}
          </span>
        )}
      </div>
      {facility && <p className="-mt-2 text-sm text-gray-700 dark:text-gray-300">Phần này là số <b>toàn chuỗi</b>, không theo bộ lọc. Ô <b>{facility}</b> được viền đậm trong dải cơ sở.</p>}

      {error && (
        <div>
          <p className="text-sm text-red-600 dark:text-red-400">Không tải được kết luận: {error}</p>
          <button onClick={() => setReloadKey(k => k + 1)} className="mt-2 text-sm font-bold text-teal-700 dark:text-teal-400 hover:underline">Thử lại</button>
        </div>
      )}
      {!error && !c && <p className="text-sm text-gray-500 dark:text-gray-400">Đang phân tích...</p>}
      {c?.status === 'no_data' && <p className="text-sm text-gray-500 dark:text-gray-400">Tháng này chưa có số.</p>}
      {c?.status === 'too_early' && (
        <>
          {c.revenue !== null && c.revenue !== undefined && (
            <p className="text-lg md:text-xl font-bold text-gray-900 dark:text-white leading-snug text-pretty">
              Tạm tính {c.lastDay} ngày đầu: <span className="tabular-nums">{fmt(c.revenue)}</span> <span className="tabular-nums font-semibold text-gray-600 dark:text-gray-300">(≈ {money(c.revenue)})</span>
              {c.vsPrevious && <>, {trendWord(c.vsPrevious.trend)} <span className={`tabular-nums ${deltaColor(c.vsPrevious.changePct)}`}>{fmtPct(c.vsPrevious.changePct)}</span> so với cùng {c.lastDay} ngày {monthLabel(c.previousMonth)}</>}.
            </p>
          )}
          <FacilityStrip compare={c.vsPrevious} paused={c.paused} selected={facility} />
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Kết luận đầy đủ có khi mọi cơ sở có từ 5 ngày số; hiện đủ tới ngày {c.lastDay}{c.lagging.length > 0 ? ` (kế toán chưa nhập số của ${c.lagging.join(', ')})` : ''}.
            {c.paused?.length > 0 && <span className="block mt-1">{c.paused.map(pauseLabel).join('; ')}; ngày nghỉ không tính là thiếu số.</span>}
          </p>
        </>
      )}

      {ready && (
        <>
          {c.summary.length > 0 && <p className="text-lg md:text-xl font-bold text-gray-900 dark:text-white leading-snug text-pretty">{c.summary[0]}</p>}
          {c.summary.length > 1 && (
            <ul className="list-disc pl-5 text-sm md:text-base text-gray-800 dark:text-gray-200 space-y-1">
              {c.summary.slice(1).map(line => <li key={line}>{line}</li>)}
            </ul>
          )}

          <FacilityStrip compare={c.vsPrevious} paused={c.paused} selected={facility} />

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <Tile
              label={c.status === 'final' ? 'Doanh thu cả tháng' : `Doanh thu ${c.lastDay} ngày`}
              value={fmt(c.revenue)}
              note={c.status === 'final' ? `${fmt(c.perDay)}/ngày` : `Hướng tới ${fmt(c.outlook.forecast)} (±${c.outlook.bandPct}%)`}
            />
            <Tile label="So với năm trước" value={c.vsLastYear ? `${TREND[c.vsLastYear.trend]} ${fmtPct(c.vsLastYear.changePct)}` : '—'} note={c.vsLastYear ? `${fmtDelta(c.vsLastYear.delta)} trên cùng số ngày` : 'Chưa có số năm trước'} />
            <Tile label="So với tháng trước" value={c.vsPrevious ? `${TREND[c.vsPrevious.trend]} ${fmtPct(c.vsPrevious.changePct)}` : '—'} note={c.vsPrevious ? `${fmtDelta(c.vsPrevious.delta)} theo trung bình/ngày` : 'Chưa có số tháng trước'} />
            <Tile
              label={`Dự đoán ${monthLabel(c.next.month)}${c.next.hasTet ? ' (có Tết)' : ''}`}
              value={fmt(c.next.forecast)}
              note={c.next.yoyPct === null ? 'Chưa so được với năm trước' : `${TREND[c.next.trend]} ${fmtPct(c.next.yoyPct)}, cần ${fmt(c.next.needPerDay)}/ngày để bằng`}
            />
          </div>

          <WhyToggle title={`Vì sao ${monthLabel(c.month)} hướng tới ${fmt(c.outlook.forecast)}`} why={c.outlook.why} />
          <WhyToggle title={`Vì sao dự đoán ${monthLabel(c.next.month)} là ${fmt(c.next.forecast)}`} why={c.next.why} />

          {c.checks.length > 0 && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-3">
              <p className="text-sm font-bold text-amber-900 dark:text-amber-300">Cần kiểm tra</p>
              <ul className="mt-1 text-sm text-amber-900 dark:text-amber-200 list-disc pl-5">
                {c.checks.map(line => <li key={line}>{line}</li>)}
              </ul>
            </div>
          )}

          <Narrative month={c.month} refreshToggle={refreshToggle} />

          <button
            onClick={() => setOpen(v => !v)}
            aria-expanded={open}
            className="self-start flex items-center gap-1 text-sm font-bold text-teal-700 dark:text-teal-400 hover:underline"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">{open ? 'expand_less' : 'expand_more'}</span>
            {open ? 'Thu gọn phân tích' : 'Xem phân tích chi tiết'}
          </button>
          {open && <Details c={c} />}
        </>
      )}
    </section>
  );
}
