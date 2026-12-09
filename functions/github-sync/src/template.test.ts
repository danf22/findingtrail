import { readFileSync } from 'node:fs';
import { AI_MODELS } from '@findingtrail/domain';
import { describe, expect, it } from 'vitest';
const template = readFileSync(new URL('../../template.yaml', import.meta.url), 'utf8');
const count = (text: string, part: string) => text.split(part).length - 1;
describe('template.yaml AI settings', () => {
  it.each(AI_MODELS.map((m) => m.id))('allows invoking profile %s and its foundation model in both functions', (id) => {
    // Once in the sync function (InvokeModel) and once in the chat function (InvokeModelWithResponseStream).
    expect(count(template, `:inference-profile/${id}\n`)).toBe(2);
    expect(count(template, `:bedrock:*::foundation-model/${id.replace(/^us\./, '')}\n`)).toBe(2);
  });
  it('grants only bedrock:InvokeModel, never bedrock:* or a wildcard resource', () => {
    expect(template).not.toMatch(/bedrock:\*['"]?\s*$/m);
    expect(template).not.toMatch(/Action:\s*['"]?bedrock:\*/);
    expect(template).not.toMatch(/Resource:\s*['"]\*['"]/);
    expect(template).not.toMatch(/Resource:\s*\*\s*$/m);
    expect(template.match(/Action: bedrock:(\S+)/g)).toEqual([
      'Action: bedrock:InvokeModel',
      'Action: bedrock:InvokeModel',
      'Action: bedrock:InvokeModelWithResponseStream',
      'Action: bedrock:InvokeModelWithResponseStream',
    ]);
    expect(count(template, 'bedrock:InferenceProfileArn')).toBe(2);
  });
  it('schedules the analysis with the insights task', () => {
    expect(template).toContain('AnalysisScheduleExpression:');
    expect(template).toContain('Default: rate(7 days)');
    expect(template).toContain(`Input: '{"source":"aws.scheduler","task":"insights"}'`);
    expect(template).toContain('Input: \'{"source":"aws.scheduler"}\'');
  });
});
describe('template.yaml chat function', () => {
  const block = (name: string) => {
    const start = template.indexOf(`\n  ${name}:\n`);
    const end = template.indexOf('\nOutputs:');
    const next = template.indexOf('\n  GithubSyncFunction:', start + 1);
    return template.slice(start, next > start ? next : end);
  };
  const chat = block('ChatFunction');
  const sync = template.slice(template.indexOf('\n  GithubSyncFunction:'), template.indexOf('\n  # Streaming chat assistant'));
  it('streams the response on its own Function URL and nowhere else', () => {
    expect(count(template, 'InvokeMode: RESPONSE_STREAM')).toBe(1);
    expect(chat).toContain('InvokeMode: RESPONSE_STREAM');
    expect(sync).not.toContain('RESPONSE_STREAM');
    expect(chat).toContain('CodeUri: github-sync/dist-chat/');
    expect(template).toContain('ChatFunctionUrl:');
  });
  it('has no SSM access and only the backend variables', () => {
    expect(chat).not.toMatch(/ssm:/);
    expect(chat).not.toContain('SSM_PREFIX');
    expect(chat).not.toContain('GITHUB_APP_SLUG');
    expect(chat).toContain('AMPLIFY_BACKEND_URL');
    expect(chat).toContain('amplifygen3:Connect');
  });
  it('allows only streaming invocation of the allow-listed models', () => {
    expect(chat).not.toContain('Action: bedrock:InvokeModel\n');
    expect(count(chat, 'Action: bedrock:InvokeModelWithResponseStream')).toBe(2);
    for (const m of AI_MODELS) expect(chat).toContain(`:inference-profile/${m.id}\n`);
  });
  it('schedules the daily chat cleanup on the sync function', () => {
    expect(sync).toContain(`Input: '{"source":"aws.scheduler","task":"chat_cleanup"}'`);
  });
});
