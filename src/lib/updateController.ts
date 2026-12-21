import { createSignal } from 'solid-js';
import { checkForApplicationUpdates, installApplicationUpdate, openUpdatePage } from './backend';
import { DEFAULT_REFRESH_INTERVAL_MINUTES, type RefreshIntervalMinutes } from './refreshInterval';
import type { UpdateFailure, UpdateProgress, UpdateStatus } from './types';

export class UpdateController {
  // Solid 2 batches signal writes until microtask; keep authoritative state in plain fields
  // and publish version ticks so both reactive UI and imperative callers see writes immediately.
  readonly #statusVersion = createSignal(0);
  #statusValue: UpdateStatus | null = null;
  readonly #errorVersion = createSignal(0);
  #errorValue: UpdateFailure | null = null;
  readonly #checkingVersion = createSignal(0);
  #checkingValue = false;
  readonly #installingVersion = createSignal(0);
  #installingValue = false;
  readonly #progressVersion = createSignal(0);
  #progressValue: UpdateProgress | null = null;

  get status() {
    this.#statusVersion[0]();
    return this.#statusValue;
  }
  set status(value: UpdateStatus | null) {
    this.#statusValue = value;
    this.#statusVersion[1]((version) => version + 1);
  }

  get error() {
    this.#errorVersion[0]();
    return this.#errorValue;
  }
  set error(value: UpdateFailure | null) {
    this.#errorValue = value;
    this.#errorVersion[1]((version) => version + 1);
  }

  get checking() {
    this.#checkingVersion[0]();
    return this.#checkingValue;
  }
  set checking(value: boolean) {
    this.#checkingValue = value;
    this.#checkingVersion[1]((version) => version + 1);
  }

  get installing() {
    this.#installingVersion[0]();
    return this.#installingValue;
  }
  set installing(value: boolean) {
    this.#installingValue = value;
    this.#installingVersion[1]((version) => version + 1);
  }

  get progress() {
    this.#progressVersion[0]();
    return this.#progressValue;
  }
  set progress(value: UpdateProgress | null) {
    this.#progressValue = value;
    this.#progressVersion[1]((version) => version + 1);
  }

  async check(
    manual: boolean,
    onChecked: (checkedAt: string) => void,
    onMessage: (message: string) => void,
  ): Promise<UpdateStatus | undefined> {
    if (this.checking || this.installing) {
      if (manual) onMessage('An update check or install is already running.');
      return undefined;
    }
    this.checking = true;
    if (manual) this.error = null;
    try {
      const status = await checkForApplicationUpdates();
      this.status = status;
      onChecked(new Date().toISOString());
      if (manual) onMessage(updateCheckMessage(status));
      return status;
    } catch (error) {
      if (manual) this.error = updateFailure(error, 'Updates could not be checked.');
      return undefined;
    } finally {
      this.checking = false;
    }
  }

  async install() {
    if (this.installing || this.checking) return;
    this.installing = true;
    this.progress = { phase: 'downloading', downloaded: 0, total: null, percent: null };
    this.error = null;
    try {
      await installApplicationUpdate();
    } catch (error) {
      this.error = updateFailure(error, 'The update could not be installed.');
      this.installing = false;
      this.progress = null;
    }
  }

  async openDownloadPage() {
    try {
      await openUpdatePage();
    } catch (error) {
      this.error = updateFailure(error, 'The QuotaGauge download page could not be opened.');
    }
  }

  setProgress(progress: UpdateProgress) {
    this.progress = progress;
  }
}

export function nextUpdateLabel(
  value: string | undefined,
  now: number,
  intervalMinutes: RefreshIntervalMinutes = DEFAULT_REFRESH_INTERVAL_MINUTES,
) {
  if (!value) return 'Waiting for first update';
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return 'Next update unavailable';
  const intervalMs = intervalMinutes * 60_000;
  const remaining = Math.min(intervalMs, Math.max(0, timestamp + intervalMs - now));
  if (remaining === 0) return 'Next update soon';
  const seconds = Math.ceil(remaining / 1000);
  return seconds >= 60
    ? `Next update in ${Math.ceil(seconds / 60)}m`
    : `Next update in ${seconds}s`;
}

export function updateFailure(error: unknown, fallback: string): UpdateFailure {
  if (error && typeof error === 'object') {
    const candidate = error as Partial<UpdateFailure>;
    if (typeof candidate.message === 'string') {
      return {
        code: typeof candidate.code === 'string' ? candidate.code : 'update_failed',
        message: candidate.message,
        action: typeof candidate.action === 'string' ? candidate.action : 'Try again later.',
        retryable: candidate.retryable !== false,
      };
    }
  }
  return {
    code: 'update_failed',
    message: typeof error === 'string' ? error : fallback,
    action: 'Try again or download the installer from the release page.',
    retryable: true,
  };
}

function updateCheckMessage(status: UpdateStatus) {
  if (!status.available) return `QuotaGauge ${status.currentVersion} is up to date.`;
  return status.version
    ? `QuotaGauge ${status.version} is available.`
    : 'An QuotaGauge update is available.';
}
