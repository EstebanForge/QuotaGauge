import { describe, expect, it } from 'vitest';
import { nextUpdateLabel, updateFailure } from './updateController';

describe('update controller helpers', () => {
  it('normalizes structured and unknown update failures', () => {
    expect(
      updateFailure(
        { code: 'download_forbidden', message: 'Download refused.', retryable: false },
        'fallback',
      ),
    ).toEqual({
      code: 'download_forbidden',
      message: 'Download refused.',
      action: 'Try again later.',
      retryable: false,
    });
    expect(updateFailure(new Error('Update service unavailable.'), 'Safe fallback').message).toBe(
      'Update service unavailable.',
    );
  });

  it('formats refresh timing without constructing mutable date state', () => {
    const now = Date.parse('2026-07-13T12:00:00Z');
    expect(nextUpdateLabel('2026-07-13T11:56:00Z', now)).toBe('Next update in 6m');
    expect(nextUpdateLabel('2026-07-13T11:56:00Z', now, 5)).toBe('Next update in 1m');
    expect(nextUpdateLabel('2026-07-13T11:40:00Z', now, 10)).toBe('Next update soon');
    expect(nextUpdateLabel('invalid', now)).toBe('Next update unavailable');
  });

  it('never shows more than the configured refresh interval when the UI clock lags', () => {
    const staleUiClock = Date.parse('2026-07-13T12:00:00Z');
    expect(nextUpdateLabel('2026-07-13T12:00:20Z', staleUiClock, 5)).toBe('Next update in 5m');
    expect(nextUpdateLabel('2026-07-13T12:00:20Z', staleUiClock, 10)).toBe('Next update in 10m');
    expect(nextUpdateLabel('2026-07-13T12:00:20Z', staleUiClock, 30)).toBe('Next update in 30m');
  });
});
