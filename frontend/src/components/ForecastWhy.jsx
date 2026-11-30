import React from 'react';

// Vì sao dự đoán ra con số đó; câu chữ do backend viết (backend/src/services/forecastExplain.js).
const Part = ({ title, children }) => (
  <div className="min-w-0">
    <p className="text-sm font-bold text-gray-900 dark:text-white mb-1">{title}</p>
    {children}
  </div>
);

export default function ForecastWhy({ why }) {
  if (!why) return null;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-4 text-sm text-gray-700 dark:text-gray-300 tabular-nums">
      <Part title="Các bước tính">
        <ol className="list-decimal pl-5 space-y-1">{why.steps.map(x => <li key={x}>{x}</li>)}</ol>
      </Part>
      <div className="flex flex-col gap-4 min-w-0">
        {why.versusLastYear.length > 0 && (
          <Part title="Vì sao tăng hay giảm so với năm trước">
            <ul className="list-disc pl-5 space-y-1">{why.versusLastYear.map(x => <li key={x}>{x}</li>)}</ul>
          </Part>
        )}
        <Part title="Điều có thể làm dự đoán sai">
          <ul className="list-disc pl-5 space-y-1">{[why.band, ...why.risks].map(x => <li key={x}>{x}</li>)}</ul>
        </Part>
      </div>
    </div>
  );
}
