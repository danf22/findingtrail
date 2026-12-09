import { readFileSync } from 'node:fs';
import { AI_MODELS } from '@findingtrail/domain';
import { describe, expect, it } from 'vitest';
const template = readFileSync(new URL('../../template.yaml', import.meta.url), 'utf8');
describe('template.yaml AI settings', () => {
  it.each(AI_MODELS.map((m) => m.id))('allows invoking profile %s and its foundation model', (id) => {
    expect(template).toContain(`:inference-profile/${id}\n`);
    expect(template).toContain(`:bedrock:*::foundation-model/${id.replace(/^us\./, '')}\n`);
  });
  it('grants only bedrock:InvokeModel, never bedrock:* or a wildcard resource', () => {
    expect(template).not.toMatch(/bedrock:\*['"]?\s*$/m);
    expect(template).not.toMatch(/Action:\s*['"]?bedrock:\*/);
    expect(template).not.toMatch(/Resource:\s*['"]\*['"]/);
    expect(template).not.toMatch(/Resource:\s*\*\s*$/m);
    expect(template.match(/Action: bedrock:(\S+)/g)).toEqual(['Action: bedrock:InvokeModel', 'Action: bedrock:InvokeModel']);
    expect(template).toContain('bedrock:InferenceProfileArn');
  });
  it('schedules the analysis with the insights task', () => {
    expect(template).toContain('AnalysisScheduleExpression:');
    expect(template).toContain('Default: rate(7 days)');
    expect(template).toContain(`Input: '{"source":"aws.scheduler","task":"insights"}'`);
    expect(template).toContain('Input: \'{"source":"aws.scheduler"}\'');
  });
});
