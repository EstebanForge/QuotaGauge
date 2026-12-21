use std::{
    sync::{atomic::AtomicU64, Arc},
    time::Duration,
};

use tauri::{AppHandle, Emitter};

use crate::{
    commands::settings::emit_settings_if_account_changed,
    notifications::publish_refresh_with_account_guard, pacing::NotificationEvaluator, policy,
    service::ProviderService, settings::SettingsService,
};

pub fn spawn(
    app: AppHandle,
    service: Arc<ProviderService>,
    settings: Arc<SettingsService>,
    notifications: Arc<NotificationEvaluator>,
) {
    tauri::async_runtime::spawn(async move {
        loop {
            crate::connectivity::ensure_network_ready().await;
            let provider_ids = settings.enabled_provider_ids();
            if !provider_ids.is_empty() {
                let progress_app = app.clone();
                let progress_settings = settings.clone();
                let observed_account_revision =
                    Arc::new(AtomicU64::new(settings.account_revision()));
                let progress_account_revision = observed_account_revision.clone();
                let state = service
                    .refresh_all_with_progress(&provider_ids, false, move |state| {
                        emit_settings_if_account_changed(
                            &progress_app,
                            &progress_settings,
                            &progress_account_revision,
                        );
                        let _ = progress_app.emit("usage-state", state);
                    })
                    .await;
                publish_refresh_with_account_guard(
                    &app,
                    &state,
                    &settings,
                    &notifications,
                    &observed_account_revision,
                );
            }
            let cycle_start = tokio::time::Instant::now();
            loop {
                let interval = policy::refresh_interval(settings.get().refresh_interval_minutes);
                let Some(wait) = refresh_wait(cycle_start.elapsed(), interval) else {
                    break;
                };
                tokio::time::sleep(wait).await;
            }
        }
    });
}

fn refresh_wait(elapsed: Duration, interval: Duration) -> Option<Duration> {
    if elapsed >= interval {
        None
    } else {
        Some((interval - elapsed).min(Duration::from_secs(30)))
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::refresh_wait;

    #[test]
    fn refresh_wait_caps_sleeps_and_follows_interval_changes() {
        assert_eq!(
            refresh_wait(Duration::ZERO, Duration::from_secs(5 * 60)),
            Some(Duration::from_secs(30))
        );
        assert_eq!(
            refresh_wait(Duration::from_secs(280), Duration::from_secs(5 * 60)),
            Some(Duration::from_secs(20))
        );
        assert_eq!(
            refresh_wait(Duration::from_secs(6 * 60), Duration::from_secs(5 * 60)),
            None
        );
        assert_eq!(
            refresh_wait(Duration::from_secs(6 * 60), Duration::from_secs(30 * 60)),
            Some(Duration::from_secs(30))
        );
        assert_eq!(
            refresh_wait(Duration::from_secs(5 * 60), Duration::from_secs(5 * 60)),
            None
        );
    }
}
