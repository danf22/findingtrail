# Create users and roles

Sign-up for judges is open (see the README, Judge access); these commands create and manage the other accounts.

Sign-up is closed. Create every user. The password needs at least 12 characters (`minPasswordLength`):

```bash
printf %s "$PW" | aws amplifygen3 backend user create --email <email> --env production
```

Make a user an admin:

```bash
id=$(aws amplifygen3 backend user get --env production --email <email> --query Id --output text)
aws amplifygen3 db query "insert into public.admins (user_id) values ('$id')" --env production
```

Every user must enroll an authenticator app (TOTP) on first sign-in and save the 10 backup codes shown once.

Let a viewer skip MFA (it is ignored for admins):

```bash
id=$(aws amplifygen3 backend user get --app findingtrail --env production --email <email> --query Id --output text)
aws amplifygen3 db query "insert into public.mfa_exempt_users (user_id, note) values ('$id', 'demo account')" --app findingtrail --env production
```
Grant the read-only admin (auditor) role. An auditor sees the whole Admin screen and the admin-only reads (`audit_log`, assistant usage) but changes nothing; a user listed as both admin and auditor is treated as an admin:

```bash
id=$(aws amplifygen3 backend user get --app findingtrail --env production --email <email> --query Id --output text)
aws amplifygen3 db query "insert into public.auditors (user_id, note) values ('$id', 'read-only admin')" --app findingtrail --env production
```
An account an admin creates at another domain reads data only once it is a member (every account that existed when sign-up opened was added):

```bash
aws amplifygen3 db query "insert into public.members (user_id, note) values ('$id', 'invited')" --app findingtrail --env production
```
Revoke it with `delete from public.auditors where user_id = '<id>'`. The table has no grants to `authenticated` (migration `20260110000000_auditor_role.sql`).
Remove the exemption with `delete from public.mfa_exempt_users where user_id = '<id>'`. The table has no grants to `authenticated`, so no signed-in user can read or change it.
