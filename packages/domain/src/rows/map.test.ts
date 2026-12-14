import { describe, expect, it } from 'vitest';
import { mapThread } from './map';

describe('mapThread resolvedByKind', () => {
  it('reads a legacy dev value as person', () => {
    expect(mapThread({ id: 'x', resolved_by_kind: 'dev' }).resolvedByKind).toBe('person');
    expect(mapThread({ id: 'x', resolved_by_kind: 'aikido' }).resolvedByKind).toBe('aikido');
    expect(mapThread({ id: 'x', resolved_by_kind: null }).resolvedByKind).toBeNull();
  });
});
describe('mapThread kind', () => {
  it('keeps the three kinds and maps anything else to inline', () => {
    expect(mapThread({ id: 'x', kind: 'pull_request' }).kind).toBe('pull_request');
    expect(mapThread({ id: 'x', kind: 'conversation' }).kind).toBe('conversation');
    expect(mapThread({ id: 'x', kind: 'inline' }).kind).toBe('inline');
    expect(mapThread({ id: 'x', kind: 'other' }).kind).toBe('inline');
  });
});
