import { For, Show, createMemo, createSignal, flush, onSettled } from 'solid-js';
import { claimCodexResetCredit } from './backend';
import { formatReset } from './pacing';
import type { ResetClaimOutcome } from './types';

interface Props {
  title: string;
  count: number;
  expiries: string[];
  now: number;
  timeFormat: 'system' | 'twelveHour' | 'twentyFourHour';
  top: number;
  onEnter: () => void;
  onLeave: () => void;
  onDismiss: () => void;
}

export default function ResetCreditsDetail(props: Props) {
  const [confirmingExpiry, setConfirmingExpiry] = createSignal<string | null>(null);
  const [pendingExpiry, setPendingExpiry] = createSignal<string | null>(null);
  const [result, setResult] = createSignal<{ expiry: string; outcome: ResetClaimOutcome } | null>(
    null,
  );
  let dialogElement: HTMLDivElement | undefined = undefined;
  let cancelButton: HTMLButtonElement | undefined = undefined;
  let claimTriggerIndex: number | null = null;
  const requestIds = new Map<string, string>();

  const entries = createMemo(() =>
    [...props.expiries].sort().map((expiry, index) => {
      const timestamp = new Date(expiry).getTime();
      const remaining = timestamp - props.now;
      const severity =
        remaining <= 48 * 60 * 60 * 1000
          ? 'critical'
          : remaining <= 7 * 24 * 60 * 60 * 1000
            ? 'warning'
            : 'normal';
      const relative = formatReset(expiry, props.now, 'countdown', props.timeFormat).replace(
        /^Resets(?: in)?\s*/,
        '',
      );
      const exact = formatReset(expiry, props.now, 'exact', props.timeFormat).replace(
        /^Resets\s*/,
        '',
      );
      const imminent = relative === 'soon';
      return {
        id: `${expiry}:${index}`,
        expiry,
        number: index + 1,
        severity,
        exact: imminent ? 'Expiring soon' : exact,
        relative: imminent ? null : relative,
      };
    }),
  );

  const resultMessage = () => {
    const outcome = result()?.outcome;
    if (outcome === 'success') return 'Reset applied.';
    if (outcome === 'nothingToReset') return 'No active limit needs resetting.';
    if (outcome === 'noCredit') return 'This reset is no longer available.';
    if (outcome === 'failed') return 'Could not use this reset. Try again.';
    return null;
  };

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (confirmingExpiry()) {
      cancelClaim();
      return;
    }
    if (!pendingExpiry()) props.onDismiss();
  }

  onSettled(() => {
    window.addEventListener('keydown', handleKeydown, true);
    return () => window.removeEventListener('keydown', handleKeydown, true);
  });

  function beginClaim(expiry: string, triggerIndex: number) {
    setConfirmingExpiry(expiry);
    claimTriggerIndex = triggerIndex;
    setResult(null);
    if (!requestIds.has(expiry)) {
      requestIds.set(
        expiry,
        globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      );
    }
    flush();
    cancelButton?.focus();
  }

  function cancelClaim() {
    if (pendingExpiry()) return;
    const triggerIndex = claimTriggerIndex;
    setConfirmingExpiry(null);
    flush();
    if (triggerIndex !== null) {
      dialogElement
        ?.querySelector<HTMLButtonElement>(`[data-reset-trigger="${triggerIndex}"]`)
        ?.focus();
    }
    claimTriggerIndex = null;
  }

  async function confirmClaim(expiry: string) {
    const requestId = requestIds.get(expiry);
    if (!requestId || pendingExpiry()) return;
    setPendingExpiry(expiry);
    let outcome: ResetClaimOutcome;
    try {
      outcome = await claimCodexResetCredit(expiry, requestId);
    } catch {
      outcome = 'failed';
    }
    setResult({ expiry, outcome });
    setPendingExpiry(null);
    setConfirmingExpiry(null);
    claimTriggerIndex = null;
    if (outcome !== 'failed') requestIds.delete(expiry);
    flush();
    dialogElement?.focus();
  }

  return (
    <div
      ref={(el) => (dialogElement = el)}
      class="reset-credits-detail"
      style={{ top: `${props.top}px` }}
      role="dialog"
      tabindex={-1}
      aria-label={`${props.title} details`}
      onMouseEnter={() => props.onEnter()}
      onFocusIn={() => props.onEnter()}
      onMouseLeave={() => {
        if (
          !confirmingExpiry() &&
          !pendingExpiry() &&
          !dialogElement?.contains(document.activeElement)
        ) {
          props.onLeave();
        }
      }}
    >
      <div class="reset-detail-body">
        <Show when={resultMessage()}>
          {(msg) => (
            <div
              class={['reset-result', { 'reset-result-error': result()?.outcome === 'failed' }]}
              role="status"
            >
              {msg()}
            </div>
          )}
        </Show>
        <Show
          when={entries().length > 0}
          fallback={
            <Show
              when={props.count > 0}
              fallback={
                <div class="reset-empty">
                  <span>No rate limit resets available</span>
                </div>
              }
            >
              <div class="reset-empty">
                <strong>{props.count} available</strong>
                <span>Expiry times unavailable</span>
              </div>
            </Show>
          }
        >
          <div class="reset-timeline">
            <For each={entries()}>
              {(entry, index) => (
                <div class="reset-entry-shell">
                  <div class="reset-rail" aria-hidden="true">
                    <i class={{ 'reset-rail-hidden': index() === 0 }}></i>
                    <b class={`reset-node reset-node--${entry.severity}`}>{entry.number}</b>
                    <i class={{ 'reset-rail-hidden': index() === entries().length - 1 }}></i>
                  </div>
                  <div class="reset-entry-content">
                    <Show
                      when={confirmingExpiry() === entry.expiry}
                      fallback={
                        <div class="reset-entry">
                          <span>{entry.exact}</span>
                          <div class="reset-trailing">
                            <Show when={entry.relative}>{(rel) => <small>{rel()}</small>}</Show>
                            <button
                              class="reset-use"
                              type="button"
                              data-reset-trigger={index()}
                              aria-label={`Use reset expiring ${entry.exact}`}
                              disabled={pendingExpiry() !== null}
                              onClick={() => beginClaim(entry.expiry, index())}
                            >
                              Use
                            </button>
                          </div>
                        </div>
                      }
                    >
                      <div
                        class="reset-confirm"
                        role="group"
                        aria-labelledby={`reset-confirm-title-${index()}`}
                        aria-describedby={`reset-confirm-message-${index()}`}
                      >
                        <strong id={`reset-confirm-title-${index()}`}>Use this reset?</strong>
                        <span id={`reset-confirm-message-${index()}`}>
                          Immediately reset your usage limits. This can't be undone.
                        </span>
                        <div>
                          <button
                            class="reset-confirm-primary"
                            type="button"
                            disabled={pendingExpiry() !== null}
                            onClick={() => void confirmClaim(entry.expiry)}
                          >
                            {pendingExpiry() === entry.expiry ? 'Resetting…' : 'Use reset'}
                          </button>
                          <button
                            ref={(el) => (cancelButton = el)}
                            type="button"
                            disabled={pendingExpiry() !== null}
                            onClick={cancelClaim}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}
