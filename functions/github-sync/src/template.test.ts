import { readFileSync } from 'node:fs';
import { AI_MODELS, GUARDRAIL_BLOCKED_INPUT_MESSAGE, GUARDRAIL_BLOCKED_OUTPUT_MESSAGE } from '@findingtrail/domain';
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
      'Action: bedrock:ApplyGuardrail',
      'Action: bedrock:InvokeModelWithResponseStream',
      'Action: bedrock:InvokeModelWithResponseStream',
      'Action: bedrock:ApplyGuardrail',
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

describe('template.yaml guardrail', () => {
  const sync = template.slice(template.indexOf('\n  GithubSyncFunction:'), template.indexOf('\n  # Streaming chat assistant'));
  const chat = template.slice(template.indexOf('\n  ChatFunction:'), template.indexOf('\nOutputs:'));
  const guardrail = template.slice(template.indexOf('\n  FindingTrailGuardrail:'), template.indexOf('\n  GithubSyncFunction:'));
  const version = template.slice(template.indexOf('\n  FindingTrailGuardrailVersion:'), template.indexOf('\n  GithubSyncFunction:'));
  const arn = '${FindingTrailGuardrail.GuardrailArn}:${FindingTrailGuardrailVersion.Version}';
  it('defines one guardrail and one numbered version, never DRAFT', () => {
    expect(count(template, 'Type: AWS::Bedrock::Guardrail\n')).toBe(1);
    expect(count(template, 'Type: AWS::Bedrock::GuardrailVersion\n')).toBe(1);
    expect(version).toContain('GuardrailIdentifier: !GetAtt FindingTrailGuardrail.GuardrailId');
    expect(template).not.toContain('DRAFT');
    expect(template).not.toMatch(/FindingTrailGuardrail\.Version/);
    expect(template).toContain('GuardrailPolicyRevision:');
  });
  it('uses the classic tier and the expected content filters', () => {
    expect(guardrail).toMatch(/ContentFiltersTierConfig:\n\s+TierName: CLASSIC/);
    expect(guardrail).toMatch(/TopicsTierConfig:\n\s+TierName: CLASSIC/);
    expect(guardrail).toMatch(/Type: PROMPT_ATTACK\n\s+InputStrength: HIGH\n\s+OutputStrength: NONE/);
    for (const t of ['HATE', 'INSULTS', 'SEXUAL', 'VIOLENCE', 'MISCONDUCT']) expect(guardrail).toContain(`Type: ${t}\n`);
  });
  it('uses the shared blocked messages byte for byte', () => {
    expect(guardrail).toContain(`BlockedInputMessaging: ${GUARDRAIL_BLOCKED_INPUT_MESSAGE}\n`);
    expect(guardrail).toContain(`BlockedOutputsMessaging: ${GUARDRAIL_BLOCKED_OUTPUT_MESSAGE}\n`);
  });
  it('blocks credentials and anonymizes email', () => {
    for (const t of ['AWS_ACCESS_KEY', 'AWS_SECRET_KEY', 'PASSWORD']) expect(guardrail).toMatch(new RegExp(`Type: ${t}\\n\\s+Action: BLOCK`));
    expect(guardrail).toMatch(/Type: EMAIL\n\s+Action: ANONYMIZE/);
  });
  it('has no KMS key, word policy, grounding policy, cross-Region config or stream mode', () => {
    for (const k of ['KmsKeyArn', 'CrossRegionConfig', 'WordPolicyConfig', 'ContextualGroundingPolicyConfig', 'streamProcessingMode']) {
      expect(template).not.toContain(k);
    }
  });
  it.each([
    ['sync', () => sync],
    ['chat', () => chat],
  ])('wires the guardrail into the %s function', (_n, get) => {
    const b = get();
    expect(b).toContain('GUARDRAIL_ID: !GetAtt FindingTrailGuardrail.GuardrailId');
    expect(b).toContain('GUARDRAIL_VERSION: !GetAtt FindingTrailGuardrailVersion.Version');
    expect(b).toMatch(/Action: bedrock:ApplyGuardrail\n\s+Resource: !GetAtt FindingTrailGuardrail\.GuardrailArn/);
    expect(b).toMatch(/Effect: Deny\n\s+Action:\n\s+- bedrock:InvokeModel\n\s+- bedrock:InvokeModelWithResponseStream\n/);
    expect(b).toContain('inference-profile/*\n');
    expect(b).toContain('bedrock:*::foundation-model/*\n');
    expect(b).toMatch(/StringNotEquals:\n\s+bedrock:GuardrailIdentifier: !Sub /);
    expect(b).toContain(`bedrock:GuardrailIdentifier: !Sub ${arn}\n`);
  });
  it('exports the guardrail id and version', () => {
    expect(template).toContain('  GuardrailId:\n');
    expect(template).toContain('  GuardrailVersion:\n');
  });
});
describe('template.yaml abuse limits and origins', () => {
  const fn = (name: string, next: string) => template.slice(template.indexOf(`\n  ${name}:`), template.indexOf(next));
  const sync = fn('GithubSyncFunction', '\n  # Streaming chat assistant');
  const chat = fn('ChatFunction', '\n  # Alarms');
  it('never allows localhost in the default configuration', () => {
    expect(template).not.toContain('localhost');
    expect(template).toMatch(/LocalOrigin:\n {4}Type: String\n {4}Default: ''/);
    expect(count(template, '- !If [HasLocalOrigin, !Ref LocalOrigin, !Ref AWS::NoValue]')).toBe(2);
  });
  it('keeps localhost out of the production trusted origins in amplify.jsonc', () => {
    const cfg = readFileSync(new URL('../../../amplify.jsonc', import.meta.url), 'utf8');
    expect(cfg).not.toMatch(/localhost|127\.0\.0\.1/);
    expect(cfg).toContain('"https://findingtrail.app"');
  });
  it('reserves concurrency on both functions through optional parameters', () => {
    expect(sync).toContain('ReservedConcurrentExecutions: !If [HasSyncReservedConcurrency, !Ref SyncReservedConcurrency, !Ref AWS::NoValue]');
    expect(chat).toContain('ReservedConcurrentExecutions: !If [HasChatReservedConcurrency, !Ref ChatReservedConcurrency, !Ref AWS::NoValue]');
    expect(template).toMatch(/SyncReservedConcurrency:\n {4}Type: String\n {4}Default: ''/);
    expect(template).toMatch(/ChatReservedConcurrency:\n {4}Type: String\n {4}Default: ''/);
  });
  it.each(['GithubSyncFunction', 'ChatFunction'])('alarms on invocations, throttles and errors of %s', (name) => {
    const res = name === 'ChatFunction' ? 'Chat' : 'Sync';
    for (const [alarm, metric] of [['InvocationSpikeAlarm', 'Invocations'], ['ThrottleAlarm', 'Throttles'], ['ErrorAlarm', 'Errors']]) {
      const start = template.indexOf(`\n  ${res}${alarm}:`);
      expect(start).toBeGreaterThan(-1);
      const block = template.slice(start + 1).split(/\n {2}(?:[A-Za-z]+:|#|Outputs:)/)[0] ?? '';
      expect(block).toContain(`MetricName: ${metric}`);
      expect(block).toContain(`Value: !Ref ${name}`);
    }
  });
  it('does not store a database row for a rejected webhook', () => {
    expect(readFileSync(new URL('./handler.ts', import.meta.url), 'utf8')).not.toContain("'webhook_rejected', repo");
  });
});

describe('template.yaml Slack webhook', () => {
  const sync = template.slice(template.indexOf('\n  GithubSyncFunction:'), template.indexOf('\n  # Streaming chat assistant'));
  const arn = (name: string) => `parameter\${SsmPrefix}/${name}\n`;
  it('lets the sync function read, write and delete only the slack-webhook parameter beyond the existing ones', () => {
    expect(count(sync, arn('slack-webhook'))).toBe(3);
    expect(sync.match(/Action: ssm:(\S+)/g)).toEqual(['Action: ssm:GetParameter', 'Action: ssm:PutParameter', 'Action: ssm:DeleteParameter']);
    const del = sync.slice(sync.indexOf('Action: ssm:DeleteParameter'));
    expect(del.slice(0, del.indexOf('\n            - Effect')) ).toContain(`/slack-webhook`);
    expect(del.slice(0, 400)).not.toContain('gitlab-token');
    expect(sync).not.toMatch(/ssm:\*/);
    expect(template).not.toMatch(/ssm:DeleteParameter[\s\S]{0,120}Resource:\s*['"]?\*/);
  });
  it('passes APP_URL from the custom origin, falling back to the Amplify origin', () => {
    expect(sync).toContain('APP_URL: !If [HasCustomOrigin, !Ref CustomOrigin, !Ref AppOrigin]');
    expect(template).toContain("HasCustomOrigin: !Not [!Equals [!Ref CustomOrigin, '']]");
  });
  it('keeps SSM and APP_URL out of the chat function', () => {
    const chat = template.slice(template.indexOf('\n  ChatFunction:'));
    expect(count(chat, 'ssm:')).toBe(0);
    expect(chat).not.toContain('APP_URL');
  });
});
