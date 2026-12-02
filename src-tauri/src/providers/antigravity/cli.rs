use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::models::QuotaWindow;

use super::mapper::{parse_agy_quota_report, parse_agy_quota_text};

/// The Antigravity CLI answers a print command in seconds when it is signed in,
/// but it can also wait for a model when the session is stale.
const CLI_TIMEOUT: Duration = Duration::from_secs(15);

/// Outcome of asking the Antigravity CLI for the quota.
#[derive(Debug)]
pub(crate) enum CliQuota {
    Quotas(Vec<QuotaWindow>),
    /// The CLI is not installed.
    NotInstalled,
    /// The CLI is installed but has no valid sign-in.
    SignedOut,
    /// The CLI ran but did not answer with a quota.
    Unavailable,
}

/// Reads the quota from the Antigravity CLI in headless mode.
///
/// The CLI is a supported interface for the service, so this path stays inside
/// what the service allows; no token is read and no service endpoint is called.
pub(crate) fn quota_summary() -> CliQuota {
    let Some(path) = command_path() else {
        return CliQuota::NotInstalled;
    };
    quota_summary_at(&path)
}

pub(crate) fn quota_summary_at(path: &Path) -> CliQuota {
    crate::app_debug!(
        "antigravity",
        "asking the Antigravity CLI for the quota ({})",
        path.display()
    );
    let guard = OpenerGuard::install();
    let mut command = crate::child_process::background_command(path);
    command.args(["-p", "/quota", "--output-format", "json"]);
    if let Some(guard) = guard.as_ref() {
        command.env("PATH", guard.path_with(&command));
    }
    let output = crate::child_process::output_with_timeout(&mut command, CLI_TIMEOUT);
    let Ok(output) = output else {
        crate::app_debug!("antigravity", "the Antigravity CLI did not answer");
        return CliQuota::Unavailable;
    };
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    if is_sign_in_error(&stdout) || is_sign_in_error(&stderr) {
        return CliQuota::SignedOut;
    }
    if !output.status.success() {
        crate::app_debug!(
            "antigravity",
            "the Antigravity CLI exited with status {} and said: {}",
            output.status,
            stderr.lines().next().unwrap_or_default()
        );
        return CliQuota::Unavailable;
    }
    let Ok(report) = serde_json::from_str::<serde_json::Value>(stdout.trim()) else {
        crate::app_debug!("antigravity", "the Antigravity CLI returned malformed JSON");
        return CliQuota::Unavailable;
    };
    if let Some(error) = report.get("error").and_then(|error| error.as_str()) {
        if is_sign_in_error(error) {
            return CliQuota::SignedOut;
        }
        crate::app_debug!(
            "antigravity",
            "the Antigravity CLI reported an error: {}",
            error
        );
        return CliQuota::Unavailable;
    }
    match parse_agy_quota_report(&report) {
        Some(quotas) => CliQuota::Quotas(quotas),
        None => {
            let text = report
                .get("response")
                .and_then(|value| value.as_str())
                .unwrap_or_default();
            match parse_agy_quota_text(text) {
                Some(quotas) => CliQuota::Quotas(quotas),
                None => {
                    crate::app_debug!(
                        "antigravity",
                        "the Antigravity CLI returned no quota summary (status={:?}, error={:?}, response={:?})",
                        report.get("status").and_then(|value| value.as_str()),
                        report.get("error").and_then(|value| value.as_str()),
                        text.chars().take(200).collect::<String>()
                    );
                    CliQuota::Unavailable
                }
            }
        }
    }
}

/// Keeps the CLI from opening a sign-in browser.
///
/// A signed-out CLI prints a login URL and waits for the browser round trip,
/// which would hang a background refresh and pop a window on the user's screen.
struct OpenerGuard {
    directory: PathBuf,
}

impl OpenerGuard {
    fn install() -> Option<Self> {
        let directory = tempfile::Builder::new()
            .prefix("quotagauge-agy-")
            .tempdir()
            .ok()?;
        let directory = directory.keep();
        for name in ["open", "xdg-open"] {
            let stub = directory.join(name);
            if std::fs::write(&stub, "#!/bin/sh\nexit 1\n").is_err() {
                continue;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&stub, std::fs::Permissions::from_mode(0o700));
            }
        }
        Some(Self { directory })
    }

    /// The PATH the child sees, with the stubs in front.
    fn path_with(&self, command: &std::process::Command) -> String {
        let inherited = command
            .get_envs()
            .find(|(key, _)| *key == std::ffi::OsStr::new("PATH"))
            .and_then(|(_, value)| value.map(|value| value.to_string_lossy().into_owned()))
            .or_else(|| std::env::var("PATH").ok())
            .unwrap_or_default();
        format!("{}:{}", self.directory.display(), inherited)
    }
}

impl Drop for OpenerGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}

/// The CLI prints the sign-in problem on stdout or stderr depending on the failure.
fn is_sign_in_error(text: &str) -> bool {
    let lowered = text.to_ascii_lowercase();
    lowered.contains("authentication required")
        || lowered.contains("authentication failed")
        || lowered.contains("not signed in")
        || lowered.contains("please log in")
}

/// Locates the Antigravity CLI. The CLI is installed outside the PATH of a
/// non-interactive shell on some machines, so the usual install locations are
/// checked as well.
pub(crate) fn command_path() -> Option<PathBuf> {
    if let Ok(path) = std::env::var("PATH") {
        for directory in path.split(':').filter(|entry| !entry.is_empty()) {
            let candidate = Path::new(directory).join(executable_name());
            if is_executable(&candidate) {
                return Some(candidate);
            }
        }
    }
    home_candidates()
        .into_iter()
        .map(|candidate| candidate.join(executable_name()))
        .find(|candidate| is_executable(candidate))
}

fn executable_name() -> &'static str {
    if cfg!(windows) {
        "agy.exe"
    } else {
        "agy"
    }
}

fn home_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            let home = PathBuf::from(home);
            candidates.push(home.join(".local").join("bin"));
            candidates.push(home.join(".gemini").join("bin"));
        }
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin"));
    candidates.push(PathBuf::from("/usr/local/bin"));
    candidates.push(PathBuf::from("/usr/bin"));
    candidates
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use super::{command_path, is_sign_in_error, quota_summary_at, CliQuota};

    #[test]
    fn a_signed_out_cli_is_reported_as_signed_out() {
        assert!(is_sign_in_error(
            "Error: authentication required. Run agy to log in"
        ));
        assert!(is_sign_in_error("authentication failed or timed out"));
        assert!(is_sign_in_error("You are not signed in"));
        assert!(!is_sign_in_error("some other failure"));
    }

    #[cfg(unix)]
    #[test]
    fn a_signed_out_cli_maps_to_signed_out() {
        let script = tempdir();
        let path = script.join("agy");
        std::fs::write(
            &path,
            "#!/bin/sh\necho 'Error: authentication required. Run agy to log in' >&2\nexit 1\n",
        )
        .expect("write stub");
        make_executable(&path);
        assert!(matches!(quota_summary_at(&path), CliQuota::SignedOut));
    }

    #[cfg(unix)]
    #[test]
    fn a_cli_quota_report_maps_to_quotas() {
        let script = tempdir();
        let path = script.join("agy");
        std::fs::write(
            &path,
            r#"#!/bin/sh
cat <<'JSON'
{"command":{"name":"/quota","data":{"groups":[{"buckets":[
{"bucketId":"gemini-5h","remainingFraction":0.617028,"resetTime":"2026-12-02T15:28:26Z"},
{"bucketId":"gemini-weekly","remainingFraction":0.64855975,"resetTime":"2026-12-08T10:48:06Z"}]}]}}}
JSON
"#,
        )
        .expect("write stub");
        make_executable(&path);
        match quota_summary_at(&path) {
            CliQuota::Quotas(quotas) => {
                assert_eq!(quotas.len(), 2);
                assert_eq!(quotas[0].id, "geminiPro");
                assert_eq!(quotas[0].used_percent, 38.0);
                assert_eq!(quotas[1].id, "geminiWeekly");
                assert_eq!(quotas[1].used_percent, 35.0);
            }
            other => panic!("expected quotas, got {other:?}"),
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_cli_that_answers_nothing_is_unavailable() {
        let script = tempdir();
        let path = script.join("agy");
        std::fs::write(&path, "#!/bin/sh\necho 'not json'\n").expect("write stub");
        make_executable(&path);
        assert!(matches!(quota_summary_at(&path), CliQuota::Unavailable));
    }

    #[test]
    fn a_cli_that_cannot_start_is_unavailable() {
        let missing = Path::new("/nonexistent/agy-binary");
        assert!(matches!(quota_summary_at(missing), CliQuota::Unavailable));
    }

    #[test]
    fn the_command_path_is_resolved_when_the_cli_exists() {
        // The lookup must not panic and must return a file path when it finds one.
        if let Some(path) = command_path() {
            assert!(path.is_absolute());
            assert!(path.is_file());
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_opener_guard_blocks_the_sign_in_browser() {
        use std::os::unix::fs::PermissionsExt;

        let guard = super::OpenerGuard::install().expect("guard");
        let stub = guard.directory.join("open");
        assert!(stub.is_file());
        let mode = std::fs::metadata(&stub)
            .expect("metadata")
            .permissions()
            .mode();
        assert_eq!(mode & 0o100, 0o100, "the stub must be executable");
        let output = std::process::Command::new(&stub).output();
        assert!(output.is_ok());
        assert_eq!(output.expect("run").status.code(), Some(1));
    }

    #[cfg(unix)]
    fn make_executable(path: &Path) {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = std::fs::metadata(path).expect("metadata").permissions();
        permissions.set_mode(0o755);
        std::fs::set_permissions(path, permissions).expect("set permissions");
    }

    #[cfg(unix)]
    fn tempdir() -> PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let unique = COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "quotagauge-agy-cli-{}-{unique}",
            std::process::id()
        ));
        std::fs::create_dir_all(&path).expect("temp dir");
        path
    }
}
