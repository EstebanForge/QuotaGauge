use std::{
    ffi::OsStr,
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    time::Duration,
};

use chrono::{DateTime, Utc};
use serde_json::Value;
use zeroize::Zeroizing;

use super::FireworksError;

const NEXUS_KEY_EXPORT_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_IDENTITY_FILE_BYTES: u64 = 64 * 1024;
const MIN_KEY_BYTES: usize = 16;
const MAX_KEY_BYTES: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NexusIdentity {
    pub account_id: String,
    pub user_id: String,
    pub expires_at: Option<DateTime<Utc>>,
}

impl NexusIdentity {
    pub fn is_expired(&self, now: DateTime<Utc>) -> bool {
        self.expires_at.is_some_and(|expires_at| expires_at <= now)
    }
}

pub(crate) fn command_path() -> Option<PathBuf> {
    find_on_path(std::env::var_os("PATH").as_deref()).or_else(|| {
        home_candidates()
            .into_iter()
            .find_map(|directory| find_in_directory(&directory))
    })
}

fn find_on_path(path: Option<&OsStr>) -> Option<PathBuf> {
    let path = path?;
    std::env::split_paths(path).find_map(|directory| find_in_directory(&directory))
}

fn find_in_directory(directory: &Path) -> Option<PathBuf> {
    executable_names()
        .iter()
        .map(|name| directory.join(name))
        .find(|candidate| is_executable(candidate))
}

fn executable_names() -> &'static [&'static str] {
    if cfg!(windows) {
        &["nexus.cmd", "nexus.exe"]
    } else {
        &["nexus"]
    }
}

fn home_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(home) = crate::paths::home_directory() {
        candidates.push(home.join(".local").join("bin"));
    }
    #[cfg(target_os = "macos")]
    {
        candidates.push(PathBuf::from("/opt/homebrew/bin"));
    }
    #[cfg(unix)]
    {
        candidates.push(PathBuf::from("/usr/local/bin"));
        candidates.push(PathBuf::from("/usr/bin"));
    }
    candidates
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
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

pub(crate) fn export_stored_key() -> Result<Zeroizing<String>, FireworksError> {
    let Some(path) = command_path() else {
        return Err(FireworksError::CliNotInstalled);
    };
    export_stored_key_at(&path)
}

pub(crate) fn export_stored_key_at(path: &Path) -> Result<Zeroizing<String>, FireworksError> {
    export_stored_key_at_with_timeout(path, NEXUS_KEY_EXPORT_TIMEOUT)
}

fn export_stored_key_at_with_timeout(
    path: &Path,
    timeout: Duration,
) -> Result<Zeroizing<String>, FireworksError> {
    let mut command = key_export_command(path);
    let output = match crate::child_process::output_with_timeout(&mut command, timeout) {
        Ok(output) => output,
        Err(error) if error.kind() == io::ErrorKind::TimedOut => {
            return Err(FireworksError::CliTimedOut)
        }
        Err(_) => return Err(FireworksError::CliUnavailable),
    };
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr[..output.stderr.len().min(4096)])
            .to_ascii_lowercase();
        if stderr.contains("keychain")
            || stderr.contains("keyring")
            || stderr.contains("secret service")
        {
            return Err(FireworksError::KeychainDenied);
        }
        return Err(FireworksError::SignInRequired);
    }
    let stdout = Zeroizing::new(output.stdout);
    let text = std::str::from_utf8(&stdout).map_err(|_| FireworksError::KeyOutputInvalid)?;
    let key = text.trim();
    if key.len() < MIN_KEY_BYTES
        || key.len() > MAX_KEY_BYTES
        || !key.bytes().all(|byte| byte.is_ascii_graphic())
    {
        return Err(FireworksError::KeyOutputInvalid);
    }
    Ok(Zeroizing::new(key.to_owned()))
}

fn key_export_command(path: &Path) -> std::process::Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let extension = path.extension().and_then(OsStr::to_str).unwrap_or_default();
        if extension.eq_ignore_ascii_case("cmd") || extension.eq_ignore_ascii_case("bat") {
            let mut command = crate::child_process::background_command("cmd.exe");
            command.arg("/C");
            command.raw_arg(format!("\"{}\" key export --stored-only", path.display()));
            return command;
        }
    }
    let mut command = crate::child_process::background_command(path);
    command.args(["key", "export", "--stored-only"]);
    command
}

pub(crate) fn identity() -> Result<NexusIdentity, FireworksError> {
    let home = crate::paths::home_directory().ok_or(FireworksError::IdentityUnreadable)?;
    read_identity_at(&home.join(".nexus").join("minted-key.json"))
}

fn read_identity_at(path: &Path) -> Result<NexusIdentity, FireworksError> {
    let file = fs::File::open(path).map_err(|_| FireworksError::IdentityUnreadable)?;
    let metadata = file
        .metadata()
        .map_err(|_| FireworksError::IdentityUnreadable)?;
    if !metadata.is_file() || metadata.len() > MAX_IDENTITY_FILE_BYTES {
        return Err(FireworksError::IdentityUnreadable);
    }
    let mut content = Zeroizing::new(String::with_capacity(metadata.len() as usize));
    file.take(MAX_IDENTITY_FILE_BYTES + 1)
        .read_to_string(&mut content)
        .map_err(|_| FireworksError::IdentityUnreadable)?;
    if content.len() as u64 > MAX_IDENTITY_FILE_BYTES {
        return Err(FireworksError::IdentityUnreadable);
    }
    let value =
        serde_json::from_str::<Value>(&content).map_err(|_| FireworksError::IdentityUnreadable)?;
    let user_name = value
        .get("userName")
        .and_then(Value::as_str)
        .ok_or(FireworksError::IdentityUnreadable)?;
    let mut identity = parse_user_name(user_name).ok_or(FireworksError::IdentityUnreadable)?;
    identity.expires_at = value
        .get("expiresAt")
        .and_then(Value::as_str)
        .and_then(|text| DateTime::parse_from_rfc3339(text.trim()).ok())
        .map(|time| time.with_timezone(&Utc));
    Ok(identity)
}

fn parse_user_name(user_name: &str) -> Option<NexusIdentity> {
    let mut parts = user_name.trim().split('/');
    if parts.next()? != "accounts" {
        return None;
    }
    let account_id = parts.next()?;
    if parts.next()? != "users" {
        return None;
    }
    let user_id = parts.next()?;
    if parts.next().is_some() {
        return None;
    }
    if !valid_resource_segment(account_id) || !valid_resource_segment(user_id) {
        return None;
    }
    Some(NexusIdentity {
        account_id: account_id.to_owned(),
        user_id: user_id.to_owned(),
        expires_at: None,
    })
}

fn valid_resource_segment(segment: &str) -> bool {
    !segment.is_empty()
        && segment != "."
        && segment != ".."
        && segment
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'@'))
}

#[cfg(test)]
mod tests {
    use std::{
        path::{Path, PathBuf},
        sync::atomic::{AtomicU32, Ordering},
        time::Duration,
    };

    use chrono::{DateTime, Utc};

    use super::{
        export_stored_key_at, export_stored_key_at_with_timeout, find_on_path, parse_user_name,
        read_identity_at, NexusIdentity,
    };
    use crate::providers::fireworks::FireworksError;

    const TEST_KEY: &str = "fw_test_key_0123456789";

    #[test]
    fn parses_the_minted_user_resource_name() {
        assert_eq!(
            parse_user_name("accounts/estebanforge/users/estebanforge"),
            Some(NexusIdentity {
                account_id: "estebanforge".into(),
                user_id: "estebanforge".into(),
                expires_at: None,
            })
        );
    }

    #[test]
    fn rejects_malformed_or_traversing_resource_names() {
        for value in [
            "",
            "accounts/estebanforge",
            "accounts/estebanforge/users",
            "accounts/estebanforge/users/estebanforge/extra",
            "accounts/../users/estebanforge",
            "accounts/estebanforge/users/..",
            "users/estebanforge/accounts/estebanforge",
        ] {
            assert!(parse_user_name(value).is_none(), "should reject {value:?}");
        }
    }

    #[test]
    fn reads_the_user_name_from_the_minted_key_file() {
        let directory = tempdir();
        let path = directory.join("minted-key.json");
        std::fs::write(
            &path,
            r#"{"keyId":"key_1","userName":"accounts/acme/users/ana","expiresAt":"2026-12-28T13:17:09.399Z"}"#,
        )
        .expect("write identity");
        let identity = read_identity_at(&path).unwrap();
        assert_eq!(identity.account_id, "acme");
        assert_eq!(identity.user_id, "ana");
        assert_eq!(
            identity.expires_at,
            Some(
                DateTime::parse_from_rfc3339("2026-12-28T13:17:09.399Z")
                    .unwrap()
                    .with_timezone(&Utc)
            )
        );
    }

    #[test]
    fn detects_an_expired_identity() {
        let now = DateTime::parse_from_rfc3339("2026-12-21T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let expired = NexusIdentity {
            account_id: "acme".into(),
            user_id: "ana".into(),
            expires_at: Some(
                DateTime::parse_from_rfc3339("2026-12-20T12:00:00Z")
                    .unwrap()
                    .with_timezone(&Utc),
            ),
        };
        let active = NexusIdentity {
            expires_at: Some(
                DateTime::parse_from_rfc3339("2026-12-22T12:00:00Z")
                    .unwrap()
                    .with_timezone(&Utc),
            ),
            ..expired.clone()
        };
        let unknown = NexusIdentity {
            expires_at: None,
            ..expired.clone()
        };
        assert!(expired.is_expired(now));
        assert!(!active.is_expired(now));
        assert!(!unknown.is_expired(now));
    }

    #[test]
    fn missing_or_malformed_identity_fails_closed() {
        let directory = tempdir();
        assert_eq!(
            read_identity_at(&directory.join("missing.json")).unwrap_err(),
            FireworksError::IdentityUnreadable
        );
        let path = directory.join("bad.json");
        std::fs::write(&path, r#"{"userName":"nope"}"#).expect("write bad identity");
        assert_eq!(
            read_identity_at(&path).unwrap_err(),
            FireworksError::IdentityUnreadable
        );
    }

    #[cfg(unix)]
    #[test]
    fn exports_the_stored_key_from_the_nexus_cli() {
        let path = stub_cli(&format!("#!/bin/sh\nprintf '{TEST_KEY}'\n"));
        assert_eq!(export_stored_key_at(&path).unwrap().as_str(), TEST_KEY);
    }

    #[cfg(unix)]
    #[test]
    fn a_failing_key_export_maps_to_sign_in_required() {
        let path = stub_cli("#!/bin/sh\necho 'not signed in' >&2\nexit 1\n");
        assert_eq!(
            export_stored_key_at(&path).unwrap_err(),
            FireworksError::SignInRequired
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_keychain_error_maps_to_keychain_denied() {
        let path = stub_cli(
            "#!/bin/sh\necho 'macOS Keychain access was denied or timed out.' >&2\nexit 1\n",
        );
        assert_eq!(
            export_stored_key_at(&path).unwrap_err(),
            FireworksError::KeychainDenied
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_multi_line_key_export_is_rejected() {
        let path = stub_cli("#!/bin/sh\nprintf 'warning\\nfw_test_key_0123456789\\n'\n");
        assert_eq!(
            export_stored_key_at(&path).unwrap_err(),
            FireworksError::KeyOutputInvalid
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_timed_out_key_export_is_reported() {
        let path = stub_cli("#!/bin/sh\nsleep 2\n");
        assert_eq!(
            export_stored_key_at_with_timeout(&path, Duration::from_millis(100)).unwrap_err(),
            FireworksError::CliTimedOut
        );
    }

    #[test]
    fn a_missing_cli_path_is_not_executable() {
        assert_eq!(
            export_stored_key_at(Path::new("/nonexistent/nexus-binary")).unwrap_err(),
            FireworksError::CliUnavailable
        );
    }

    #[cfg(unix)]
    #[test]
    fn finds_the_nexus_launcher_on_path() {
        let path = stub_cli("#!/bin/sh\nexit 0\n");
        let directory = path.parent().expect("stub directory");
        let other = tempdir();
        let path_value =
            std::env::join_paths([other.as_os_str(), directory.as_os_str()]).expect("join paths");
        assert_eq!(find_on_path(Some(path_value.as_os_str())), Some(path));
    }

    #[cfg(unix)]
    fn stub_cli(script: &str) -> PathBuf {
        use std::{
            io::Write,
            process::{Command, Stdio},
        };

        let directory = tempdir();
        let path = directory.join("nexus");
        // Write the script from a child process so this test never holds a
        // writable fd that a parallel test's fork could inherit (ETXTBSY).
        let mut writer = Command::new("/bin/sh")
            .args(["-c", "cat > \"$1\" && chmod 755 \"$1\"", "sh"])
            .arg(&path)
            .stdin(Stdio::piped())
            .spawn()
            .expect("spawn stub writer");
        writer
            .stdin
            .take()
            .expect("stub writer stdin")
            .write_all(script.as_bytes())
            .expect("write stub script");
        assert!(writer.wait().expect("wait stub writer").success());
        path
    }

    fn tempdir() -> PathBuf {
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let unique = COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "quotagauge-fireworks-{}-{unique}",
            std::process::id()
        ));
        std::fs::create_dir_all(&path).expect("temp dir");
        path
    }
}
