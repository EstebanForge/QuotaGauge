import { createComponent } from 'solid-js';
import { render, screen } from '@solidjs/testing-library';
import { describe, expect, it } from 'vitest';
import ProviderNoticeRow from './ProviderNoticeRow';

describe('ProviderNoticeRow', () => {
  it('renders a compact warning status without hiding its retry context', () => {
    render(() =>
      createComponent(ProviderNoticeRow, {
        notice: {
          id: 'rateLimited',
          title: 'Live usage paused',
          message: 'Retrying in about 5 minutes',
          tone: 'warning',
        },
      }),
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'Live usage pausedRetrying in about 5 minutes',
    );
  });
});
