-- Database-level guard for "the AI never overwrites an admin correction": a write that would change an
-- admin-corrected row to a non-admin source keeps the row as it is.
create function private.keep_admin_classification() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.source = 'admin' and new.source <> 'admin' then
    return old;
  end if;
  return new;
end;
$$;
create trigger reply_classifications_keep_admin
  before update on public.reply_classifications
  for each row execute function private.keep_admin_classification();
