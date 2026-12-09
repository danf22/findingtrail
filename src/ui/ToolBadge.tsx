import { toolLabel } from './labels';

/** Tool name with a colored dot. The text is always shown, so color is not the only cue. */
export function ToolBadge({ tool }: { tool: string }) {
  return <span className={`tool-badge tool-${tool in TOOL_COLORS ? tool : 'other'}`}>{toolLabel(tool)}</span>;
}

const TOOL_COLORS: Record<string, true> = { aikido: true, snyk: true, wiz: true, sonarqube: true, dependabot: true };
