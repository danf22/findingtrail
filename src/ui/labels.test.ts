import { describe, expect, it } from 'vitest';
import { SEVERITIES, SEVERITY_LABEL, toolLabel, typeLabel } from './labels';

describe('labels', () => {
  it('labels the Zen update type and the informational severity', () => {
    expect(typeLabel('zen_update')).toBe('Zen update');
    expect(SEVERITY_LABEL.info).toBe('Informational');
    expect(SEVERITIES).toContain('info');
  });
  it('labels AWS Continuum', () => {
    expect(toolLabel('continuum')).toBe('AWS Continuum');
  });
});
