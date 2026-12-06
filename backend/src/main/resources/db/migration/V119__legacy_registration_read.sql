-- Original registration details are demographic history, separate from
-- imported triage and other clinical records. Only the admin bundle receives
-- this narrow read permission.
INSERT INTO permission (code, module, description, is_clinical)
VALUES ('LEGACY_REGISTRATION_READ', 'patients', 'Read imported receptionist registration details', FALSE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permission (role_id, permission_id)
SELECT r.id, p.id FROM role r CROSS JOIN permission p
WHERE r.code = 'ADMIN' AND p.code = 'LEGACY_REGISTRATION_READ'
ON CONFLICT DO NOTHING;
