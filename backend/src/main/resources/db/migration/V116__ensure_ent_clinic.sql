-- V100 seeded ENT for facilities that existed at the time. Make the clinic
-- available in facilities added later without changing existing clinic settings.
INSERT INTO department (facility_id, category_id, code, name, unit_type, consultation_enabled)
SELECT f.id, c.id, 'ENT', 'ENT Clinic', 'CONSULTATION', true
FROM facility f
CROSS JOIN department_category c
WHERE c.code = 'SPECIALIST'
  AND NOT EXISTS (
      SELECT 1 FROM department d
      WHERE d.facility_id = f.id AND (d.code = 'ENT' OR lower(d.name) = lower('ENT Clinic'))
  )
ON CONFLICT (facility_id, code) DO NOTHING;
