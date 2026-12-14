# Dashboards

Custom dashboards, the Dashboard builder and the widget catalog.

Ask the assistant for a dashboard ("Build a dashboard of open critical findings by repo with a weekly trend"). The `propose_dashboard` tool returns a declarative spec; the chat shows a live preview computed from the rows you can read, with **Save to Metrics** and **Refine**. The tool has no side effects: nothing is stored until you click Save, and the model never writes queries. **Refine** focuses the composer; your next message is sent together with the latest draft (`draft` request field) so the assistant returns the full updated widget list. Drafts are not stored: a preview does not survive a reload unless saved.

**Dashboard builder.** On the Metrics page the assistant becomes the dashboard builder: it opens by itself on wide screens (until you close it, for the browser session), shows dashboard ideas instead of general questions, and only builds or changes dashboards. The chat function sends it a separate system prompt and only the tools it needs (`get_metrics_summary`, `get_tool_aggregates`, `get_developer_tracking`, `get_app_help`, `propose_dashboard`); a call to any other tool is refused. Other questions get a one-line pointer to the Assistant on the other pages. The request carries `"mode": "dashboards"`. In the public demo the assistant stays locked and does not open by itself.

Saved dashboards appear in Metrics under **My dashboards**. **Shared** lists dashboards that an admin published. You can rename, duplicate and delete your own.

Dashboards can also be built without the assistant:

- **New dashboard** starts from a copy of the Overview, a blank board, or a template (Critical risk, Team response, Scanner comparison). **Customize** on the Overview tab makes a copy of the Overview; the Overview itself stays the same for everyone.
- **Edit dashboard** opens edit mode on a draft: drag widgets (or use the arrows) to reorder them, pick a size (small, medium, large, full width), **+ Add widget** from a gallery with live previews, and **Edit** a widget's title, options and filters (repository, tool, severity, dates) with a live preview. Nothing is stored until **Save**; **Cancel** drops the changes.
- Each widget can take a **color** (brand, blue, violet, cyan, green, orange, red, neutral), a **style** (numbers with or without a trend line; breakdowns as bars, donut or pie; trends as area, line or columns) and a **height** (normal or tall). A **Theme** colors every widget that sets no color of its own. Severity colors stay fixed. In edit mode the controls appear on hover, a click on a widget opens its editor, and dragging its corner resizes it (width snaps to the nearest size; dragging down makes it tall).
- **Dashboard filters** (repository and dates) above every dashboard apply to all its widgets and are not saved; a filter a widget sets itself wins.
- **Use as my start page** makes the Metrics link open that dashboard (kept per browser); the Overview tab still shows the Overview.

## Widget catalog (spec version 1)

| Type | Shows | Options |
| --- | --- | --- |
| `kpi` | One headline number | `metric`: threads, open, with_reply_pct, resolved_pct, median_first_reply, median_resolution, merged_with_open |
| `breakdown` | Counts as a bar list | `by`: severity, tool, type, repo, developer; `limit` 1-15 (default 8) |
| `trend` | Findings per week | `weeks` 4-52 (default 12) |
| `top_table` | Top repos or developers | `by`: repo, developer; `limit` 1-20 (default 5) |
| `backlog_age` | Open threads by age bucket and severity | none |
| `false_positive_rate` | False-positive share of classified replies, per scanner | none |
| `response_time` | Median hours per group | `metric`: first_reply, resolution; `group_by`: tool, repo, severity |
| `merged_open` | Merged PRs that still have open findings | `limit` 1-10 (default 5) |
| `false_positive_cost` | Estimated hours and cost of false positives, per scanner | none (uses the cost assumptions in Admin) |

Every widget also takes `id` (`^[a-z0-9-]{1,24}$`, unique), optional `title`, optional `size` (small, medium, large, wide; the default depends on the type), `color`, `height` (normal, tall), `chart` (kpi: number, sparkline; breakdown: bars, donut, pie; trend: area, line, columns) and optional `filters`. The spec takes an optional `theme` color (the same filters as the assistant tools; `findingsOnly` is always added by the app). Each number drills down into the Threads explorer.

```json
{ "title": "Critical risk", "spec": { "version": 1, "widgets": [
  { "id": "open-crit", "type": "kpi", "metric": "open", "filters": { "severity": "critical" } },
  { "id": "trend", "type": "trend", "weeks": 12 }
] } }
```

## Validation and limits
One strict parser (`parseDashboardDraft` in `packages/domain`) is used by the Lambda tool, the client before saving and when reading rows, and the tests. It rejects unknown keys and widget types, options that do not belong to the type, bad enums, out-of-range numbers (never clamped), more than 12 widgets, duplicate ids, titles over 80 characters or with control characters, and specs over 16,384 characters. Limits: 20 dashboards per user, 12 widgets per dashboard, 80-character titles.

## Who can do what
Policies and triggers in `migrations/20260111000000_dashboards.sql`:

| Rule | Enforced by |
| --- | --- |
| Read your own dashboards and published ones | RLS select policy |
| Create, update and delete only your own (auditors included) | RLS insert, update and delete policies |
| At most 20 dashboards per owner | BEFORE INSERT trigger (errcode 54000) |
| 1 to 12 widgets, stored spec at most 32,768 characters | check constraint |
| Only admins publish, only their own; admins can unpublish anyone's | BEFORE UPDATE trigger and `unpublish_dashboard()` (errcode 42501) |

The client talks to `public.dashboards` through the data API; there is no Lambda route and no SAM change for saving.

## Demo mode
The assistant answers a dashboard request with a deterministic sample proposal (open critical KPI, weekly trend, noisiest scanner, backlog by age) and supports a few refinements ("add a weekly trend", "remove the table"). Saving writes to an in-memory store labelled "Sample"; nothing leaves the browser and no model is called.

## Not verified
Live Bedrock behavior of `propose_dashboard` with the chosen model (tool use, retries after a rejected spec), the preview in a real browser and with a screen reader, and the migration's policies on a deployed backend.
