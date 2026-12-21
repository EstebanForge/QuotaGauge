import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REFRESH_INTERVAL_MINUTES,
  parseRefreshIntervalMinutes,
  REFRESH_INTERVAL_OPTIONS_MINUTES,
} from './refreshInterval';

describe('refresh interval options', () => {
  it('accepts only offered values and rejects unchecked casts', () => {
    expect(REFRESH_INTERVAL_OPTIONS_MINUTES).toContain(DEFAULT_REFRESH_INTERVAL_MINUTES);
    for (const minutes of REFRESH_INTERVAL_OPTIONS_MINUTES) {
      expect(parseRefreshIntervalMinutes(String(minutes))).toBe(minutes);
    }
    for (const invalid of ['0', '15', '30.5', 'abc', '', 'Infinity']) {
      expect(parseRefreshIntervalMinutes(invalid)).toBeNull();
    }
  });
});
