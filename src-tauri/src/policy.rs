use std::time::Duration;

pub const DEFAULT_REFRESH_INTERVAL_MINUTES: u64 = 10;
pub const REFRESH_INTERVAL_OPTIONS_MINUTES: [u64; 3] = [5, 10, 30];
pub const FAILURE_RETRY_BACKOFF: Duration = Duration::from_secs(60);

pub fn normalize_refresh_interval_minutes(minutes: u64) -> u64 {
    if REFRESH_INTERVAL_OPTIONS_MINUTES.contains(&minutes) {
        minutes
    } else {
        DEFAULT_REFRESH_INTERVAL_MINUTES
    }
}

pub fn refresh_interval(minutes: u64) -> Duration {
    Duration::from_secs(normalize_refresh_interval_minutes(minutes) * 60)
}

pub fn stale_after(minutes: u64) -> chrono::Duration {
    chrono::Duration::minutes((normalize_refresh_interval_minutes(minutes) * 2) as i64)
}
// Boot-time network gate: macOS exposes the session before Wi-Fi can reach the internet.
pub const CONNECTIVITY_PROBE_TIMEOUT: Duration = Duration::from_secs(5);
pub const CONNECTIVITY_PROBE_INTERVAL: Duration = Duration::from_secs(1);
pub const CONNECTIVITY_WAIT_BUDGET: Duration = Duration::from_secs(30);
// A timed-out refresh worker that never releases (hung keychain, stuck child) must
// not lock its provider out forever; the flight is force-released after this ceiling.
pub const STUCK_WORKER_CEILING: Duration = Duration::from_secs(5 * 60);

#[cfg(test)]
mod tests {
    use super::{
        normalize_refresh_interval_minutes, refresh_interval, stale_after,
        DEFAULT_REFRESH_INTERVAL_MINUTES, REFRESH_INTERVAL_OPTIONS_MINUTES,
    };
    use std::time::Duration;

    #[test]
    fn refresh_interval_accepts_only_the_three_offered_values() {
        assert_eq!(DEFAULT_REFRESH_INTERVAL_MINUTES, 10);
        assert_eq!(REFRESH_INTERVAL_OPTIONS_MINUTES, [5, 10, 30]);
        for minutes in REFRESH_INTERVAL_OPTIONS_MINUTES {
            assert_eq!(normalize_refresh_interval_minutes(minutes), minutes);
            assert_eq!(refresh_interval(minutes), Duration::from_secs(minutes * 60));
            assert_eq!(
                stale_after(minutes),
                chrono::Duration::minutes((minutes * 2) as i64)
            );
        }
        for invalid in [0, 1, 15, 60, u64::MAX] {
            assert_eq!(
                normalize_refresh_interval_minutes(invalid),
                DEFAULT_REFRESH_INTERVAL_MINUTES
            );
        }
    }

    #[test]
    fn stale_after_is_twice_the_refresh_interval() {
        for minutes in REFRESH_INTERVAL_OPTIONS_MINUTES {
            assert_eq!(
                stale_after(minutes),
                chrono::Duration::minutes((minutes * 2) as i64)
            );
        }
    }
}
