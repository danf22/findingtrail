-- A CHECK constraint calls its function with the privileges of the role that writes the row. The platform grants
-- EXECUTE on new functions to service_role only, so the browser role `authenticated` could not update
-- gitlab_scanner_accounts or non_developer_accounts ("permission denied for function"). The owner and service_role
-- were unaffected, which is why tests did not catch it. Same fix as private.dashboard_spec_ok in 20260111000000.
-- GRANT is idempotent; service_role already has EXECUTE through the default ACL.
grant execute on function public.is_gitlab_scanner_accounts(jsonb) to authenticated;
grant execute on function public.is_non_developer_accounts(jsonb) to authenticated;
