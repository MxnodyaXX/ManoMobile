-- ============================================================================
-- Mano Mobile — a customer can say no to messages about their repair
--
-- The new repair form asks whether to message this customer. When the answer is
-- no, nothing about that job is sent: not the automatic updates, not a pickup
-- reminder, and not a message typed by hand. The send route checks this column
-- itself, so no screen can get round it.
--
-- Every existing job keeps getting messages as before (the default is yes).
-- ============================================================================

alter table public.repair_jobs
  add column if not exists send_sms boolean not null default true;

comment on column public.repair_jobs.send_sms is
  'False when the customer asked not to be messaged about this job. The SMS send route and the pickup reminder both refuse to message it.';
