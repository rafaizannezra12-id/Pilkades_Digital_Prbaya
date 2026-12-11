-- Permit dashboard presence events in the operational audit log.
-- These event types are written by pilkades-data-sync for KPPS presence monitoring.
ALTER TABLE public.pilkades_operational_data_audit
  DROP CONSTRAINT IF EXISTS pilkades_operational_data_audit_action_check;

ALTER TABLE public.pilkades_operational_data_audit
  ADD CONSTRAINT pilkades_operational_data_audit_action_check
  CHECK (action IN ('insert', 'update', 'delete', 'heartbeat', 'dashboard_view'));
