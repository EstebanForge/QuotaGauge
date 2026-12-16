import { Show } from 'solid-js';
import Icon from './Icon';
import type { UpdateController } from './updateController';
import type { AppSettings } from './types';

interface Props {
  updates: UpdateController;
  settings: AppSettings;
  onChange: (settings: AppSettings) => void;
}

export default function UpdateBanner(props: Props) {
  return (
    <Show
      when={
        props.updates.status?.available &&
        props.updates.status.version !== props.settings.dismissedUpdateVersion
          ? props.updates.status
          : null
      }
    >
      {(status) => (
        <section class="hint-card update-banner" aria-label="Update Available">
          <span class="hint-card__icon">
            <Icon name="refresh" size={16} strokeWidth={2} />
          </span>
          <div>
            <strong>Update Available</strong>
            <span>QuotaGauge {status().version} is ready to download.</span>
            <Show when={status().body}>
              {(body) => (
                <details class="update-notes">
                  <summary>What’s new</summary>
                  <p>{body()}</p>
                </details>
              )}
            </Show>
            <Show
              when={
                props.updates.installing && props.updates.progress ? props.updates.progress : null
              }
            >
              {(progress) => (
                <>
                  <div
                    class="update-progress"
                    role="progressbar"
                    aria-label="Update download"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={
                      progress().phase === 'installing' ? 100 : (progress().percent ?? undefined)
                    }
                  >
                    <span
                      style={{
                        width: `${progress().phase === 'installing' ? 100 : (progress().percent ?? 8)}%`,
                      }}
                    ></span>
                  </div>
                  <small>
                    {progress().phase === 'installing'
                      ? 'Installing update…'
                      : progress().phase === 'retrying'
                        ? 'Download interrupted. Retrying…'
                        : progress().percent === null
                          ? 'Downloading update…'
                          : `Downloading update… ${progress().percent}%`}
                  </small>
                </>
              )}
            </Show>
            <Show when={props.updates.error}>
              {(err) => (
                <div class="update-error" role="alert">
                  <strong>{err().message}</strong>
                  <small>{err().action}</small>
                </div>
              )}
            </Show>
          </div>
          <div class="update-actions">
            <button
              type="button"
              class="update-primary-action"
              onClick={
                status().installable
                  ? () => void props.updates.install()
                  : () => void props.updates.openDownloadPage()
              }
              disabled={props.updates.installing}
            >
              {status().installable
                ? props.updates.installing
                  ? 'Updating…'
                  : props.updates.error?.retryable
                    ? 'Try Again'
                    : 'Install Update'
                : 'Download from GitHub'}
            </button>
            <Show when={status().installable && !props.updates.installing}>
              <button
                type="button"
                class="update-release-action"
                onClick={() => void props.updates.openDownloadPage()}
              >
                View Release
              </button>
            </Show>
          </div>
          <button
            class="hint-card__dismiss"
            type="button"
            aria-label="Dismiss"
            onClick={() =>
              props.onChange({
                ...props.settings,
                dismissedUpdateVersion: status().version ?? null,
              })
            }
          >
            <Icon name="close" size={10} strokeWidth={2.2} />
          </button>
        </section>
      )}
    </Show>
  );
}
