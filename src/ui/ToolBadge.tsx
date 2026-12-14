import { toolLabel } from './labels';
import { ShieldIcon } from './icons';
const KNOWN: Record<string, true> = { aikido: true, snyk: true, wiz: true, sonarqube: true, dependabot: true, continuum: true };
/** Tool name with a brand-colored icon. The text is always shown, so color is not the only cue. */
export function ToolBadge({ tool }: { tool: string }) {
  return (
    <span className={`tool-badge tool-${tool in KNOWN ? tool : 'other'}`}>
      <ShieldIcon size={13} />
      {toolLabel(tool)}
    </span>
  );
}
