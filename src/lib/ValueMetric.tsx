import { Show, createSignal, flush, onCleanup } from 'solid-js';
import { formatMetricValue } from './metricFormat';
import { formatReset } from './pacing';
import Icon from './Icon';
import ResetCreditsDetail from './ResetCreditsDetail';
import type { ValueMetric as ValueMetricType } from './types';

interface Props {
  label: string;
  metric: ValueMetricType | null;
  now: number;
  resetDisplay: 'countdown' | 'exact';
  timeFormat: 'system' | 'twelveHour' | 'twentyFourHour';
}

export default function ValueMetric(props: Props) {
  const [detailOpen, setDetailOpen] = createSignal(false);
  const [detailTop, setDetailTop] = createSignal(8);
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let detailTrigger: HTMLButtonElement | undefined = undefined;
  let restoringTriggerFocus = false;

  const showsResetDetail = () => props.metric?.id === 'rateLimitResets';
  const hasEstimatedValue = () => props.metric?.values.some((value) => value.estimated) ?? false;

  const reading = () =>
    props.metric?.values
      .map((value) => formatMetricValue(value.number, value.kind, 'row', value.label ?? undefined))
      .join(' · ') ?? 'No data';

  const tooltip = () => {
    const metric = props.metric;
    if (!metric) return undefined;
    if (metric.expiriesAt.length && !showsResetDetail()) {
      const sorted = [...metric.expiriesAt].sort();
      const lines = sorted.map((expiry, index) => {
        const formatted = formatReset(
          expiry,
          props.now,
          props.resetDisplay,
          props.timeFormat,
        ).replace(/^Resets(?: in)?\s*/, '');
        return `${index + 1}. ${formatted}`;
      });
      return [
        props.resetDisplay === 'countdown' ? 'Resets expire in:' : 'Resets expire:',
        ...lines,
      ].join('\n');
    }
    const count = metric.values[0]?.number ?? 0;
    if (metric.id === 'rateLimitResets' && count > 0) return 'Expiry times unavailable';
    if (metric.values.some((value) => Math.abs(value.number) >= 1000)) {
      return metric.values
        .map((value) =>
          formatMetricValue(value.number, value.kind, 'full', value.label ?? undefined),
        )
        .join(' · ');
    }
    return undefined;
  };

  const expirySeverity = () => {
    if (!props.metric?.expiriesAt.length) return null;
    const remaining =
      Math.min(...props.metric.expiriesAt.map((value) => new Date(value).getTime())) - props.now;
    if (remaining <= 48 * 60 * 60 * 1000) return 'critical';
    if (remaining <= 7 * 24 * 60 * 60 * 1000) return 'warning';
    return 'normal';
  };

  function scheduleShow(event: Event) {
    if (restoringTriggerFocus) {
      restoringTriggerFocus = false;
      return;
    }
    if (!showsResetDetail() || detailOpen() || showTimer) return;
    if (hideTimer) clearTimeout(hideTimer);
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    const estimatedHeight = Math.min(72 + (props.metric?.expiriesAt.length ?? 0) * 34, 340);
    setDetailTop(Math.max(8, Math.min(rect.bottom + 7, window.innerHeight - estimatedHeight - 8)));
    showTimer = setTimeout(() => {
      setDetailOpen(true);
      showTimer = undefined;
    }, 350);
  }

  function scheduleHide() {
    if (showTimer) clearTimeout(showTimer);
    showTimer = undefined;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      setDetailOpen(false);
      hideTimer = undefined;
    }, 180);
  }

  function keepOpen() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = undefined;
  }

  function toggleDetail(event: Event) {
    if (!showsResetDetail()) return;
    if (detailOpen()) {
      setDetailOpen(false);
      return;
    }
    scheduleShow(event);
    if (showTimer) clearTimeout(showTimer);
    showTimer = undefined;
    setDetailOpen(true);
  }

  function dismissDetail() {
    setDetailOpen(false);
    flush();
    restoringTriggerFocus = true;
    detailTrigger?.focus();
    restoringTriggerFocus = false;
  }

  onCleanup(() => {
    if (showTimer) clearTimeout(showTimer);
    if (hideTimer) clearTimeout(hideTimer);
  });

  return (
    <>
      <div class="value-row">
        <span>{props.label}</span>
        <Show
          when={showsResetDetail()}
          fallback={
            <span class="value-reading" data-tooltip={tooltip()}>
              {reading()}
              <Show when={hasEstimatedValue()}>
                <span
                  class="value-estimate"
                  data-tooltip="Estimated locally, so it may differ from billed usage."
                  aria-label="Estimated value"
                  role="img"
                >
                  <Icon name="about" size={11} strokeWidth={1.9} />
                </span>
              </Show>
            </span>
          }
        >
          <button
            ref={(el) => (detailTrigger = el)}
            type="button"
            class="value-reading value-reading--interactive"
            aria-expanded={detailOpen() ? 'true' : 'false'}
            aria-label={`${props.label}: ${reading()}`}
            onMouseEnter={scheduleShow}
            onMouseLeave={scheduleHide}
            onFocus={scheduleShow}
            onBlur={scheduleHide}
            onClick={toggleDetail}
          >
            <Show when={expirySeverity()}>
              {(sev) => <i class={`expiry-dot expiry-dot--${sev()}`} aria-hidden="true"></i>}
            </Show>
            {reading()}
            <Show when={hasEstimatedValue()}>
              <span
                class="value-estimate"
                data-tooltip="Estimated locally, so it may differ from billed usage."
                aria-label="Estimated value"
                role="img"
              >
                <Icon name="about" size={11} strokeWidth={1.9} />
              </span>
            </Show>
          </button>
        </Show>
      </div>

      <Show when={detailOpen() && props.metric}>
        {(metric) => (
          <ResetCreditsDetail
            title={props.label}
            count={Math.max(0, Math.floor(metric().values[0]?.number ?? 0))}
            expiries={metric().expiriesAt}
            now={props.now}
            timeFormat={props.timeFormat}
            top={detailTop()}
            onEnter={keepOpen}
            onLeave={scheduleHide}
            onDismiss={dismissDetail}
          />
        )}
      </Show>
    </>
  );
}
