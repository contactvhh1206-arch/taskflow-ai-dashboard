-- Nhận định AI của kết luận tháng: mỗi tháng giữ một bài mới nhất, kèm dấu vết bộ số đã dùng.
-- Số chưa đổi thì dùng lại bài cũ, không gọi AI lần nữa.
-- Backend ghi qua kết nối Postgres trực tiếp nên bật RLS không kèm policy để chặn API công khai của Supabase.

CREATE TABLE IF NOT EXISTS finance_month_narratives (
    month VARCHAR(7) PRIMARY KEY,            -- 'YYYY-MM'
    data_hash VARCHAR(64) NOT NULL,          -- sha256 của khối dữ liệu đã gửi cho AI
    content TEXT NOT NULL,
    model TEXT,
    created_by INTEGER,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE finance_month_narratives ENABLE ROW LEVEL SECURITY;
