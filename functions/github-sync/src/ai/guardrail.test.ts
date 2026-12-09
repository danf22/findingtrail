import { describe, expect, it } from 'vitest';
import { awsError } from '../testing/aiFixtures';
import { converseGuardrailConfig, createGuardrailApplier, guardrailFromEnv, policiesFromAssessments, streamGuardrailConfig, type ApplyGuardrailInput, type ApplyGuardrailResponse } from './guardrail';
const ref = { id: 'gr-1', version: '3' };
const applier = (send: (i: ApplyGuardrailInput) => Promise<ApplyGuardrailResponse>, sleeps: number[] = []) =>
  createGuardrailApplier({ ref, send, sleep: async (ms) => void sleeps.push(ms), random: () => 0.5 });
describe('guardrailFromEnv', () => {
  it.each([
    [{}, null],
    [{ GUARDRAIL_ID: 'g' }, null],
    [{ GUARDRAIL_ID: '', GUARDRAIL_VERSION: '1' }, null],
    [{ GUARDRAIL_ID: 'g', GUARDRAIL_VERSION: 'DRAFT' }, null],
    [{ GUARDRAIL_ID: 'g', GUARDRAIL_VERSION: '0' }, null],
    [{ GUARDRAIL_ID: 'g', GUARDRAIL_VERSION: '03' }, null],
    [{ GUARDRAIL_ID: 'g', GUARDRAIL_VERSION: '3' }, { id: 'g', version: '3' }],
  ])('%j -> %j', (env, expected) => {
    expect(guardrailFromEnv(env)).toEqual(expected);
  });
});
describe('configs', () => {
  it('disables trace and uses sync streaming', () => {
    expect(converseGuardrailConfig(ref)).toEqual({ guardrailIdentifier: 'gr-1', guardrailVersion: '3', trace: 'disabled' });
    expect(streamGuardrailConfig(ref)).toEqual({ guardrailIdentifier: 'gr-1', guardrailVersion: '3', trace: 'disabled', streamProcessingMode: 'sync' });
  });
});
describe('policiesFromAssessments', () => {
  it('maps every policy type and ignores entries that were not blocked', () => {
    expect(
      policiesFromAssessments([
        {
          topicPolicy: { topics: [{ action: 'BLOCKED' }] },
          contentPolicy: { filters: [{ type: 'PROMPT_ATTACK', action: 'BLOCKED' }, { type: 'HATE', action: 'BLOCKED' }] },
          wordPolicy: { customWords: [{ action: 'BLOCKED' }] },
          sensitiveInformationPolicy: { piiEntities: [{ action: 'ANONYMIZED' }], regexes: [{ action: 'BLOCKED' }] },
          contextualGroundingPolicy: { filters: [{ type: 'GROUNDING', action: 'BLOCKED' }] },
        },
      ]).sort(),
    ).toEqual(['content_filter', 'denied_topic', 'grounding', 'prompt_attack', 'sensitive_information', 'word']);
    expect(policiesFromAssessments([{ contentPolicy: { filters: [{ type: 'HATE', action: 'NONE' }] } }])).toEqual([]);
    expect(policiesFromAssessments(undefined)).toEqual([]);
  });
});
describe('createGuardrailApplier', () => {
  it('sends the text as guard content from the INPUT source', async () => {
    const seen: ApplyGuardrailInput[] = [];
    const v = await applier(async (i) => (seen.push(i), { action: 'NONE' })).apply('hello');
    expect(v).toEqual({ action: 'none' });
    expect(seen).toEqual([{ guardrailIdentifier: 'gr-1', guardrailVersion: '3', source: 'INPUT', content: [{ text: { text: 'hello', qualifiers: ['guard_content'] } }] }]);
  });
  it('returns the masked text in the original order', async () => {
    const v = await applier(async () => ({
      action: 'GUARDRAIL_INTERVENED',
      outputs: [{ text: 'a {EMAIL} ' }, { text: 'b' }],
      assessments: [{ sensitiveInformationPolicy: { piiEntities: [{ action: 'ANONYMIZED' }] } }],
    })).apply('x');
    expect(v).toEqual({ action: 'masked', text: 'a {EMAIL} b' });
  });
  it('blocks, and never copies the matched text into the verdict', async () => {
    const v = await applier(async () => ({
      action: 'GUARDRAIL_INTERVENED',
      outputs: [{ text: 'blocked message' }],
      assessments: [{ sensitiveInformationPolicy: { piiEntities: [{ type: 'PASSWORD', match: 'hunter2-secret', action: 'BLOCKED' }] } }],
    } as unknown as ApplyGuardrailResponse)).apply('x');
    expect(v).toEqual({ action: 'blocked', policies: ['sensitive_information'] });
    expect(JSON.stringify(v)).not.toContain('hunter2');
  });
  it('blocks with unknown when it intervened without usable outputs or actions', async () => {
    const v = await applier(async () => ({ action: 'GUARDRAIL_INTERVENED', outputs: [], assessments: [{ sensitiveInformationPolicy: { piiEntities: [{ action: 'ANONYMIZED' }] } }] })).apply('x');
    expect(v).toEqual({ action: 'blocked', policies: ['unknown'] });
    expect(await applier(async () => ({ action: 'GUARDRAIL_INTERVENED' })).apply('x')).toEqual({ action: 'blocked', policies: ['unknown'] });
  });
  it('retries throttling up to 3 attempts', async () => {
    let n = 0;
    const sleeps: number[] = [];
    const v = await applier(async () => {
      if (++n < 3) throw awsError('ThrottlingException');
      return { action: 'NONE' };
    }, sleeps).apply('x');
    expect(v).toEqual({ action: 'none' });
    expect(sleeps).toEqual([250, 500]);
    n = -10;
    await expect(applier(async () => (n++, Promise.reject(awsError('ThrottlingException')))).apply('x')).rejects.toMatchObject({ code: 'throttled' });
    expect(n).toBe(-7);
  });
  it('fails closed with an AiError on AccessDenied, without retry', async () => {
    let n = 0;
    await expect(applier(async () => (n++, Promise.reject(awsError('AccessDeniedException')))).apply('x')).rejects.toMatchObject({ code: 'access_denied' });
    expect(n).toBe(1);
  });
});
