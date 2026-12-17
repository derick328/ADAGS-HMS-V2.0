ALTER TABLE service_item ADD COLUMN archived_at TIMESTAMPTZ;
ALTER TABLE service_item ADD COLUMN archived_by UUID REFERENCES app_user(id);
