-- Cost estimate of false positives: developer minutes spent on a finding they call a false positive, and the cost
-- of one developer hour. Read by every signed-in reader (app_config_select), changed by admins only
-- (app_config_update_admin). No new grant: app_config already has select and update.
alter table public.app_config
  add column cost_minutes_per_fp integer not null default 15 check (cost_minutes_per_fp between 1 and 480),
  add column cost_hourly_rate numeric(10, 2) not null default 75 check (cost_hourly_rate between 0 and 2000),
  add column cost_currency text not null default 'USD' check (cost_currency in ('USD', 'EUR', 'GBP', 'COP', 'MXN', 'BRL', 'CAD', 'AUD'));
