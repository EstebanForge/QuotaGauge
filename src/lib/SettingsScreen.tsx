import { Show, createSignal } from 'solid-js';
import type { PanelHeightMode } from './backend';
import Icon from './Icon';
import type { DesktopPlatform } from './platform';
import SelectMenu from './SelectMenu';
import { parseRefreshIntervalMinutes, REFRESH_INTERVAL_OPTIONS_MINUTES } from './refreshInterval';
import type {
  AppSettings,
  NotificationPreferences,
  SettingsViewState,
  UpdateFailure,
} from './types';

interface Props {
  settingsView: SettingsViewState;
  platform: DesktopPlatform;
  panelHeightMode: PanelHeightMode;
  onChange: (settings: AppSettings) => void;
  onPanelHeightModeChange: (mode: PanelHeightMode) => void;
  onRequestNotifications: () => void;
  onOpenNotificationSettings: () => void;
  updateError: UpdateFailure | null;
  checkingUpdate: boolean;
  onCheckForUpdates: () => void;
  onCustomize: () => void;
  onCopyLogPath: () => Promise<void>;
  onOpenLogFolder: () => Promise<void>;
  onResetAllSettings: () => void;
}

export default function SettingsScreen(props: Props) {
  const [recording, setRecording] = createSignal(false);
  const [logActionError, setLogActionError] = createSignal<string | null>(null);

  const settings = () => props.settingsView.settings;
  const revealLogLabel = () =>
    props.platform === 'macos'
      ? 'Reveal in Finder'
      : props.platform === 'windows'
        ? 'Reveal in File Explorer'
        : 'Open Containing Folder';

  const anyNotificationEnabled = () =>
    settings().notifications.almostOut ||
    settings().notifications.cuttingItClose ||
    settings().notifications.willRunOut;

  const notificationsNeedAttention = () =>
    anyNotificationEnabled() && props.settingsView.notificationPermission !== 'granted';

  function patch(value: Partial<AppSettings>) {
    props.onChange({ ...settings(), ...value });
  }

  function patchNotification(key: keyof NotificationPreferences, enabled: boolean) {
    patch({ notifications: { ...settings().notifications, [key]: enabled } });
    if (enabled && props.settingsView.notificationPermission === 'prompt') {
      props.onRequestNotifications();
    }
  }

  async function copyLogPath() {
    try {
      await props.onCopyLogPath();
      setLogActionError(null);
    } catch {
      setLogActionError("Couldn't copy the log path to the clipboard.");
    }
  }

  async function revealLogFile() {
    try {
      await props.onOpenLogFolder();
      setLogActionError(null);
    } catch {
      setLogActionError("Couldn't reveal the log file.");
    }
  }

  function record(event: KeyboardEvent) {
    if (!recording()) return;
    if (event.key === 'Tab') {
      setRecording(false);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      setRecording(false);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      patch({ globalShortcut: null });
      setRecording(false);
      return;
    }
    if (
      !(event.ctrlKey || event.altKey || event.metaKey) ||
      ['Control', 'Alt', 'Meta', 'Shift'].includes(event.key)
    )
      return;
    const modifiers = [
      event.ctrlKey && 'Ctrl',
      event.altKey && 'Alt',
      event.shiftKey && 'Shift',
      event.metaKey && 'Super',
    ].filter(Boolean);
    const key = event.code.startsWith('Key')
      ? event.code.slice(3)
      : event.code.startsWith('Digit')
        ? event.code.slice(5)
        : event.key.length === 1
          ? event.key.toUpperCase()
          : event.key;
    patch({ globalShortcut: [...modifiers, key].join('+') });
    setRecording(false);
  }

  return (
    <section class="screen settings-screen" aria-label="Settings">
      <Show when={props.settingsView.integrationError}>
        {(err) => (
          <p class="notice" role="alert">
            {err()}
          </p>
        )}
      </Show>

      <Show when={props.settingsView.platformSummary}>
        {(summary) => (
          <div class="settings-section">
            <h2>Linux</h2>
            <div class="setting-row">
              <span>
                <b>Desktop Integration</b>
                <small>{summary()}</small>
              </span>
            </div>
          </div>
        )}
      </Show>

      <div class="settings-section">
        <h2>General</h2>
        <label class="setting-row">
          <span>
            <b>Launch at Login</b>
          </span>
          <input
            type="checkbox"
            checked={settings().launchAtLogin}
            onChange={(event) => patch({ launchAtLogin: event.currentTarget.checked })}
          />
        </label>
        <div class="setting-row">
          <span>
            <b>Refresh Interval</b>
          </span>
          <SelectMenu
            label="Refresh Interval"
            value={String(settings().refreshIntervalMinutes)}
            options={REFRESH_INTERVAL_OPTIONS_MINUTES.map((minutes) => ({
              value: String(minutes),
              label: `${minutes} minutes`,
            }))}
            onChange={(value) => {
              const minutes = parseRefreshIntervalMinutes(value);
              if (minutes !== null) patch({ refreshIntervalMinutes: minutes });
            }}
          />
        </div>
        <div class="setting-row">
          <span>
            <b>Global Shortcut</b>
          </span>
          <div class="shortcut-field">
            <button
              class={{ recording: recording() }}
              type="button"
              aria-pressed={recording() ? 'true' : 'false'}
              aria-describedby="shortcut-recording-help"
              data-tooltip="Open QuotaGauge from anywhere"
              onClick={() => setRecording((prev) => !prev)}
              onKeyDown={record}
              onBlur={() => setRecording(false)}
            >
              {recording() ? 'Type Shortcut…' : (settings().globalShortcut ?? 'Record Shortcut')}
            </button>
            <Show when={settings().globalShortcut}>
              <button
                type="button"
                aria-label="Clear global shortcut"
                onClick={() => patch({ globalShortcut: null })}
              >
                <Icon name="close" size={10} strokeWidth={2.2} />
              </button>
            </Show>
          </div>
          <small id="shortcut-recording-help" class="sr-only">
            Activate to record. While recording, press a modifier shortcut to save it, Delete to
            clear it, or Escape to cancel.
          </small>
        </div>
      </div>

      <div class="settings-section">
        <h2>Appearance</h2>
        <Show when={props.platform === 'macos'}>
          <div class="setting-row">
            <span>
              <b>Icon Style</b>
            </span>
            <SelectMenu
              label="Icon Style"
              value={settings().menuBarStyle}
              options={[
                { value: 'text', label: 'Text' },
                { value: 'bars', label: 'Bars' },
              ]}
              onChange={(value) => patch({ menuBarStyle: value as AppSettings['menuBarStyle'] })}
            />
          </div>
        </Show>
        <div class="setting-row">
          <span>
            <b>Theme</b>
          </span>
          <SelectMenu
            label="Theme"
            value={settings().theme}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
            onChange={(value) => patch({ theme: value as AppSettings['theme'] })}
          />
        </div>
        <div class="setting-row">
          <span>
            <b>Density</b>
          </span>
          <SelectMenu
            label="Density"
            value={settings().density}
            options={[
              { value: 'default', label: 'Default' },
              { value: 'compact', label: 'Compact' },
            ]}
            onChange={(value) => patch({ density: value as AppSettings['density'] })}
          />
        </div>
        <label class="setting-row">
          <span>
            <b>Reduce Animations</b>
          </span>
          <input
            type="checkbox"
            checked={settings().reduceAnimations}
            onChange={(event) => patch({ reduceAnimations: event.currentTarget.checked })}
          />
        </label>
        <div class="setting-row">
          <span>
            <b>Panel Height</b>
          </span>
          <SelectMenu
            label="Panel Height"
            value={props.panelHeightMode}
            options={[
              { value: 'automatic', label: 'Automatic' },
              { value: 'manual', label: 'Manual' },
            ]}
            onChange={(value) => props.onPanelHeightModeChange(value as PanelHeightMode)}
          />
        </div>
        <div class="setting-row">
          <span>
            <b>Time Format</b>
          </span>
          <SelectMenu
            label="Time Format"
            value={settings().timeFormat}
            options={[
              { value: 'system', label: 'Auto' },
              { value: 'twelveHour', label: '12-hour' },
              { value: 'twentyFourHour', label: '24-hour' },
            ]}
            onChange={(value) => patch({ timeFormat: value as AppSettings['timeFormat'] })}
          />
        </div>
      </div>

      <div class="settings-section">
        <h2>Usage Display</h2>
        <div class="setting-row">
          <span>
            <b>Show Usage As</b>
          </span>
          <SelectMenu
            label="Show Usage As"
            value={settings().usageDisplay}
            options={[
              { value: 'left', label: 'Left' },
              { value: 'used', label: 'Used' },
            ]}
            onChange={(value) => patch({ usageDisplay: value as AppSettings['usageDisplay'] })}
          />
        </div>
        <div class="setting-row">
          <span>
            <b>Reset Times</b>
          </span>
          <SelectMenu
            label="Reset Times"
            value={settings().resetDisplay}
            options={[
              { value: 'countdown', label: 'Countdown' },
              { value: 'exact', label: 'Exact Time' },
            ]}
            onChange={(value) => patch({ resetDisplay: value as AppSettings['resetDisplay'] })}
          />
        </div>
        <label class="setting-row">
          <span>
            <b>Always Show Pacing</b>
            <i
              class="setting-info"
              data-tooltip="Show how you're pacing on every metric, not just ones near their limit"
              aria-label="Show how you're pacing on every metric, not just ones near their limit"
            >
              <Icon name="about" size={12} strokeWidth={1.8} />
            </i>
          </span>
          <input
            type="checkbox"
            checked={settings().alwaysShowPacing}
            onChange={(event) => patch({ alwaysShowPacing: event.currentTarget.checked })}
          />
        </label>
      </div>

      <div class="settings-section">
        <h2>
          Notifications
          <Show when={notificationsNeedAttention()}>
            <span class="permission-warning">!</span>
          </Show>
        </h2>
        <label class="setting-row">
          <span>
            <b>Almost Out</b>
            <i
              class="setting-info"
              data-tooltip="Alert when a limit drops below 10% remaining."
              aria-label="Alert when a limit drops below 10% remaining."
            >
              <Icon name="about" size={12} strokeWidth={1.8} />
            </i>
          </span>
          <input
            type="checkbox"
            checked={settings().notifications.almostOut}
            onChange={(event) => patchNotification('almostOut', event.currentTarget.checked)}
          />
        </label>
        <label class="setting-row">
          <span>
            <b>Cutting It Close</b>
            <i
              class="setting-info"
              data-tooltip="Alert when a limit is projected to finish with little left."
              aria-label="Alert when a limit is projected to finish with little left."
            >
              <Icon name="about" size={12} strokeWidth={1.8} />
            </i>
          </span>
          <input
            type="checkbox"
            checked={settings().notifications.cuttingItClose}
            onChange={(event) => patchNotification('cuttingItClose', event.currentTarget.checked)}
          />
        </label>
        <label class="setting-row">
          <span>
            <b>Will Run Out</b>
            <i
              class="setting-info"
              data-tooltip="Alert when a limit is projected to finish before it resets."
              aria-label="Alert when a limit is projected to finish before it resets."
            >
              <Icon name="about" size={12} strokeWidth={1.8} />
            </i>
          </span>
          <input
            type="checkbox"
            checked={settings().notifications.willRunOut}
            onChange={(event) => patchNotification('willRunOut', event.currentTarget.checked)}
          />
        </label>
        <Show when={notificationsNeedAttention()}>
          <div class="notification-actions">
            <div class="notification-attention" role="status">
              <span>
                <b>
                  {props.settingsView.notificationPermission === 'denied'
                    ? 'Notifications are blocked'
                    : 'Permission is required'}
                </b>
                <small>
                  {props.settingsView.notificationPermission === 'denied'
                    ? 'Enable QuotaGauge notifications in system settings.'
                    : 'Allow notifications to receive the alerts selected above.'}
                </small>
              </span>
              <button
                class="secondary-button"
                type="button"
                onClick={
                  props.settingsView.notificationPermission === 'denied'
                    ? () => props.onOpenNotificationSettings()
                    : () => props.onRequestNotifications()
                }
              >
                {props.settingsView.notificationPermission === 'denied' ? 'Open Settings' : 'Allow'}
              </button>
            </div>
          </div>
        </Show>
      </div>

      <div class="settings-section">
        <h2>Advanced</h2>
        <div class="setting-row">
          <span>
            <b>Log Level</b>
          </span>
          <SelectMenu
            label="Log Level"
            value={settings().logLevel}
            options={[
              { value: 'error', label: 'Error' },
              { value: 'warn', label: 'Warning' },
              { value: 'info', label: 'Info' },
              { value: 'debug', label: 'Debug' },
            ]}
            onChange={(value) => patch({ logLevel: value as AppSettings['logLevel'] })}
          />
        </div>
        <div class="setting-row setting-row--button">
          <button
            class="secondary-button settings-wide-button"
            type="button"
            onClick={() => void copyLogPath()}
          >
            Copy Log Path
          </button>
        </div>
        <div class="setting-row setting-row--button">
          <button
            class="secondary-button settings-wide-button"
            type="button"
            onClick={() => void revealLogFile()}
          >
            {revealLogLabel()}
          </button>
        </div>
        <Show when={logActionError()}>
          {(err) => (
            <p class="settings-note log-action-error" role="alert">
              {err()}
            </p>
          )}
        </Show>
        <div class="setting-row setting-row--button">
          <button
            class="secondary-button settings-wide-button settings-reset-button"
            type="button"
            onClick={() => props.onResetAllSettings()}
          >
            Reset All Settings…
          </button>
        </div>
      </div>

      <div class="settings-section">
        <h2>Updates</h2>
        <label class="setting-row">
          <span>
            <b>Check for Updates Automatically</b>
          </span>
          <input
            type="checkbox"
            checked={settings().autoCheckUpdates}
            onChange={(event) => patch({ autoCheckUpdates: event.currentTarget.checked })}
          />
        </label>
        <div class="setting-row setting-row--button">
          <button
            type="button"
            class="secondary-button settings-wide-button"
            disabled={props.checkingUpdate}
            onClick={() => props.onCheckForUpdates()}
          >
            {props.checkingUpdate ? 'Checking…' : 'Check for Updates…'}
          </button>
        </div>
        <Show when={props.updateError}>
          {(err) => (
            <div class="settings-update-error" role="alert">
              <b>{err().message}</b>
              <small>{err().action}</small>
            </div>
          )}
        </Show>
      </div>

      <button
        class="screen-cross-link"
        type="button"
        aria-label="Customize"
        onClick={() => props.onCustomize()}
      >
        <Icon name="sliders" size={17} />
        <span>
          <b>Customize</b>
          <small>Choose what's visible and where</small>
        </span>
        <Icon name="chevron-right" size={13} strokeWidth={2.2} />
      </button>
    </section>
  );
}
