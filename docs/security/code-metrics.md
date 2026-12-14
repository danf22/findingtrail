# Code metrics

Complexity and size numbers for FindingTrail, measured on 2026-12-14. Part of the [security assessment](assessment.md).

## Tools and commands

| Tool | Version | Scope |
| --- | --- | --- |
| CLOC | 2.12 | Whole working tree, excluding `node_modules`, `dist`, `.git`, `.agents` and `screenshots` |
| Lizard | 1.26.1 | `src/`, `packages/` and `functions/`, TypeScript and TSX, test files (`*.test.ts`, `*.test.tsx`) excluded |

All numbers on this page come from one fresh run on 2026-12-14, on the working tree after the resolver-kind fix. The commands:

```
cloc --exclude-dir=node_modules,dist,.git,.agents,screenshots .
lizard -l typescript -l tsx -C 15 -L 100 -x "*.test.ts" -x "*.test.tsx" src packages functions
```

Lizard was installed with pip in a temporary virtual environment outside the repo, and CLOC with Homebrew. Neither is a dependency of the project.

Lizard ran with thresholds `-C 15 -L 100`: a function is flagged when its cyclomatic complexity (CCN) is above 15 or its length is above 100 lines. "Length" is the full line span of the function, not the count of code lines (NLOC).

## CLOC

| Language | Files | Blank | Comment | Code |
| --- | --- | --- | --- | --- |
| JavaScript | 1 | 619 | 4,471 | 43,604 |
| TypeScript | 240 | 959 | 1,262 | 26,970 |
| JSON | 16 | 0 | 0 | 6,815 |
| SQL | 25 | 95 | 160 | 1,823 |
| CSS | 10 | 67 | 97 | 1,399 |
| Markdown | 11 | 243 | 0 | 1,309 |
| YAML | 3 | 9 | 23 | 504 |
| HTML | 1 | 0 | 0 | 25 |
| SVG | 1 | 0 | 2 | 25 |
| **Total** | **308** | **1,992** | **6,015** | **82,474** |

The single JavaScript file is `functions/github-sync/dist-chat/index.mjs`, a bundled build output of the chat Lambda. It is git-ignored and built by `npm run build:function`, but CLOC reads the working tree, so it is counted: 43,604 of the 82,474 code lines. Hand-written code is mostly the 26,970 TypeScript lines (tests included).

## Lizard

| Metric | Value |
| --- | --- |
| Source NLOC (tests excluded) | 16,964 |
| Functions | 2,171 |
| Average NLOC per function | 6.7 |
| Average CCN | 2.9 |
| Functions flagged (CCN above 15 or length above 100) | 68 |
| Of those, CCN above 15 | 53 |
| Of those, length above 100 | 29 |

Two of the 68 flagged entries are test-support helpers that are not `*.test.*` files: `row` in `packages/domain/src/ai/testRows.ts` and `fakeDb` in `functions/github-sync/src/testing/fakeDb.ts`.

A note on consistency: an earlier draft of this page quoted an average CCN of 3.3 with 1,141 functions. Those figures come from running Lizard with `-l typescript` alone, which skips `.tsx` files (React components). Adding `-l tsx`, as in the command above, gives the numbers in this table. Every figure on this page, in the [assessment](assessment.md) and in the README comes from the single run above.

### Functions with CCN above 15

| Function | CCN | Length (lines) | Location |
| --- | --- | --- | --- |
| `route` | 54 | 94 | `functions/github-sync/src/handler.ts:110` |
| `reparseThreads` | 45 | 94 | `functions/github-sync/src/routes/reparse.ts:38` |
| `matchesFilters` | 41 | 28 | `packages/domain/src/query/filters.ts:18` |
| `AddReposWizard` | 41 | 266 | `src/ui/AddReposWizard.tsx:28` |
| `syncRepo` | 39 | 128 | `functions/github-sync/src/sync/repo.ts:69` |
| `(anonymous)` | 36 | 161 | `functions/github-sync/src/chat/handler.ts:127` |
| `runClassify` | 35 | 111 | `functions/github-sync/src/ai/classify.ts:47` |
| `ChatPanel` | 35 | 455 | `src/ui/chat/ChatPanel.tsx:152` |
| `syncGitlabRepo` | 32 | 83 | `functions/github-sync/src/gitlab/sync.ts:56` |
| `dispatch` | 32 | 48 | `functions/github-sync/src/routes/webhook.ts:66` |
| `DashboardView` | 32 | 161 | `src/ui/dashboards/DashboardView.tsx:37` |
| `demoChatReply` | 31 | 96 | `packages/domain/src/chat/demo.ts:39` |
| `parseToolFilters` | 29 | 37 | `packages/domain/src/chat/tools.ts:134` |
| `(anonymous)` | 28 | 72 | `src/ui/chat/ChatPanel.tsx:485` |
| `generateDemoDataset` | 27 | 166 | `packages/domain/src/demo/generate.ts:173` |
| `runChatTurn` | 26 | 121 | `functions/github-sync/src/chat/turn.ts:156` |
| `ingestComments` | 26 | 97 | `functions/github-sync/src/sync/ingest.ts:110` |
| `parseInsightsOutput` | 26 | 55 | `packages/domain/src/ai/validate.ts:61` |
| `Body` | 26 | 179 | `src/ui/dashboards/WidgetView.tsx:85` |
| `AiSection` | 25 | 106 | `src/ui/Admin.tsx:654` |
| `BlockedNotes` | 25 | 71 | `src/ui/AiRunList.tsx:72` |
| `runInsights` | 24 | 87 | `functions/github-sync/src/ai/insights.ts:76` |
| `describeError` | 24 | 30 | `src/auth/authClient.ts:96` |
| `readStream` | 23 | 41 | `functions/github-sync/src/chat/converse.ts:127` |
| `sendMessage` | 23 | 39 | `src/data/chatClient.ts:157` |
| `parseFinding` | 22 | 20 | `packages/domain/src/parser.ts:79` |
| `SetupGuide` | 22 | 208 | `src/ui/SetupGuide.tsx:112` |
| `readBody` | 21 | 22 | `functions/github-sync/src/chat/handler.ts:80` |
| `parseToolInput` | 21 | 55 | `packages/domain/src/chat/tools.ts:188` |
| `CostSection` | 21 | 59 | `src/ui/Admin.tsx:760` |
| `AppShell` | 21 | 113 | `src/ui/AppShell.tsx:25` |
| `ThreadDetail` | 21 | 119 | `src/ui/ThreadDetail.tsx:16` |
| `WidgetEditor` | 21 | 134 | `src/ui/dashboards/WidgetEditor.tsx:88` |
| `invokeModel` | 20 | 39 | `functions/github-sync/src/ai/bedrock.ts:118` |
| `gitlabConnect` | 20 | 31 | `functions/github-sync/src/routes/gitlab.ts:29` |
| `runSync` | 20 | 56 | `functions/github-sync/src/sync/repo.ts:198` |
| `parseWidget` | 20 | 43 | `packages/domain/src/dashboards/validate.ts:62` |
| `parseChatEvent` | 19 | 40 | `src/data/chatClient.ts:35` |
| `setupSteps` | 19 | 57 | `src/ui/SetupGuide.tsx:46` |
| `syncInstallationRepos` | 17 | 48 | `functions/github-sync/src/routes/repos.ts:23` |
| `(anonymous)` | 17 | 46 | `packages/domain/src/ai/aggregates.ts:43` |
| `filtersFromSearch` | 17 | 24 | `packages/domain/src/query/serialize.ts:20` |
| `SyncPanel` | 17 | 71 | `src/ui/Admin.tsx:488` |
| `RunItem` | 17 | 44 | `src/ui/AiRunList.tsx:144` |
| `Boards` | 17 | 73 | `src/ui/dashboards/Boards.tsx:15` |
| `mergeRequestToPull` | 16 | 17 | `functions/github-sync/src/gitlab/map.ts:56` |
| `discussionsToComments` | 16 | 28 | `functions/github-sync/src/gitlab/map.ts:81` |
| `connectComplete` | 16 | 35 | `functions/github-sync/src/routes/connect.ts:22` |
| `fromRow` | 16 | 20 | `functions/github-sync/src/sync/ingest.ts:55` |
| `row` | 16 | 61 | `packages/domain/src/ai/testRows.ts:5` |
| `extractJson` | 16 | 28 | `packages/domain/src/ai/validate.ts:7` |
| `AssistantSection` | 16 | 59 | `src/ui/Admin.tsx:869` |
| `activeChips` | 16 | 18 | `src/ui/FilterBar.tsx:16` |

### Functions longer than 100 lines

| Function | CCN | Length (lines) | Location |
| --- | --- | --- | --- |
| `ChatPanel` | 35 | 455 | `src/ui/chat/ChatPanel.tsx:152` |
| `AddReposWizard` | 41 | 266 | `src/ui/AddReposWizard.tsx:28` |
| `Landing` | 6 | 211 | `src/ui/landing/Landing.tsx:444` |
| `createAdminApi` | 1 | 210 | `src/data/postgrestSource.ts:192` |
| `SetupGuide` | 22 | 208 | `src/ui/SetupGuide.tsx:112` |
| `Body` | 26 | 179 | `src/ui/dashboards/WidgetView.tsx:85` |
| `generateDemoDataset` | 27 | 166 | `packages/domain/src/demo/generate.ts:173` |
| `DashboardEditor` | 9 | 166 | `src/ui/dashboards/DashboardView.tsx:238` |
| `createChatHandler` | 1 | 163 | `functions/github-sync/src/chat/handler.ts:126` |
| `appendOtherToolThreads` | 13 | 163 | `packages/domain/src/demo/generate.ts:407` |
| `(anonymous)` | 36 | 161 | `functions/github-sync/src/chat/handler.ts:127` |
| `DashboardView` | 32 | 161 | `src/ui/dashboards/DashboardView.tsx:37` |
| `fakeBackendClient` | 4 | 158 | `src/data/fakeClient.ts:20` |
| `FilterBar` | 13 | 147 | `src/ui/FilterBar.tsx:56` |
| `createAuthApi` | 1 | 141 | `src/auth/authClient.ts:130` |
| `WidgetEditor` | 21 | 134 | `src/ui/dashboards/WidgetEditor.tsx:88` |
| `RepositoriesTable` | 14 | 133 | `src/ui/Admin.tsx:324` |
| `createDemoAdmin` | 1 | 129 | `src/data/demoSource.ts:163` |
| `syncRepo` | 39 | 128 | `functions/github-sync/src/sync/repo.ts:69` |
| `runChatTurn` | 26 | 121 | `functions/github-sync/src/chat/turn.ts:156` |
| `createDataSource` | 2 | 120 | `src/data/createDataSource.ts:38` |
| `ReportBody` | 8 | 120 | `src/ui/Report.tsx:123` |
| `ThreadDetail` | 21 | 119 | `src/ui/ThreadDetail.tsx:16` |
| `AppShell` | 21 | 113 | `src/ui/AppShell.tsx:25` |
| `DashboardPreview` | 15 | 112 | `src/ui/chat/DashboardPreview.tsx:11` |
| `runClassify` | 35 | 111 | `functions/github-sync/src/ai/classify.ts:47` |
| `fakeDb` | 4 | 107 | `functions/github-sync/src/testing/fakeDb.ts:8` |
| `AiSection` | 25 | 106 | `src/ui/Admin.tsx:654` |
| `createFakeAuthClient` | 3 | 103 | `src/auth/fakeAuthClient.ts:30` |

## Hotspots

The highest complexity is in the backend request routing and sync code, plus two large UI components:

- `route` in `functions/github-sync/src/handler.ts` (CCN 54): the admin Lambda's request router.
- `reparseThreads` in `functions/github-sync/src/routes/reparse.ts` (CCN 45).
- `matchesFilters` in `packages/domain/src/query/filters.ts` (CCN 41): a long chain of independent filter checks in 28 lines.
- `AddReposWizard` in `src/ui/AddReposWizard.tsx` (CCN 41, 266 lines).
- `syncRepo` in `functions/github-sync/src/sync/repo.ts` (CCN 39, 128 lines).
- The chat Lambda handler in `functions/github-sync/src/chat/handler.ts` (CCN 36, 161 lines).
- `ChatPanel` in `src/ui/chat/ChatPanel.tsx` (CCN 35, 455 lines, the longest function in the repo).

## Does this need refactoring?

Not urgently, with some exceptions. The average CCN is 2.9 and the average function is under 7 lines of code, so most of the code is small. The 68 flagged functions are 3% of the 2,171 measured.

Many long functions are React components or factories that build one large object (`createAdminApi`, `createAuthApi`, `fakeBackendClient`, `Landing`). Their length overstates the risk. The high-CCN functions are different: `route`, `reparseThreads`, `syncRepo`, the chat handler and `runClassify` hold branching business and security logic (authorization, retries, sync state), and they are harder to test and review than their size suggests. If any refactoring is done, those are the candidates, along with `ChatPanel`, which mixes streaming, state and rendering in 455 lines.

No refactoring was done as part of this assessment. High complexity is a maintenance cost here, not a vulnerability found by any scanner.
