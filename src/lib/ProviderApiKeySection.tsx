import { Show, createSignal, flush, onSettled } from 'solid-js';
import { deleteProviderApiKey, getProviderApiKeyState, saveProviderApiKey } from './backend';
import Icon from './Icon';
import ProviderIcon from './ProviderIcon';
import type { ApiKeyStatus, ProviderApiKeyState } from './types';

interface Props {
  providerId: string;
  providerName: string;
}

export default function ProviderApiKeySection(props: Props) {
  const [credentialState, setCredentialState] = createSignal<ProviderApiKeyState | null>(null);
  const [supported, setSupported] = createSignal<boolean | null>(null);
  const [open, setOpen] = createSignal(false);
  const [overrideExternal, setOverrideExternal] = createSignal(false);
  const [apiKey, setApiKey] = createSignal('');
  const [revealInput, setRevealInput] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [confirmingRemoval, setConfirmingRemoval] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  const [availabilityError, setAvailabilityError] = createSignal<string | null>(null);

  let editorToggle: HTMLButtonElement | undefined = undefined;
  let removeTrigger: HTMLButtonElement | undefined = undefined;
  let removeCancelButton: HTMLButtonElement | undefined = undefined;

  const status = (): ApiKeyStatus => credentialState()?.status ?? 'notSet';
  const editable = () => status() === 'notSet' || overrideExternal();
  const canClear = () => status() === 'saved' || status() === 'overrideActive';
  const sourceLabel = () => {
    const s = status();
    if (s === 'fromEnvironment') return 'From Your Environment';
    if (s === 'fromConfig') return 'From Config File';
    if (s === 'saved') return 'Saved securely';
    if (s === 'overrideActive') return 'Custom Key';
    return '';
  };

  function errorMessage(cause: unknown, fallback: string) {
    if (typeof cause === 'string') return cause;
    if (cause instanceof Error && cause.message) return cause.message;
    return fallback;
  }

  function resetEditor() {
    setOverrideExternal(false);
    setApiKey('');
    setRevealInput(false);
    setConfirmingRemoval(false);
    setError(null);
    setNotice(null);
  }

  function toggleOpen() {
    const next = !open();
    setOpen(next);
    if (next) resetEditor();
  }

  async function save() {
    const value = apiKey().trim();
    if (!value || saving()) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const outcome = await saveProviderApiKey(props.providerId, value);
      setCredentialState({ providerId: outcome.providerId, status: outcome.status });
      setAvailabilityError(null);
      resetEditor();
      setNotice(outcome.warning ?? null);
      flush();
      editorToggle?.focus();
    } catch (cause) {
      setError(errorMessage(cause, 'The API key could not be saved.'));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (saving()) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const outcome = await deleteProviderApiKey(props.providerId);
      setCredentialState({ providerId: outcome.providerId, status: outcome.status });
      setAvailabilityError(null);
      resetEditor();
      setNotice(outcome.warning ?? null);
      flush();
      editorToggle?.focus();
    } catch (cause) {
      setError(errorMessage(cause, 'The saved API key could not be removed.'));
    } finally {
      setSaving(false);
    }
  }

  function requestRemoval() {
    if (saving() || confirmingRemoval()) return;
    setConfirmingRemoval(true);
    setError(null);
    flush();
    removeCancelButton?.focus();
  }

  function cancelRemoval() {
    if (saving()) return;
    setConfirmingRemoval(false);
    flush();
    removeTrigger?.focus();
  }

  function handleRemovalKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || saving()) return;
    event.preventDefault();
    event.stopPropagation();
    cancelRemoval();
  }

  onSettled(() => {
    void getProviderApiKeyState(props.providerId)
      .then((next) => {
        setSupported(next !== null);
        setCredentialState(next);
      })
      .catch((cause) => {
        setSupported(true);
        setAvailabilityError(errorMessage(cause, 'The system credential store is unavailable.'));
      });
  });

  return (
    <Show when={supported()}>
      <section class="api-key-section" aria-label={`${props.providerName} API Key`}>
        <h2>API Key</h2>
        <div class="api-key-card">
          <div class="api-key-summary">
            <ProviderIcon providerId={props.providerId} size={18} />
            <span class="api-key-provider">{props.providerName}</span>
            <i class={{ missing: status() === 'notSet' }} aria-hidden="true"></i>
            <button ref={(el) => (editorToggle = el)} type="button" onClick={toggleOpen}>
              {open() ? 'Done' : status() === 'notSet' ? 'Add' : 'Edit'}
            </button>
          </div>
          <Show when={availabilityError()}>
            {(err) => (
              <div class="api-key-error availability-error" role="alert">
                {err()}
              </div>
            )}
          </Show>
          <Show when={open()}>
            <div class="api-key-editor">
              <Show
                when={editable()}
                fallback={
                  <>
                    <div class="api-key-input api-key-readonly">
                      <Show when={canClear()}>
                        <button
                          ref={(el) => (removeTrigger = el)}
                          class="field-icon clear-icon"
                          type="button"
                          disabled={saving() || confirmingRemoval()}
                          aria-controls={`remove-api-key-${props.providerId}`}
                          aria-expanded={confirmingRemoval() ? 'true' : 'false'}
                          aria-label="Remove saved API key"
                          title="Remove saved API key"
                          onClick={requestRemoval}
                        >
                          <Icon name="clear-filled" size={16} strokeWidth={1.8} />
                        </button>
                      </Show>
                      <input
                        class="api-key-source-field"
                        type="text"
                        value={sourceLabel()}
                        aria-label={`${props.providerName} API key source`}
                        disabled
                      />
                    </div>
                    <Show when={confirmingRemoval()}>
                      <div
                        id={`remove-api-key-${props.providerId}`}
                        class="api-key-remove-confirm"
                        role="group"
                        aria-labelledby={`remove-api-key-title-${props.providerId}`}
                        aria-describedby={`remove-api-key-message-${props.providerId}`}
                      >
                        <strong id={`remove-api-key-title-${props.providerId}`}>
                          Remove saved API key?
                        </strong>
                        <span id={`remove-api-key-message-${props.providerId}`}>
                          The saved key will be removed from secure storage. This can't be undone.
                        </span>
                        <div class="api-key-remove-actions">
                          <button
                            ref={(el) => (removeCancelButton = el)}
                            type="button"
                            disabled={saving()}
                            onKeyDown={handleRemovalKeydown}
                            onClick={cancelRemoval}
                          >
                            Cancel
                          </button>
                          <button
                            class="destructive"
                            type="button"
                            disabled={saving()}
                            onKeyDown={handleRemovalKeydown}
                            onClick={() => void remove()}
                          >
                            {saving() ? 'Removing…' : 'Remove key'}
                          </button>
                        </div>
                      </div>
                    </Show>
                    <Show when={status() === 'fromEnvironment' || status() === 'fromConfig'}>
                      <label class="api-key-override">
                        <input
                          type="checkbox"
                          checked={overrideExternal()}
                          onChange={(event) => setOverrideExternal(event.currentTarget.checked)}
                          disabled={saving()}
                        />
                        Override With a Custom Key
                      </label>
                    </Show>
                  </>
                }
              >
                <div class="api-key-input">
                  <input
                    type={revealInput() ? 'text' : 'password'}
                    value={apiKey()}
                    onInput={(event) => setApiKey(event.currentTarget.value)}
                    autocomplete="off"
                    spellcheck={false}
                    placeholder="Paste API key"
                    aria-label={`${props.providerName} API key`}
                    disabled={saving()}
                  />
                  <button
                    class="field-icon"
                    type="button"
                    aria-label={revealInput() ? 'Hide API key' : 'Show API key'}
                    onClick={() => setRevealInput((prev) => !prev)}
                  >
                    <Icon name={revealInput() ? 'eye-off' : 'eye'} size={15} />
                  </button>
                </div>
                <div class="api-key-actions">
                  <button
                    class="primary"
                    type="button"
                    disabled={!apiKey().trim() || saving()}
                    onClick={() => void save()}
                  >
                    {saving() ? 'Saving…' : 'Save'}
                  </button>
                  <Show when={overrideExternal()}>
                    <button type="button" disabled={saving()} onClick={resetEditor}>
                      Cancel
                    </button>
                  </Show>
                </div>
              </Show>
              <Show when={error()}>
                {(err) => (
                  <div class="api-key-error" role="alert">
                    {err()}
                  </div>
                )}
              </Show>
              <Show when={notice()}>
                {(msg) => (
                  <div class="api-key-notice" role="status">
                    {msg()}
                  </div>
                )}
              </Show>
            </div>
          </Show>
        </div>
      </section>
    </Show>
  );
}
