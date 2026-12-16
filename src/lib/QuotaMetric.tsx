import { Show, createMemo } from 'solid-js';
import Icon from './Icon';
import { formatLimit, formatReset, isFreshSessionWindow, paceTooltip, projectPace } from './pacing';
import type { QuotaWindow } from './types';

interface Props {
  quota: QuotaWindow;
  now: number;
  usageDisplay: 'used' | 'left';
  resetDisplay: 'countdown' | 'exact';
  timeFormat: 'system' | 'twelveHour' | 'twentyFourHour';
  alwaysShowPacing: boolean;
  isSessionWindow?: boolean;
  onToggleUsage: () => void;
  onToggleReset: () => void;
}

export default function QuotaMetric(props: Props) {
  const used = () => Math.min(100, Math.max(0, props.quota.usedPercent));
  const remaining = () => Math.max(0, 100 - used());
  const countUnit = () => props.quota.unit?.trim() || 'requests';
  const estimateNote = () =>
    props.quota.sourceNote?.trim() || 'Estimated; it may differ from billed usage.';

  const reading = () => {
    const q = props.quota;
    if (q.format === 'count' && q.usedValue !== null && q.limitValue !== null) {
      const value =
        props.usageDisplay === 'left' ? Math.max(0, q.limitValue - q.usedValue) : q.usedValue;
      return `${value.toFixed(0)} ${countUnit()} ${props.usageDisplay}`;
    }
    if (q.format === 'dollars' && q.usedValue !== null) {
      if (props.usageDisplay === 'left' && q.limitValue !== null) {
        return `$${Math.max(0, q.limitValue - q.usedValue).toFixed(2)} left`;
      }
      return `$${q.usedValue.toFixed(2)} spent`;
    }
    return `${(props.usageDisplay === 'used' ? used() : remaining()).toFixed(0)}% ${props.usageDisplay}`;
  };

  const readingTooltip = () => {
    const q = props.quota;
    if (q.format === 'count' && q.usedValue !== null && q.limitValue !== null) {
      const opposite =
        props.usageDisplay === 'left' ? q.usedValue : Math.max(0, q.limitValue - q.usedValue);
      return `${opposite.toFixed(0)} ${countUnit()} ${props.usageDisplay === 'left' ? 'used' : 'left'}`;
    }
    if (q.format === 'dollars' && q.usedValue !== null) {
      if (props.usageDisplay === 'left') return `$${q.usedValue.toFixed(2)} spent`;
      if (q.limitValue !== null)
        return `$${Math.max(0, q.limitValue - q.usedValue).toFixed(2)} left`;
      return null;
    }
    return props.usageDisplay === 'left'
      ? `${used().toFixed(0)}% used`
      : `${remaining().toFixed(0)}% left`;
  };

  const fillPercent = () => {
    const q = props.quota;
    if (
      q.format === 'dollars' &&
      q.usedValue !== null &&
      q.limitValue !== null &&
      q.limitValue > 0
    ) {
      const displayed =
        props.usageDisplay === 'left' ? Math.max(0, q.limitValue - q.usedValue) : q.usedValue;
      return Math.min(100, Math.max(0, ((Math.round(displayed * 100) / 100) * 100) / q.limitValue));
    }
    return Math.min(
      100,
      Math.max(0, Math.round(props.usageDisplay === 'used' ? used() : remaining())),
    );
  };

  const freshSession = () =>
    isFreshSessionWindow(props.quota, props.now, props.isSessionWindow ?? false);
  const pace = createMemo(() => projectPace(props.quota, props.now));
  const paceDetail = () => paceTooltip(pace());
  const roundedUsed = () => Math.round(used());
  const severity = () => {
    const p = pace();
    return p.severity === 'level'
      ? roundedUsed() >= 90
        ? 'critical'
        : roundedUsed() >= 80
          ? 'warning'
          : 'normal'
      : p.severity === 'healthy'
        ? 'normal'
        : p.severity === 'close'
          ? 'warning'
          : 'critical';
  };

  const showPace = () => {
    const p = pace();
    return (
      p.severity === 'close' ||
      p.severity === 'runningOut' ||
      p.severity === 'spent' ||
      (props.alwaysShowPacing && p.severity === 'healthy')
    );
  };

  const paceLabel = () => {
    const p = pace();
    if (p.severity === 'spent') return 'Limit reached';
    if (p.severity === 'runningOut')
      return p.runOutAt === null
        ? null
        : formatLimit(p.runOutAt, props.now, props.resetDisplay, props.timeFormat);
    if (p.projectedUsedPercent === null) return null;
    const left = Math.max(0, 100 - p.projectedUsedPercent);
    return p.severity === 'close' ? `~${Math.max(1, Math.round(left))}% spare` : paceDetail();
  };

  const paceTickPercent = () => {
    const p = pace();
    return p.evenPacePercent === null
      ? null
      : props.usageDisplay === 'left'
        ? 100 - p.evenPacePercent
        : p.evenPacePercent;
  };

  const resetTooltip = () =>
    props.quota.resetsAt
      ? formatReset(
          props.quota.resetsAt,
          props.now,
          props.resetDisplay === 'countdown' ? 'exact' : 'countdown',
          props.timeFormat,
        )
      : null;

  return (
    <section class="metric" aria-label={`${props.quota.label} quota`}>
      <div class="metric__heading">
        <h2>
          {props.quota.label}
          <Show when={props.quota.estimated}>
            <span
              class="metric-estimate"
              data-tooltip={estimateNote()}
              aria-label="Estimated quota"
              role="img"
            >
              <Icon name="about" size={11} strokeWidth={1.9} />
            </span>
          </Show>
        </h2>
        <Show when={showPace()}>
          <Show
            when={pace().severity === 'spent' || pace().severity === 'runningOut'}
            fallback={
              <Show when={paceLabel()}>
                {(label) => (
                  <span
                    data-tooltip={
                      pace().severity === 'close' ? (paceDetail() ?? undefined) : undefined
                    }
                  >
                    {label()}
                  </span>
                )}
              </Show>
            }
          >
            <Show
              when={pace().severity === 'runningOut' && paceLabel()}
              fallback={
                <span
                  class="pace-warning"
                  data-tooltip={paceDetail() ?? undefined}
                  aria-label={pace().severity === 'spent' ? 'Limit reached' : 'Will reach limit'}
                >
                  <span class="pace-warning__icon">
                    <Icon name="flame-filled" size={11} strokeWidth={1.8} />
                  </span>
                  {paceLabel() ?? ''}
                </span>
              }
            >
              {(label) => (
                <button
                  type="button"
                  class="pace-warning"
                  data-tooltip={paceDetail() ?? undefined}
                  aria-label={label()}
                  onClick={() => props.onToggleReset()}
                >
                  <span class="pace-warning__icon">
                    <Icon name="flame-filled" size={11} strokeWidth={1.8} />
                  </span>
                  {label()}
                </button>
              )}
            </Show>
          </Show>
        </Show>
      </div>

      <div class="meter-shell" data-tooltip={paceDetail() ?? undefined}>
        <div
          class={`meter meter--${severity()}`}
          role="progressbar"
          aria-label={`${props.quota.label} used`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={used()}
        >
          <span
            class={['meter__fill', { 'meter__fill--visible': fillPercent() > 0 }]}
            style={{ '--fill-percent': `${fillPercent()}%` }}
          ></span>
        </div>
        <Show when={showPace() && paceTickPercent() !== null}>
          <span
            class="meter__pace"
            style={{ '--pace-percent': `${Math.min(100, Math.max(0, paceTickPercent()!))}%` }}
            aria-hidden="true"
          ></span>
        </Show>
      </div>

      <div class="metric__reading">
        <button
          type="button"
          data-tooltip={readingTooltip() ?? undefined}
          onClick={() => props.onToggleUsage()}
        >
          {reading()}
        </button>
        <Show
          when={freshSession()}
          fallback={
            <button
              type="button"
              data-tooltip={resetTooltip() ?? undefined}
              onClick={() => props.onToggleReset()}
            >
              {formatReset(props.quota.resetsAt, props.now, props.resetDisplay, props.timeFormat)}
            </button>
          }
        >
          <span data-tooltip="Sessions start after you send your first message.">Not started</span>
        </Show>
      </div>
    </section>
  );
}
