-- Only a change to the scanner accounts list sends GitLab projects back to the start of their history.
-- A newly listed scanner user turns stored comments into scanner threads, which needs the merge requests to be
-- read again from GitLab. The non-developer list needs no re-read: the rerole task recomputes roles,
-- first_dev_reply_at and classifications from the comments already stored. The trigger created in
-- 20260123000000_gitlab_scanner_accounts.sql keeps calling this function.
-- Limit: removing an account from the non-developer list on GitLab is not undone by rerole alone, because the bot
-- flag is not stored. It needs a re-read (manual cursor reset by the operator).
create or replace function public.gitlab_accounts_reset_cursors() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.gitlab_scanner_accounts is distinct from old.gitlab_scanner_accounts then
    update public.repos set cursor = null, sync_state = 'pending' where source = 'gitlab';
  end if;
  return new;
end;
$$;
revoke all on function public.gitlab_accounts_reset_cursors() from public;
