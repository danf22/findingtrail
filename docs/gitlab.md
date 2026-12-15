# GitLab

Reading GitLab merge request comments.

FindingTrail also reads the comments that scanner bots leave on GitLab merge requests, from gitlab.com or a self-managed instance. They become the same threads, metrics, AI analysis and dashboards as GitHub comments.

- **Connect:** under Admin → Advanced options → **GitLab connection**, enter the GitLab address (default `https://gitlab.com`) and an access token (personal, group or project) with **only the `read_api` scope**. The sync function checks it against GitLab (`GET /user`), refuses a token with the `api` scope, and stores it as an SSM SecureString parameter `<SsmPrefix>/gitlab-token`; the database keeps only the host and the token's account name. The Lambda role gets `ssm:GetParameter` and `ssm:PutParameter` on that one parameter.
- **Choose projects:** **Load GitLab projects** lists the projects the token is a member of (not included); tick them in the repository table, or use **Add repositories → A GitLab project** to pick from the list or paste project URLs. A GitLab project is stored as `host/group/project` (for example `gitlab.com/acme/api`), so it never collides with a GitHub `owner/repo`.
- **Sync:** the backfill and the 6-hourly reconcile read merge requests updated since the project's cursor, oldest first, and all their discussions. A discussion on the diff (`DiffNote`) is an inline thread with its resolution (resolved, resolved by); every other note is a conversation comment; system notes are skipped. Bots are told apart by GitLab's `bot` flag and by the scanner login patterns in Admin; accounts that GitLab does not flag are added by name (see [Scanners that comment as a normal user](#scanners-that-comment-as-a-normal-user)). A project GitLab answers 404 for becomes "No access" and keeps its data.
- **Routes** (admin unless noted): `GET /gitlab/status` (admins and auditors), `POST /gitlab/connect`, `POST /gitlab/projects/sync`, `POST /gitlab/projects`. Migration `20260119000000_gitlab.sql` adds `repos.provider_project_id` and the GitLab host and account to `app_config`.
- **Not built yet:** GitLab webhooks (changes arrive with the next scheduled sync), one token per project or group, and outdated diff discussions (always shown as current).
- **Not verified end to end:** no GitLab scanner thread has been created in production yet. See [Verification status](#verification-status) below.

## Scanners that comment as a normal user
Since fix F3 a comment author counts as a scanner only when it is a bot: GitLab's `bot` flag, or a login ending in `[bot]`. Some scanners post on GitLab as an ordinary user. The Snyk integration comments as the user `snyk`, and a project service account (username `service_account_project_<project id>_<hash>`, display name "Snyk-bot") posts the Merge Risk reviews. Without extra setup their comments are read as developer replies and no scanner thread is created.

An admin names those accounts under Admin → Advanced options → **GitLab scanner accounts**: an exact GitLab username and the tool it reads as (Aikido, Snyk, Wiz, SonarQube Cloud, Dependabot or AWS Continuum).

- **Exact usernames only.** The comparison ignores case (GitLab usernames are unique) and accepts no wildcard or pattern. A look-alike such as `snyk-evil` or `Snyk2` stays a developer. This is why the list exists instead of a looser login pattern: a pattern would let anyone register a matching username and have their comment read as a scanner, which is the hole F3 closed. Usernames are 1 to 255 characters of letters, digits, `_`, `.` and `-`; at most 50 accounts.
- **The list names the tool.** A listed account is read as a scanner of the tool chosen in the list, not of whichever tool's bot pattern matches the name. The default Snyk pattern is anchored (`^snyk(-io|-bot)?(\[bot\])?$`), so it would not match a service account name. The tool must be enabled.
- **GitLab only.** The list is read by the GitLab sync. GitHub comments, and GitLab users that are not listed, follow the bot rule as before.
- **Where it lives.** Column `app_config.gitlab_scanner_accounts` (jsonb, default `[]`), for example `[{"username": "snyk", "tool": "snyk"}]`, checked by the database (shape, size, username alphabet, known tool ids, no duplicates). Migration `20260123000000_gitlab_scanner_accounts.sql`. Admins may update only this column from the browser; auditors see it read-only; it is disabled in demo mode.

### After adding an account
Comments by a user you list now were stored earlier as developer comments, and no scanner thread exists for them. Saving a changed list sends every GitLab project back to the start of its history (the migration's trigger sets `repos.cursor` to null and `sync_state` to `pending` for GitLab repos). The next sync (scheduled, or **Sync** in Admin) reads those projects' merge requests again from the history start, within the same time budget per run as any first sync; a project that does not finish continues on the next run.

What happens to the data already stored:
- Comments are upserted by id, so none is duplicated or deleted. A comment by a listed user changes role from developer to scanner.
- Merge requests where the listed user's comment is the first scanner comment get a new thread.
- A conversation thread that already existed on a merge request is rebuilt from its stored comments plus the re-read ones. A listed user's comment that used to count as a developer reply no longer does, so `first_dev_reply_at` is recalculated, and that comment can start or join the thread of its own tool.
- Thread resolution, labels and classifications stored on existing threads are kept.
- The reparse route (`reparse`) does not apply the list. It only re-parses threads that already exist from their stored first scanner comment, and there is none for these accounts until the re-read has run.
- Projects included after the list was saved are read from the start anyway.

## Verification status
- Verified: the parser on real public Snyk comments from two public GitLab projects (read-only, no token): the "checks have passed" comment and the Merge Risk badge are read as `scan_passed` and `upgrade_risk`; the "checks are incomplete" comment is read as `scan_error`/`info` (a non-finding) when no engine row lists issues, which is the case for all 13 real comments checked. An incomplete comment that lists issues is read like a failed scan; that branch is covered by synthetic tests, not by a real comment. Details and counts are in [verification-status.md](verification-status.md).
- Verified by tests: the mapping (listed, unlisted look-alike, case, GitHub unaffected), the thread creation from a fake GitLab client, the migration text and the editor.
- Not verified: an end-to-end sync of a live GitLab project with a listed account. That needs the owner to deploy this change, apply the migration and add the account in Admin.
- Observation: the merge request page JSON (`discussions.json`, no token) gives the author `bot` flag. The user `snyk` has `bot: false`, which is why it needs the list. The project service account has `bot: true`, so it is read as a scanner without the list, but only the list sets its tool. The anonymous REST notes endpoint answers 401. Per-comment-kind counts are in [verification-status.md](verification-status.md#gitlab-real-comment-check).
