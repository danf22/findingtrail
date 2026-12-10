# AWS Agent Toolkit: Amplify skill

This page is the hackathon evidence that the Amplify skill was installed in the AWS Agent Toolkit and used to build FindingTrail.

## Installed

The `aws-amplify` skill was installed with the AWS Agent Toolkit on 2026-12-08 at 22:45 (UTC-5):

```bash
aws agent-toolkit add-skill --skill-name aws-amplify
```

`aws agent-toolkit list-installed-skills` lists it for three agents:

| Agent | Path |
| --- | --- |
| Kiro (used to build this app) | `~/.kiro/skills/aws-amplify/SKILL.md` |
| Claude Code | `~/.claude/skills/aws-amplify/SKILL.md` |
| Universal (Codex, Devin, Gemini CLI, OpenCode, Windsurf) | `~/.agents/skills/aws-amplify/SKILL.md` |

The skill covers AWS Amplify Gen 3 (`aws amplifygen3`) and Gen 2, with 98 reference files.

![aws agent-toolkit list-installed-skills showing aws-amplify for Universal, Claude Code and Kiro](images/agent-toolkit-skills.png)

## Used

The app was built in Kiro. The `aws-amplify` skill was activated in the Kiro session and its references drove these decisions:

- **Gen 3 detection.** The project has `amplify.jsonc`, so the skill routes every task to Gen 3 (`aws amplifygen3`) and never mixes in the Gen 2 CLI (`ampx`).
- **Free plan check.** `aws amplifygen3 app get --app findingtrail` reports the backend's `BCU-hours this month` and `Last used` (skill reference `backend-environments.md`). The Amplify console (Amplify plan) shows the account `524419233997` on the **Basic** plan ($0 per month), which includes 200 BCU-hours and 2 GB of database storage, up to 2 backends, and 5 vCPU-hours and 400 GB-hours of hosting memory per month. The backend used 2.17 BCU-hours in its first two days, including heavy testing.
- **Staying live during judging.** On the free plan the service pauses a backend that no branch has used for 7 days, and a paused backend serves no requests until `aws amplifygen3 backend resume` (`backend-environments.md`). The sync Lambda's scheduled reconcile runs every 6 hours and reads and writes the backend, which moves `Last used` (observed: a run at 21:00 set it to 21:05 with no user activity), so the backend does not reach 7 idle days.
- **Data access.** Every table is created by a migration in `migrations/` with its grants, row-level security enabled and policies that use `(select auth.uid())`; applied migrations are never edited (`backend-auth-grants-rls.md`, `backend-migrations-create.md`).
- **Keys.** Only the publishable key and backend URL are inlined into the browser build; everything that bypasses RLS stays server-side in the Lambda (`backend-sdk-client.md`).

## Amplify plan

The account runs on the free **Basic** plan (Amplify console, Amplify plan, "Current plan"):

![Amplify console showing the Basic plan as the current plan for account 524419233997](images/amplify-plan-basic.png)

## Commands from the skill used in this project

```bash
aws amplifygen3 app list                                   # verify credentials first
aws amplifygen3 app get --app findingtrail                 # backend status, BCU-hours, last used
aws amplifygen3 local run                                  # local backend and dev server
aws amplifygen3 migration list --app findingtrail --env production
aws amplifygen3 deployment list --app findingtrail --env production
aws amplifygen3 backend resume --app findingtrail         # only if the backend was paused
```
