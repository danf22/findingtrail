-- Chat guardrail record: counts and policy names of what Amazon Bedrock Guardrails blocked or masked in a turn.
-- Written only by the chat Lambda (service_role). Never holds blocked text, questions, tool results or matched strings.
-- The existing select grant and RLS policy on chat_messages cover the new column.
alter table public.chat_messages
  add column guardrail jsonb check (guardrail is null or jsonb_typeof(guardrail) = 'object');
