-- Khoảng cơ sở tạm dừng nhận khách. Ngày nằm trong khoảng này không phải "thiếu số":
-- kết luận tháng không chờ số của cơ sở đó, dự đoán tính 0 cho ngày nghỉ, heatmap ghi "Tạm dừng".
-- end_date là ngày nghỉ cuối cùng (tính cả ngày đó); để trống khi chưa biết ngày mở lại.
-- Backend ghi qua kết nối Postgres trực tiếp nên bật RLS không kèm policy để chặn API công khai của Supabase.

CREATE TABLE IF NOT EXISTS facility_pauses (
    id SERIAL PRIMARY KEY,
    facility_code VARCHAR(20) NOT NULL,      -- 41, ACE, PQ, PA, PAV, PAK
    start_date DATE NOT NULL,
    end_date DATE,
    note TEXT,
    created_by TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS idx_facility_pauses_code ON facility_pauses (facility_code);

ALTER TABLE facility_pauses ENABLE ROW LEVEL SECURITY;
