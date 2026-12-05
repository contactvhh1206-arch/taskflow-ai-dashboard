import axiosClient from '../api/axiosClient';

export const saveData = async ({ org_unit, entry_type, content, attachments = [], aiVectorData = '' }) => {
  const now = new Date();
  const displayTime = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  // Ca làm việc 9h sáng đến 3h khuya hôm sau — nếu giờ < 6h sáng thì vẫn thuộc ngày hôm trước
  const workDay = new Date(now);
  if (now.getHours() < 6) workDay.setDate(workDay.getDate() - 1);
  const date = `${workDay.getDate().toString().padStart(2, '0')}/${(workDay.getMonth() + 1).toString().padStart(2, '0')}/${workDay.getFullYear()}`;

  try {
    const result = await axiosClient.post('/api/logs', {
        org_unit,
        entry_type,
        content,
        attachments,
        ai_vector_data: aiVectorData,
        date,
        display_time: displayTime
    });
    
    if (result.success) {
      return { ...result.data, displayTime: result.data.display_time, aiVectorData: result.data.ai_vector_data };
    }
  } catch (error) {
    console.error('Lỗi khi lưu data:', error);
  }
  return null;
};

export const updateData = async (id, { content, attachments = [], aiVectorData = '', edit_history = [] }) => {
  const now = new Date();
  const displayTime = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

  try {
    const result = await axiosClient.put(`/api/logs/${id}`, {
        content,
        attachments,
        ai_vector_data: aiVectorData,
        display_time: displayTime,
        edit_history
    });
    
    if (result.success) {
      return { ...result.data, displayTime: result.data.display_time, aiVectorData: result.data.ai_vector_data };
    }
  } catch (error) {
    console.error('Lỗi khi cập nhật data:', error);
  }
  return null;
};

export const fetchHistory = async (filters = {}) => {
  try {
    const query = new URLSearchParams(filters).toString();
    const result = await axiosClient.get(`/api/logs?${query}`);
    if (result.success) {
      let filtered = result.data.map(item => ({
        ...item,
        displayTime: item.display_time,
        aiVectorData: item.ai_vector_data,
        editHistory: item.edit_history || []
      }));
      
      // Keep client-side fallback just in case backend doesn't filter perfectly yet
      if (filters.org_unit) filtered = filtered.filter(item => String(item.org_unit) === String(filters.org_unit));
      if (filters.entry_type) filtered = filtered.filter(item => item.entry_type === filters.entry_type);
      if (filters.date) filtered = filtered.filter(item => item.date === filters.date);
      
      return filtered;
    }
  } catch (error) {
    console.error('Lỗi khi fetch data:', error);
  }
  return [];
};

export const fetchAiSessions = async () => {
  try {
    const result = await axiosClient.get('/api/ai/sessions');
    if (result.success) return result.data;
    if (Array.isArray(result)) return result;
  } catch (error) {
    console.error('Lỗi fetch ai sessions:', error);
  }
  return [];
};

export const saveAiSession = async (sessionData) => {
  try {
    await axiosClient.post('/api/ai/sessions', sessionData);
  } catch (error) {
    console.error('Lỗi save ai session:', error);
  }
};

// API trả cột DB dạng snake_case (total_revenue, created_by) và timestamp là chuỗi số (BIGINT),
// còn frontend đọc/ghi camelCase. Thêm bí danh camelCase, giữ nguyên trường gốc.
const normalizeReport = (r) => ({
  ...r,
  totalRevenue: Number(r.totalRevenue ?? r.total_revenue ?? 0),
  createdBy: r.createdBy ?? r.created_by ?? '',
  editHistory: Array.isArray(r.editHistory) ? r.editHistory : (Array.isArray(r.edit_history) ? r.edit_history : []),
  timestamp: Number(r.timestamp) || Date.parse(r.updated_at || r.created_at) || null,
});

export const fetchReports = async () => {
  try {
    const result = await axiosClient.get('/api/reports');
    if (result.success) return (result.data || []).map(normalizeReport);
  } catch (error) {
    console.error('Lỗi lấy báo cáo doanh thu:', error);
  }
  return [];
};

export const saveReport = async (reportData) => {
  try {
    const result = await axiosClient.post('/api/reports', reportData);
    return result.success;
  } catch (error) {
    console.error('Lỗi lưu báo cáo doanh thu:', error);
    return false;
  }
};


export const streamAIChat = async (message, sessionId, token, onChunk, onDone, onError) => {
    try {
        const response = await fetch(`${import.meta.env.VITE_API_URL || 'https://taskflow-ai-dashboard.onrender.com'}/api/ai/chat`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}` // Bắt buộc truyền Token JWT từ Context
            },
            body: JSON.stringify({ message, session_id: sessionId })
        });

        if (!response.ok) throw new Error("Lỗi kết nối hệ thống AI.");

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        while (true) {
            const { done, value } = await reader.read();
            if (done) {
                if (onDone) onDone();
                break;
            }
            
            const chunk = decoder.decode(value, { stream: true });
            buffer += chunk;
            const lines = buffer.split('\n');
            buffer = lines.pop(); // Giữ lại phần lỡ dở cho lần lặp sau
            
            for (const line of lines) {
                if (line.startsWith('data: ') && line !== 'data: [DONE]') {
                    try {
                        const parsed = JSON.parse(line.substring(6));
                        if (parsed.content && onChunk) {
                            onChunk(parsed.content); // Bắn chữ về UI
                        } else if (parsed.error && onError) {
                            onError(parsed.error);
                        }
                    } catch (e) {
                        // Bỏ qua lỗi parse dở dang của luồng Stream
                    }
                }
            }
        }
    } catch (error) {
        console.error("Lỗi streamAIChat:", error);
        if (onError) onError(error);
    }
};

// --- Nhập file tổng tháng & đối chiếu tài chính (/api/finance) ---
// Cài đặt (giá vé, dịch vụ, giá riêng, mã KM) theo tháng; tháng chưa có bộ riêng nhận bộ của tháng gần nhất trước đó
export const fetchFinanceConfig = async (month) => {
  const result = await axiosClient.get(`/api/finance/config?month=${encodeURIComponent(month)}`);
  return result.data;
};

export const saveFinanceConfig = async (config) => {
  return axiosClient.put('/api/finance/config', config);
};

export const fetchFinanceMonths = async () => {
  const result = await axiosClient.get('/api/finance/months');
  return result.data || [];
};

export const fetchFinanceMonth = async (month) => {
  const result = await axiosClient.get(`/api/finance/month?month=${encodeURIComponent(month)}`);
  return result.data;
};

export const fetchRevenueForecast = async () => {
  const result = await axiosClient.get('/api/finance/forecast');
  return result.data;
};

export const saveForecastSettings = async (flatBandPct) => {
  return axiosClient.put('/api/finance/forecast/settings', { flatBandPct });
};

export const fetchRevenueSources = async (month) => {
  const result = await axiosClient.get(`/api/finance/revenue-sources?month=${encodeURIComponent(month)}`);
  return result.data;
};

export const fetchMonthConclusion = async (month) => {
  const result = await axiosClient.get(`/api/finance/conclusion?month=${encodeURIComponent(month)}`);
  return result.data;
};

export const fetchNarrative = async (month) => {
  const result = await axiosClient.get(`/api/finance/conclusion/narrative?month=${encodeURIComponent(month)}`);
  return result.data;
};

export const createNarrative = async (month) => {
  const result = await axiosClient.post('/api/finance/conclusion/narrative', { month }, { timeout: 130000 });
  return result.data;
};

export const fetchClosedMonth = async () => {
  const result = await axiosClient.get('/api/finance/conclusion/closed');
  return result.data || null;
};

export const fetchForecastWarnings = async () => {
  const result = await axiosClient.get('/api/finance/forecast/warnings');
  return result.data || [];
};

export const importFinanceWorkbook = async (payload) => {
  return axiosClient.post('/api/finance/import', payload);
};

// Cơ sở tạm dừng (migration 013). Trả { data: [...], ready } — ready = false khi chưa chạy migration
export const fetchFacilityPauses = async () => axiosClient.get('/api/finance/pauses');
export const createFacilityPause = async (pause) => axiosClient.post('/api/finance/pauses', pause);
export const updateFacilityPause = async (id, pause) => axiosClient.put(`/api/finance/pauses/${id}`, pause);
export const deleteFacilityPause = async (id) => axiosClient.delete(`/api/finance/pauses/${id}`);

// KPI ngày theo cơ sở, lưu theo tháng dạng "12/2026"
export const fetchKpiMonths = async () => axiosClient.get('/api/kpi/months');
export const fetchKpiForMonth = async (applyMonth) => axiosClient.get('/api/kpi', { params: { month: applyMonth } });
