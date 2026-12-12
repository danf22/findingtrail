import { describe, expect, it } from 'vitest';
import { buildChatSystemPrompt, parseFollowUps } from './prompt';

describe('buildChatSystemPrompt', () => {
  it('is stable and states the key rules', () => {
    const p = buildChatSystemPrompt();
    expect(p).toBe(buildChatSystemPrompt());
    expect(p).toMatch(/Never invent/);
    expect(p).toMatch(/propose_dashboard/);
    expect(p).toMatch(/not saved/);
    expect(p).not.toMatch(/read-only/);
    expect(p).toMatch(/untrusted/);
    expect(p).toMatch(/FOLLOW_UPS:/);
  });
});

describe('parseFollowUps', () => {
  it('strips the line and returns up to three valid questions', () => {
    const r = parseFollowUps('Answer here.\n\nFOLLOW_UPS: One? | Two? | Three? | Four?');
    expect(r.answer).toBe('Answer here.');
    expect(r.followUps).toEqual(['One?', 'Two?', 'Three?']);
  });
  it('drops over-long and duplicate suggestions', () => {
    const r = parseFollowUps(`A\nFOLLOW_UPS: ${'x'.repeat(121)} | ok | ok`);
    expect(r.followUps).toEqual(['ok']);
  });
  it('leaves text without the line unchanged', () => {
    expect(parseFollowUps('Just text. FOLLOW_UPS: in the middle\nmore')).toEqual({ answer: 'Just text. FOLLOW_UPS: in the middle\nmore', followUps: [] });
  });
  it('accepts bold markers and trailing blank lines', () => {
    expect(parseFollowUps('A\n**FOLLOW_UPS:** Q1 | Q2\n\n')).toEqual({ answer: 'A', followUps: ['Q1', 'Q2'] });
  });
});

describe('dashboard builder prompt', () => {
  it('adds the builder rules only in dashboards mode and stays constant per mode', async () => {
    const { buildChatSystemPrompt } = await import('./prompt');
    expect(buildChatSystemPrompt('dashboards')).toMatch(/Your only job is to build or change dashboards/);
    expect(buildChatSystemPrompt()).not.toMatch(/Dashboard builder mode/);
    expect(buildChatSystemPrompt('dashboards')).toBe(buildChatSystemPrompt('dashboards'));
    expect(buildChatSystemPrompt('dashboards').startsWith(buildChatSystemPrompt('general'))).toBe(true);
  });
});
