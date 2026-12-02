#[cfg(any(test, target_os = "linux"))]
use std::collections::HashSet;
use std::fs;
use std::time::Duration;

use crate::child_process::{background_command, output_with_timeout};

const DISCOVERY_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone)]
pub struct LanguageServer {
    pub csrf: String,
    pub ports: Vec<u16>,
    pub extension_port: Option<u16>,
    pub origin: RuntimeOrigin,
}

/// Which product a local runtime belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuntimeOrigin {
    /// A runtime started by the Antigravity app itself.
    AntigravityApp,
    /// Any other hub runtime on this machine, such as the one the Gemini family
    /// of apps starts.
    Other,
}

#[derive(Clone, Copy)]
struct DiscoveryOptions {
    process_name: &'static str,
    markers: &'static [&'static str],
    csrf_flag: Option<&'static str>,
    port_flag: Option<&'static str>,
}

const DISCOVERY_OPTIONS: [DiscoveryOptions; 2] = [
    DiscoveryOptions {
        process_name: "language_server",
        markers: &["antigravity", "antigravity-ide"],
        csrf_flag: Some("--csrf_token"),
        port_flag: Some("--extension_server_port"),
    },
    DiscoveryOptions {
        process_name: "agy",
        markers: &[],
        csrf_flag: None,
        port_flag: None,
    },
];

#[cfg(any(test, not(target_os = "windows")))]
#[derive(Debug, Clone, PartialEq, Eq)]
struct ProcessCandidate {
    pid: String,
    command: String,
    rank: u8,
    ports: Vec<u16>,
}

/// Every local runtime that can answer a quota question, most preferred first.
///
/// The Antigravity runtime comes first because it reports the account the app is
/// signed in to; other hub runtimes follow.
pub fn discover_all() -> Vec<LanguageServer> {
    let processes = process_list();
    let mut servers = Vec::new();
    if let Some(home) = hub_home_dir() {
        servers.extend(hub_file_servers(&home, &processes));
    }
    servers.extend(legacy_servers(&processes));
    servers.sort_by_key(|server| match server.origin {
        RuntimeOrigin::AntigravityApp => 0,
        RuntimeOrigin::Other => 1,
    });
    servers
}

fn process_list() -> Vec<ProcessEntry> {
    #[cfg(target_os = "windows")]
    {
        windows_processes()
    }
    #[cfg(not(target_os = "windows"))]
    {
        unix_processes()
    }
}

/// The product a runtime belongs to, read from the path of its executable.
fn origin_for_command(command: &str) -> RuntimeOrigin {
    let normalized = command.replace('\\', "/");
    if normalized.contains("/Antigravity") {
        RuntimeOrigin::AntigravityApp
    } else {
        RuntimeOrigin::Other
    }
}

fn origin_for_pid(pid: &str, processes: &[ProcessEntry]) -> RuntimeOrigin {
    processes
        .iter()
        .find(|entry| entry.pid == pid)
        .map(|entry| origin_for_command(&entry.command))
        .unwrap_or(RuntimeOrigin::Other)
}

fn hub_home_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    let raw = std::env::var_os("USERPROFILE");
    #[cfg(not(target_os = "windows"))]
    let raw = std::env::var_os("HOME");
    raw.map(std::path::PathBuf::from)
        .filter(|home| !home.as_os_str().is_empty())
}

fn hub_file_servers(home: &std::path::Path, processes: &[ProcessEntry]) -> Vec<LanguageServer> {
    // LS 2.37.0 stopped passing --csrf_token on argv and now publishes ports and the
    // token in daemon descriptors under ~/.gemini/antigravity/daemon/.
    let mut descriptors = fs::read_dir(home.join(".gemini/antigravity/daemon"))
        .ok()
        .map(|entries| {
            entries
                .filter_map(|entry| entry.ok())
                .filter(|entry| {
                    let name = entry.file_name();
                    let name = name.to_string_lossy();
                    name.starts_with("hub_") && name.ends_with(".json")
                })
                .filter_map(|entry| {
                    let modified = entry.metadata().ok()?.modified().ok()?;
                    Some((modified, entry.path()))
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    descriptors.sort_by_key(|entry| std::cmp::Reverse(entry.0));
    descriptors
        .into_iter()
        .filter_map(|(_, path)| {
            let text = fs::read_to_string(path).ok()?;
            let (pid, server) = hub_server_from_json(&text)?;
            Some(LanguageServer {
                origin: origin_for_pid(&pid, processes),
                ..server
            })
        })
        .collect()
}

/// Returns the process id of the runtime and the server it describes.
fn hub_server_from_json(text: &str) -> Option<(String, LanguageServer)> {
    let value = serde_json::from_str::<serde_json::Value>(text).ok()?;
    let csrf = value.get("csrfToken")?.as_str()?.trim();
    if csrf.is_empty() {
        return None;
    }
    let pid = value
        .get("pid")
        .map(|pid| match pid {
            serde_json::Value::String(text) => text.clone(),
            other => other.to_string(),
        })
        .unwrap_or_default();
    let mut ports = ["httpsPort", "httpPort"]
        .into_iter()
        .filter_map(|key| {
            value
                .get(key)?
                .as_u64()
                .and_then(|port| u16::try_from(port).ok())
        })
        .filter(|port| *port > 0)
        .collect::<Vec<_>>();
    ports.sort_unstable();
    ports.dedup();
    (!ports.is_empty()).then_some((
        pid,
        LanguageServer {
            csrf: csrf.to_owned(),
            ports,
            extension_port: None,
            origin: RuntimeOrigin::Other,
        },
    ))
}

#[cfg(target_os = "windows")]
fn windows_processes() -> Vec<ProcessEntry> {
    let script = r#"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
$netstat = @(& "$env:SystemRoot\System32\netstat.exe" -ano -p TCP 2>$null)
$items = Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'language_server|^agy(\.exe)?$' } | ForEach-Object {
    $pidValue = $_.ProcessId
    $ports = @(Get-NetTCPConnection -OwningProcess $pidValue -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort -Unique)
    if ($ports.Count -eq 0) {
        $ports = @($netstat | ForEach-Object {
            $fields = @($_ -split '\s+' | Where-Object { $_ })
            if ($fields.Count -ge 5 -and $fields[3] -eq 'LISTENING' -and $fields[4] -eq "$pidValue" -and $fields[1] -match ':(\d+)$') {
                [int]$Matches[1]
            }
        })
    }
    [pscustomobject]@{ pid=$pidValue; command=$_.CommandLine; ports=@($ports) }
}
ConvertTo-Json -InputObject @($items) -Compress -Depth 4
"#;
    let output = output_with_timeout(
        background_command("powershell").args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            script,
        ]),
        DISCOVERY_TIMEOUT,
    )
    .ok();
    let Some(output) = output else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    let Some(values) = parse_windows_processes(&output.stdout) else {
        return Vec::new();
    };
    values
        .iter()
        .filter_map(|value| {
            Some(ProcessEntry {
                pid: value.get("pid")?.as_u64()?.to_string(),
                command: value.get("command")?.as_str()?.to_owned(),
                ports: value
                    .get("ports")?
                    .as_array()?
                    .iter()
                    .filter_map(|port| port.as_u64().and_then(|port| u16::try_from(port).ok()))
                    .filter(|port| *port > 0)
                    .collect(),
            })
        })
        .collect()
}

/// A running process that can host a language server.
#[derive(Debug, Clone)]
struct ProcessEntry {
    pid: String,
    command: String,
    ports: Vec<u16>,
}

#[cfg(not(target_os = "windows"))]
fn unix_processes() -> Vec<ProcessEntry> {
    #[cfg(target_os = "macos")]
    let ps_program = "/bin/ps";
    #[cfg(not(target_os = "macos"))]
    let ps_program = "ps";
    let output = output_with_timeout(
        background_command(ps_program).args(["-ax", "-o", "pid=,command="]),
        DISCOVERY_TIMEOUT,
    )
    .ok();
    let Some(output) = output else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    let Ok(text) = String::from_utf8(output.stdout) else {
        return Vec::new();
    };
    parse_process_list(&text)
}

#[cfg(any(test, not(target_os = "windows")))]
fn parse_process_list(text: &str) -> Vec<ProcessEntry> {
    text.lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            let split = trimmed.find(char::is_whitespace)?;
            let pid = trimmed[..split].parse::<u32>().ok()?.to_string();
            Some(ProcessEntry {
                pid,
                command: trimmed[split..].trim().to_owned(),
                ports: Vec::new(),
            })
        })
        .collect()
}

/// Runtimes that still pass their token and port on the command line.
fn legacy_servers(processes: &[ProcessEntry]) -> Vec<LanguageServer> {
    let mut servers = Vec::new();
    for options in DISCOVERY_OPTIONS {
        for candidate in ranked_candidates(processes, options) {
            let mut ports = candidate.ports.clone();
            if ports.is_empty() {
                ports = listening_ports(&candidate.pid);
            }
            if let Some(mut server) =
                server_from_command(&candidate.command, ports, options, &candidate.pid)
            {
                server.origin = origin_for_command(&candidate.command);
                servers.push(server);
                break;
            }
        }
    }
    servers
}

#[cfg(any(test, target_os = "windows"))]
fn parse_windows_processes(bytes: &[u8]) -> Option<Vec<serde_json::Value>> {
    match serde_json::from_slice(bytes).ok()? {
        serde_json::Value::Array(values) => Some(values),
        value @ serde_json::Value::Object(_) => Some(vec![value]),
        serde_json::Value::Null => Some(Vec::new()),
        _ => None,
    }
}

#[cfg(any(test, target_os = "windows"))]
fn language_server_from_processes(values: Vec<serde_json::Value>) -> Option<LanguageServer> {
    for options in DISCOVERY_OPTIONS {
        let mut candidates = values
            .iter()
            .filter_map(|value| {
                let command = value.get("command")?.as_str()?;
                let rank = marker_rank(command, options)?;
                let mut ports = value
                    .get("ports")?
                    .as_array()?
                    .iter()
                    .filter_map(|port| port.as_u64().and_then(|port| u16::try_from(port).ok()))
                    .filter(|port| *port > 0)
                    .collect::<Vec<_>>();
                ports.sort_unstable();
                ports.dedup();
                Some((rank, command, ports))
            })
            .collect::<Vec<_>>();
        candidates.sort_by_key(|(rank, _, _)| *rank);
        for (_, command, ports) in candidates {
            if let Some(server) = server_from_command(command, ports, options, "") {
                return Some(server);
            }
        }
    }
    None
}

#[cfg(any(test, not(target_os = "windows")))]
fn ranked_candidates(
    processes: &[ProcessEntry],
    options: DiscoveryOptions,
) -> Vec<ProcessCandidate> {
    let mut candidates = processes
        .iter()
        .filter_map(|entry| {
            let rank = marker_rank(&entry.command, options)?;
            Some(ProcessCandidate {
                pid: entry.pid.clone(),
                command: entry.command.clone(),
                rank,
                ports: entry.ports.clone(),
            })
        })
        .collect::<Vec<_>>();
    candidates.sort_by_key(|candidate| candidate.rank);
    candidates
}

const CSRF_ENV_VAR: &str = "ANTIGRAVITY_CSRF_TOKEN";

fn server_from_command(
    command: &str,
    mut ports: Vec<u16>,
    options: DiscoveryOptions,
    pid: &str,
) -> Option<LanguageServer> {
    // agy 1.2.2+ rejects tokenless local requests, so probing its ports without a token only adds
    // unauthenticated requests to whatever else listens there; skip such candidates instead.
    let csrf = match options.csrf_flag {
        Some(flag) => extract_flag(command, flag)?,
        None => resolve_csrf(command, pid)?,
    };
    let extension_port = options
        .port_flag
        .and_then(|flag| extract_flag(command, flag))
        .and_then(|value| value.parse::<u16>().ok())
        .filter(|port| *port > 0);
    ports.sort_unstable();
    ports.dedup();
    (!ports.is_empty() || extension_port.is_some()).then_some(LanguageServer {
        csrf,
        ports,
        extension_port,
        origin: RuntimeOrigin::Other,
    })
}

fn resolve_csrf(command: &str, pid: &str) -> Option<String> {
    if let Some(token) = extract_flag(command, "--csrf_token") {
        return Some(token);
    }
    env_csrf_token(pid)
}

#[cfg(target_os = "linux")]
fn env_csrf_token(pid: &str) -> Option<String> {
    if pid.is_empty() {
        return None;
    }
    let raw = std::fs::read_to_string(format!("/proc/{pid}/environ")).ok()?;
    extract_env_token(&raw.replace('\0', "\n"))
}

#[cfg(target_os = "macos")]
fn env_csrf_token(pid: &str) -> Option<String> {
    if pid.is_empty() {
        return None;
    }
    // -E prints each process's environment; scope the token to the discovered
    // language-server pid instead of the first match anywhere on the system.
    let output = output_with_timeout(
        background_command("/bin/ps").args(["-ax", "-E", "-o", "pid=,command="]),
        DISCOVERY_TIMEOUT,
    )
    .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8(output.stdout).ok()?;
    for line in text.lines() {
        let line = line.trim_start();
        let Some(rest) = line.strip_prefix(pid) else {
            continue;
        };
        // The pid must be followed by whitespace so pid 12 does not match 123.
        if !rest.starts_with(|character: char| character.is_whitespace()) {
            continue;
        }
        if let Some(token) = extract_env_token(rest) {
            return Some(token);
        }
    }
    None
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn env_csrf_token(_pid: &str) -> Option<String> {
    None
}

fn extract_env_token(text: &str) -> Option<String> {
    let pattern = format!("{CSRF_ENV_VAR}=");
    for line in text.lines() {
        let Some(start) = line.find(&*pattern) else {
            continue;
        };
        let rest = &line[start + pattern.len()..];
        let token: String = rest
            .chars()
            .take_while(|char| !matches!(char, ' ' | '\t' | '\n'))
            .filter(|char| !matches!(char, '"' | '\''))
            .collect();
        if !token.is_empty() {
            return Some(token);
        }
    }
    None
}

fn marker_rank(command: &str, options: DiscoveryOptions) -> Option<u8> {
    if !command_matches_process(command, options.process_name) {
        return None;
    }
    if options.markers.is_empty() {
        return Some(0);
    }
    let ide_name = extract_flag(command, "--ide_name").map(|value| value.to_ascii_lowercase());
    let override_ide_name =
        extract_flag(command, "--override_ide_name").map(|value| value.to_ascii_lowercase());
    let app_data = extract_flag(command, "--app_data_dir").map(|value| value.to_ascii_lowercase());
    if ide_name.is_some() || override_ide_name.is_some() || app_data.is_some() {
        return options
            .markers
            .iter()
            .any(|marker| {
                [
                    ide_name.as_deref(),
                    override_ide_name.as_deref(),
                    app_data.as_deref(),
                ]
                .into_iter()
                .flatten()
                .any(|value| value == *marker)
            })
            .then_some(0);
    }
    let normalized = command.replace('\\', "/").to_ascii_lowercase();
    options
        .markers
        .iter()
        .any(|marker| normalized.contains(&format!("/{marker}/")))
        .then_some(1)
}

fn argv0(command: &str) -> &str {
    let trimmed = command.trim_start();
    let Some(quote @ ('\'' | '"')) = trimmed.chars().next() else {
        return trimmed.split_whitespace().next().unwrap_or_default();
    };
    let rest = &trimmed[quote.len_utf8()..];
    rest.find(quote)
        .map(|end| &rest[..end])
        .unwrap_or_else(|| trimmed.split_whitespace().next().unwrap_or_default())
}

fn command_matches_process(command: &str, process_name: &str) -> bool {
    if process_name.is_empty() {
        return false;
    }
    let executable = argv0(command)
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let executable = executable.strip_suffix(".exe").unwrap_or(&executable);
    let process_name = process_name.to_ascii_lowercase();
    if executable == process_name {
        return true;
    }
    let command = command.to_ascii_lowercase();
    if process_name.len() >= 8 {
        executable.starts_with(&format!("{process_name}_")) || command.contains(&process_name)
    } else {
        let normalized = command.replace('\\', "/");
        normalized.ends_with(&format!("/{process_name}"))
            || normalized.contains(&format!("/{process_name} "))
            || normalized.contains(&format!("/{process_name}\t"))
    }
}

fn extract_flag(command: &str, flag: &str) -> Option<String> {
    let parts = command.split_whitespace().collect::<Vec<_>>();
    for (index, part) in parts.iter().enumerate() {
        if *part == flag {
            return parts.get(index + 1).map(|value| (*value).to_owned());
        }
        if let Some(value) = part.strip_prefix(&format!("{flag}=")) {
            return Some(value.to_owned());
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn listening_ports(pid: &str) -> Vec<u16> {
    let ports = proc_listening_ports(pid);
    if ports.is_empty() {
        lsof_ports(pid)
    } else {
        ports
    }
}

#[cfg(all(not(target_os = "windows"), not(target_os = "linux")))]
fn listening_ports(pid: &str) -> Vec<u16> {
    lsof_ports(pid)
}

#[cfg(not(target_os = "windows"))]
fn lsof_ports(pid: &str) -> Vec<u16> {
    #[cfg(target_os = "macos")]
    let programs = ["/usr/sbin/lsof", "/usr/bin/lsof", "lsof"];
    #[cfg(not(target_os = "macos"))]
    let programs = ["/usr/bin/lsof", "/usr/sbin/lsof", "lsof"];
    for program in programs {
        let Some(output) = output_with_timeout(
            background_command(program).args(["-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-p", pid]),
            DISCOVERY_TIMEOUT,
        )
        .ok()
        .filter(|output| output.status.success()) else {
            continue;
        };
        let Some(output) = String::from_utf8(output.stdout).ok() else {
            continue;
        };
        return parse_lsof_ports(&output);
    }
    Vec::new()
}

#[cfg(target_os = "linux")]
fn proc_listening_ports(pid: &str) -> Vec<u16> {
    if pid.is_empty() || !pid.bytes().all(|byte| byte.is_ascii_digit()) {
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(format!("/proc/{pid}/fd")) else {
        return Vec::new();
    };
    let socket_ids = entries
        .filter_map(Result::ok)
        .filter_map(|entry| std::fs::read_link(entry.path()).ok())
        .filter_map(|target| {
            let target = target.to_string_lossy();
            target
                .strip_prefix("socket:[")
                .and_then(|value| value.strip_suffix(']'))
                .map(str::to_owned)
        })
        .collect::<HashSet<_>>();
    let mut ports = ["tcp", "tcp6"]
        .into_iter()
        .filter_map(|table| std::fs::read_to_string(format!("/proc/{pid}/net/{table}")).ok())
        .flat_map(|table| parse_proc_net_ports(&table, &socket_ids))
        .collect::<Vec<_>>();
    ports.sort_unstable();
    ports.dedup();
    ports
}

#[cfg(any(test, target_os = "linux"))]
fn parse_proc_net_ports(output: &str, socket_ids: &HashSet<String>) -> Vec<u16> {
    let mut ports = output
        .lines()
        .skip(1)
        .filter_map(|line| {
            let fields = line.split_whitespace().collect::<Vec<_>>();
            if fields.get(3).copied() != Some("0A")
                || !fields
                    .get(9)
                    .is_some_and(|inode| socket_ids.contains(*inode))
            {
                return None;
            }
            let port = fields.get(1)?.rsplit_once(':')?.1;
            u16::from_str_radix(port, 16).ok().filter(|port| *port > 0)
        })
        .collect::<Vec<_>>();
    ports.sort_unstable();
    ports.dedup();
    ports
}

#[cfg(any(test, not(target_os = "windows")))]
fn parse_lsof_ports(output: &str) -> Vec<u16> {
    let mut ports = output
        .lines()
        .filter(|line| line.contains("LISTEN"))
        .filter_map(|line| {
            line.split_whitespace().rev().find_map(|part| {
                let value = part.rsplit_once(':')?.1.trim_end_matches("(LISTEN)");
                value.parse().ok().filter(|port| *port > 0)
            })
        })
        .collect::<Vec<_>>();
    ports.sort_unstable();
    ports.dedup();
    ports
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::fs::{self, File, FileTimes};
    use std::io::{Read as _, Write as _};
    use std::net::TcpListener;
    use std::path::Path;
    use std::thread;
    use std::time::{Duration, UNIX_EPOCH};

    use tempfile::tempdir;

    use crate::providers::antigravity::client::AntigravityClient;
    use crate::providers::antigravity::mapper::parse_quota_summary;

    use super::{
        command_matches_process, extract_env_token, extract_flag, hub_file_servers,
        hub_server_from_json, language_server_from_processes, marker_rank, origin_for_command,
        parse_lsof_ports, parse_proc_net_ports, parse_process_list, parse_windows_processes,
        ranked_candidates, server_from_command, DiscoveryOptions, LanguageServer, RuntimeOrigin,
        CSRF_ENV_VAR, DISCOVERY_OPTIONS,
    };

    #[test]
    fn extracts_both_flag_forms() {
        assert_eq!(
            extract_flag("server --csrf_token secret", "--csrf_token").as_deref(),
            Some("secret")
        );
        assert_eq!(
            extract_flag(
                "server --extension_server_port=1234",
                "--extension_server_port"
            )
            .as_deref(),
            Some("1234")
        );
    }

    #[test]
    fn windows_process_json_accepts_single_objects_and_arrays() {
        let single = br#"{
            "command": "C:\\Antigravity\\language_server.exe --override_ide_name antigravity --csrf_token token --extension_server_port=4567",
            "ports": [1234]
        }"#;
        let values = parse_windows_processes(single).unwrap();
        assert_eq!(values.len(), 1);
        assert_language_server(
            language_server_from_processes(values).unwrap(),
            "token",
            &[1234],
            Some(4567),
        );

        let multiple = br#"[
            {"command":"unrelated","ports":[]},
            {"command":"language_server --app_data_dir antigravity --csrf_token token","ports":[8765]}
        ]"#;
        let values = parse_windows_processes(multiple).unwrap();
        assert_eq!(values.len(), 2);
        assert_language_server(
            language_server_from_processes(values).unwrap(),
            "token",
            &[8765],
            None,
        );
    }

    #[test]
    fn agy_is_discovered_without_an_antigravity_marker() {
        let bare = parse_windows_processes(
            br#"[{"command":"/Users/tester/.local/bin/agy","ports":[52168]}]"#,
        )
        .unwrap();
        // no token anywhere: candidate skipped instead of probing ports unauthenticated
        assert!(language_server_from_processes(bare).is_none());

        let tokened = parse_windows_processes(
            br#"[{"command":"/Users/tester/.local/bin/agy --csrf_token ws-token","ports":[52168]}]"#,
        )
        .unwrap();
        assert_language_server(
            language_server_from_processes(tokened).unwrap(),
            "ws-token",
            &[52168],
            None,
        );
    }

    #[test]
    fn process_and_marker_matching_rejects_neighboring_products() {
        assert!(command_matches_process(
            "/Applications/Antigravity.app/bin/language_server --standalone",
            "language_server"
        ));
        assert!(command_matches_process(
            "/Users/tester/.local/bin/agy",
            "agy"
        ));
        assert!(!command_matches_process(
            "/Applications/Antigravity.app/bin/language_server",
            "agy"
        ));

        let language_server = DISCOVERY_OPTIONS[0];
        assert_eq!(
            marker_rank(
                "language_server --override_ide_name antigravity",
                language_server
            ),
            Some(0)
        );
        assert_eq!(
            marker_rank(
                "language_server --app_data_dir antigravity-next",
                language_server
            ),
            None
        );
        assert_eq!(
            marker_rank("/opt/antigravity/language_server", language_server),
            Some(1)
        );
    }

    #[test]
    fn unix_candidates_are_ranked_and_malformed_lines_do_not_abort_the_scan() {
        let output = r#"
            malformed
            10 /opt/antigravity/language_server --csrf_token path
            11 /opt/bin/language_server --override_ide_name antigravity --csrf_token exact
        "#;
        let candidates = ranked_candidates(&parse_process_list(output), DISCOVERY_OPTIONS[0]);

        assert_eq!(candidates.len(), 2);
        assert_eq!(candidates[0].pid, "11");
        assert_eq!(candidates[1].pid, "10");
    }

    #[test]
    fn parses_lsof_and_linux_proc_listening_ports() {
        let lsof = "language_ 4276 user 6u IPv4 0x0 0t0 TCP 127.0.0.1:52168 (LISTEN)\n\
                    language_ 4276 user 7u IPv6 0x0 0t0 TCP *:52169 (LISTEN)\n";
        assert_eq!(parse_lsof_ports(lsof), [52168, 52169]);

        let proc = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
                    0: 0100007F:CBD8 00000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 12345\n\
                    1: 0100007F:CBD9 00000000:0000 01 00000000:00000000 00:00000000 00000000 1000 0 12346\n\
                    2: 0100007F:CBDA 00000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 99999\n";
        assert_eq!(
            parse_proc_net_ports(proc, &HashSet::from(["12345".to_owned()])),
            [52184]
        );
    }

    #[test]
    fn empty_marker_strategy_accepts_only_the_requested_process() {
        let options = DiscoveryOptions {
            process_name: "agy",
            markers: &[],
            csrf_flag: None,
            port_flag: None,
        };
        assert_eq!(marker_rank("/usr/local/bin/agy", options), Some(0));
        assert_eq!(marker_rank("/usr/local/bin/agy-helper", options), None);
    }

    fn agy_options() -> DiscoveryOptions {
        DiscoveryOptions {
            process_name: "agy",
            markers: &[],
            csrf_flag: None,
            port_flag: None,
        }
    }

    #[test]
    fn agy_candidates_without_a_csrf_token_are_skipped() {
        let ports = vec![8081];
        assert!(
            server_from_command("/usr/local/bin/agy", ports.clone(), agy_options(), "").is_none()
        );
        assert!(
            server_from_command("/usr/local/bin/agy", ports.clone(), agy_options(), "4242")
                .is_none()
        );

        let with_flag = server_from_command(
            "/usr/local/bin/agy --csrf_token secret",
            ports,
            agy_options(),
            "",
        )
        .unwrap();
        assert_eq!(with_flag.csrf, "secret");
    }

    #[test]
    fn env_token_extraction_handles_quotes_and_clutter() {
        // the assignment is assembled at run time so repository scanners never see a token literal
        let text = format!("USER=dev LANG=C.UTF-8 {CSRF_ENV_VAR}=tok-123 PWD=/tmp");
        assert_eq!(extract_env_token(&text).as_deref(), Some("tok-123"));
        assert_eq!(
            extract_env_token("ANTIGRAVITY_CSRF_TOKEN=\"quoted\" X=1").as_deref(),
            Some("quoted")
        );
        assert_eq!(extract_env_token("USER=dev"), None);
        assert_eq!(extract_env_token("ANTIGRAVITY_CSRF_TOKEN= "), None);
    }

    fn assert_language_server(
        server: LanguageServer,
        csrf: &str,
        ports: &[u16],
        extension_port: Option<u16>,
    ) {
        assert_eq!(server.csrf, csrf);
        assert_eq!(server.ports, ports);
        assert_eq!(server.extension_port, extension_port);
    }

    /// Builds a home directory holding one descriptor file per given body.
    fn descriptor_home(bodies: &[&str]) -> std::path::PathBuf {
        let home = tempdir().expect("temp home");
        let daemon = home.path().join(".gemini/antigravity/daemon");
        fs::create_dir_all(&daemon).expect("daemon dir");
        for (index, body) in bodies.iter().enumerate() {
            fs::write(daemon.join(format!("hub_{index}.json")), body).expect("write descriptor");
        }
        home.keep()
    }

    #[test]
    fn hub_descriptor_parses_ports_and_csrf() {
        let (pid, server) = hub_server_from_json(
            r#"{"pid":55044,"httpsPort":51729,"httpPort":51730,"lsVersion":"2.37.0","csrfToken":"hub-uuid-token"}"#,
        )
        .unwrap();
        assert_eq!(pid, "55044");
        assert_language_server(server, "hub-uuid-token", &[51729, 51730], None);
    }

    #[test]
    fn hub_descriptor_without_csrf_or_usable_ports_is_rejected() {
        assert!(hub_server_from_json(r#"{"httpsPort":51729,"httpPort":51730}"#).is_none());
        assert!(hub_server_from_json(r#"{"csrfToken":"  ","httpsPort":1,"httpPort":2}"#).is_none());
        assert!(hub_server_from_json(r#"{"csrfToken":"t","httpsPort":0,"httpPort":0}"#).is_none());
        assert!(hub_server_from_json("not json").is_none());
    }

    #[test]
    fn hub_files_keep_every_runtime_and_skip_broken_ones() {
        let home = tempdir().expect("temp home");
        let daemon = home.path().join(".gemini/antigravity/daemon");
        fs::create_dir_all(&daemon).expect("daemon dir");
        let old = daemon.join("hub_100.json");
        let broken = daemon.join("hub_200.json");
        let fresh = daemon.join("hub_300.json");
        fs::write(
            &old,
            r#"{"pid":1,"csrfToken":"old","httpsPort":1,"httpPort":2}"#,
        )
        .unwrap();
        fs::write(&broken, "{").unwrap();
        fs::write(
            &fresh,
            r#"{"pid":2,"csrfToken":"fresh","httpsPort":5,"httpPort":6}"#,
        )
        .unwrap();
        let stamp = |path: &Path, seconds: u64| {
            let file = File::options()
                .write(true)
                .open(path)
                .expect("open for times");
            file.set_times(
                FileTimes::new()
                    .set_modified(UNIX_EPOCH + Duration::from_secs(1_700_000_000 + seconds)),
            )
            .expect("set times");
        };
        stamp(&old, 0);
        stamp(&broken, 300);
        stamp(&fresh, 100);

        let servers = hub_file_servers(home.path(), &[]);
        assert_eq!(servers.len(), 2);
        // The newest descriptor comes first.
        assert_language_server(servers[0].clone(), "fresh", &[5, 6], None);
        assert_language_server(servers[1].clone(), "old", &[1, 2], None);
    }

    #[test]
    fn a_runtime_is_classified_by_the_executable_it_runs_from() {
        let antigravity_app =
            "/Applications/Antigravity.app/Contents/Resources/bin/language_server";
        let ide_runtime = "/Users/tester/.gemini/bin/agy --hub --hub-port=52957";
        assert_eq!(
            origin_for_command(antigravity_app),
            RuntimeOrigin::AntigravityApp
        );
        assert_eq!(origin_for_command(ide_runtime), RuntimeOrigin::Other);
    }

    #[test]
    fn a_descriptor_takes_the_origin_of_its_own_process() {
        let processes = parse_process_list(
            "55044 /Applications/Antigravity.app/Contents/Resources/bin/language_server --standalone\n62047 /Users/tester/.gemini/bin/agy --hub --hub-port=52957\n",
        );
        let servers = hub_file_servers(
            &descriptor_home(&[
                r#"{"pid":55044,"httpsPort":1,"httpPort":2,"csrfToken":"a"}"#,
                r#"{"pid":62047,"httpsPort":3,"httpPort":4,"csrfToken":"b"}"#,
            ]),
            &processes,
        );
        let antigravity = servers
            .iter()
            .find(|server| server.csrf == "a")
            .expect("antigravity runtime");
        let other = servers
            .iter()
            .find(|server| server.csrf == "b")
            .expect("other runtime");
        assert_eq!(antigravity.origin, RuntimeOrigin::AntigravityApp);
        assert_eq!(other.origin, RuntimeOrigin::Other);
    }

    #[test]
    fn hub_discovery_feeds_the_language_server_quota_read() {
        // Captured from a live LS 2.37.0 RetrieveUserQuotaSummary: the values the
        // official app shows while the cloud fallback of the stale mirror account
        // reported every pool untouched.
        let summary = r#"{"response":{"groups":[
            {"displayName":"Gemini Models","buckets":[
                {"bucketId":"gemini-weekly","window":"weekly","remainingFraction":0.64855975,"resetTime":"2026-12-08T10:48:06Z"},
                {"bucketId":"gemini-5h","window":"5h","remainingFraction":0.617028,"resetTime":"2026-12-02T15:28:26Z"}]},
            {"displayName":"Claude and GPT models","buckets":[
                {"bucketId":"3p-weekly","window":"weekly","remainingFraction":1},
                {"bucketId":"3p-5h","window":"5h","remainingFraction":1}]}]}}"#;
        let port = serve_https_then_http(summary);
        let home = tempdir().expect("temp home");
        let daemon = home.path().join(".gemini/antigravity/daemon");
        fs::create_dir_all(&daemon).expect("daemon dir");
        fs::write(
            daemon.join("hub_51730.json"),
            format!(r#"{{"httpsPort":0,"httpPort":{port},"csrfToken":"hub-csrf"}}"#),
        )
        .unwrap();

        let server = hub_file_servers(home.path(), &[])
            .into_iter()
            .next()
            .expect("hub descriptor");
        let client = AntigravityClient::new().expect("client");
        let body = client
            .call_language_server(&server, "RetrieveUserQuotaSummary")
            .expect("language server should answer over http");
        let quotas = parse_quota_summary(&body).expect("quotas");

        assert_eq!(
            quotas
                .iter()
                .map(|quota| quota.id.as_str())
                .collect::<Vec<_>>(),
            ["geminiPro", "geminiWeekly", "claude", "claudeWeekly"]
        );
        assert_eq!(quotas[0].used_percent, 38.0);
        assert_eq!(quotas[1].used_percent, 35.0);
        assert_eq!(quotas[2].used_percent, 0.0);
        assert_eq!(quotas[3].used_percent, 0.0);
    }

    // call_language_server probes https before http on every port; a plain-HTTP mock
    // must therefore absorb one aborted TLS attempt before the http one lands.
    fn serve_https_then_http(body: &str) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").expect("mock listener should bind");
        let port = listener.local_addr().expect("bound port").port();
        let body = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        thread::spawn(move || {
            for _ in 0..2 {
                let Ok((mut stream, _)) = listener.accept() else {
                    return;
                };
                let mut request = [0_u8; 16];
                let Ok(read) = stream.read(&mut request) else {
                    continue;
                };
                // 0x16 is the TLS handshake record type; an aborted ClientHello
                // must consume this accept and let the next one reach the http probe.
                if read > 0 && request[0] == 0x16 {
                    continue;
                }
                let _ = stream.write_all(body.as_bytes());
                break;
            }
        });
        port
    }
}
