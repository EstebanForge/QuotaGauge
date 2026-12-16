import { Show } from 'solid-js';
import type { StatusMetric as StatusMetricValue } from './types';

interface Props {
  label: string;
  metric: StatusMetricValue | null;
}

export default function StatusMetric(props: Props) {
  return (
    <div class="status-row">
      <span>{props.label}</span>
      <Show when={props.metric} fallback={<span class="status-reading">No data</span>}>
        {(metric) => (
          <span
            class={`status-badge status-badge--${metric().tone}`}
            data-tooltip={metric().subtitle ?? undefined}
          >
            {metric().text}
          </span>
        )}
      </Show>
    </div>
  );
}
