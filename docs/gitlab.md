# GitLab

Reading GitLab merge request comments.

FindingTrail also reads the comments that scanner bots leave on GitLab merge requests, from gitlab.com or a self-managed instance. They become the same threads, metrics, AI analysis and dashboards as GitHub comments.

- **Connect:** under Admin → Advanced options → **GitLab connection**, enter the GitLab address (default `https://gitlab.com`) and an access token (personal, group or project) with **only the `read_api` scope**. The sync function checks it against GitLab (`GET /user`), refuses a token with the `api` scope, and stores it as an SSM SecureString parameter `<SsmPrefix>/gitlab-token`; the database keeps only the host and the token's account name. The Lambda role gets `ssm:GetParameter` and `ssm:PutParameter` on that one parameter.
- **Choose projects:** **Load GitLab projects** lists the projects the token is a member of (not included); tick them in the repository table, or use **Add repositories → A GitLab project** to pick from the list or paste project URLs. A GitLab project is stored as `host/group/project` (for example `gitlab.com/acme/api`), so it never collides with a GitHub `owner/repo`.
- **Sync:** the backfill and the 6-hourly reconcile read merge requests updated since the project's cursor, oldest first, and all their discussions. A discussion on the diff (`DiffNote`) is an inline thread with its resolution (resolved, resolved by); every other note is a conversation comment; system notes are skipped. Bots are told apart by GitLab's `bot` flag and by the scanner login patterns in Admin. A project GitLab answers 404 for becomes "No access" and keeps its data.
- **Routes** (admin unless noted): `GET /gitlab/status` (admins and auditors), `POST /gitlab/connect`, `POST /gitlab/projects/sync`, `POST /gitlab/projects`. Migration `20260119000000_gitlab.sql` adds `repos.provider_project_id` and the GitLab host and account to `app_config`.
- **Not built yet:** GitLab webhooks (changes arrive with the next scheduled sync), one token per project or group, and outdated diff discussions (always shown as current).
- **Not verified:** the comment formats of scanner bots on GitLab. The parsers were verified on GitHub comments; GitLab bot logins are set per instance, so adjust the login patterns in Admin if a bot is not recognized. Tested with recorded API shapes, not against a live GitLab project yet.
