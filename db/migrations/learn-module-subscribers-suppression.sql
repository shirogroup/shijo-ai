-- Bounce, complaint, and suppression flags for the Module 1 list.
-- Apply after db/migrations/learn-module-subscribers.sql.
-- The app does not run this file. Until it is applied, the Resend webhook
-- still sets unsubscribed_at and does not fail the request.

ALTER TABLE learn_module_subscribers
  ADD COLUMN IF NOT EXISTS suppressed_at timestamp;

ALTER TABLE learn_module_subscribers
  ADD COLUMN IF NOT EXISTS suppression_reason varchar(40);
