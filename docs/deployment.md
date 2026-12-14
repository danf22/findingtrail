# Deployment and operations

How production is deployed and checked. The sync Lambda is in [GitHub sync](github-sync.md).

## Deploy
Production is the Amplify app `findingtrail`, `us-east-1`, connected to `github.com/danf22/findingtrail`:

- **Push to `main`**: Amplify applies pending `migrations/` and then builds and publishes the SPA. Pull requests from forks never deploy (`--deploy-on-fork-pull-request disable` on both environments).
- **Manual deploy** of the local checkout: `aws amplifygen3 deployment create --app findingtrail --env production`.
- **Sync Lambda**: deployed separately with SAM, see [GitHub sync, step 3](github-sync.md#3-deploy-order).
Build settings (stored in the app and in `amplify.jsonc`): install `npm install --no-audit --no-fund`, build `npm run build`, output directory `dist`. The SDK requires Node >= 22.12.
To create the app from scratch in another account:

```bash
export AWS_REGION=us-east-1
aws amplifygen3 create --git https://github.com/<owner>/<repo>   # reads amplify.jsonc and creates the backend
aws amplifygen3 env edit --app findingtrail --env preview --deploy-on-fork-pull-request disable
git push origin main                                             # first deployment applies the migrations
aws amplifygen3 backend seed --app findingtrail --env production # optional demo data
```
The free plan pauses an unused backend after 7 days; resume it with `aws amplifygen3 backend resume`.

## Slack notifications
Optional; see [Slack notifications](slack-notifications.md). What deployment needs:
- Migration `20260122000000_slack_notifications` (settings columns, trigger and the `slack_notifications_sent` table). It applies on push to `main` like the others.
- SSM parameter `<prefix>/slack-webhook` (SecureString, default `aws/ssm` key). Admin creates it when you paste the webhook URL; you do not create it by hand. The SAM stack grants the sync Lambda `ssm:GetParameter` and `ssm:PutParameter` on it and `ssm:DeleteParameter` on that one parameter only. Redeploy the stack with `sam deploy` and the existing parameters to apply the policy.
- Environment variable `APP_URL` on the sync Lambda, used for thread links. The template sets it to `CustomOrigin` when that is not empty, otherwise `AppOrigin`. No new required parameter.

## Names kept until after the hackathon
These identifiers still use the old product name and are intentionally unchanged, so nothing deployed breaks. Do not rename them before the hackathon ends:

- Lambda stack name `aikido-github-sync`
- (The GitHub App was renamed: its slug is now `findingtrail`)
- SSM parameter prefix `/aikido-pr-insights/production/github`
- The browser localStorage key
- The local directory name (the repository is now danf22/findingtrail)

## Seed demo data

```bash
aws amplifygen3 backend seed --env production
```

Deployments never run `seed.sql`. The statements are idempotent: running the seed twice does not duplicate rows (verified locally with `local backend seed`).

## Verify

```bash
aws amplifygen3 db lint --env production --fail-on error
aws amplifygen3 migration list --env production
aws amplifygen3 db query "select column_name from information_schema.columns where table_schema='auth' and table_name='user'" --env production
```

The last query confirms that `twoFactorEnabled` exists on `auth."user"`. The app reads that flag from the sign-in response and `getSession()`, not from SQL. No database function depends on it (an earlier `private.mfa_ok()` gate was dropped because SQL cannot read the column). Then sign in to https://findingtrail.amplify.app with an admin user, complete TOTP enrollment, and open the explorer, a thread, the dashboard and the CSV export; the export should add a row visible to admins in `audit_log`.
