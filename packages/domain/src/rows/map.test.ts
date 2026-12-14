import { describe, expect, it } from 'vitest';
import { mapThread } from './map';

describe('mapThread resolvedByKind', () => {
  it('reads a legacy dev value as person', () => {
    expect(mapThread({ id: 'x', resolved_by_kind: 'dev' }).resolvedByKind).toBe('person');
    expect(mapThread({ id: 'x', resolved_by_kind: 'aikido' }).resolvedByKind).toBe('aikido');
    expect(mapThread({ id: 'x', resolved_by_kind: null }).resolvedByKind).toBeNull();
  });
});
