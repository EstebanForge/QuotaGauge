mod cli;
mod client;
mod discovery;
mod mapper;

use chrono::Utc;
use thiserror::Error;

use crate::models::{MetricDefinition, MetricSection, ProviderDefinition, ProviderSnapshot};

use self::{
    cli::CliQuota,
    client::AntigravityClient,
    discovery::discover_all,
    mapper::{
        build_legacy_quotas, parse_command_model_configs, parse_plan, parse_quota_summary,
        parse_user_status,
    },
};

pub(crate) fn definition() -> ProviderDefinition {
    ProviderDefinition {
        id: "antigravity".into(),
        display_name: "Antigravity".into(),
        short_name: "A".into(),
        fallback_enabled: false,
        links: vec![],
        metrics: vec![
            MetricDefinition::quota(
                "antigravity.geminiPro",
                "Five Hour",
                "geminiPro",
                true,
                true,
                MetricSection::AlwaysVisible,
                true,
                "5H",
            ),
            MetricDefinition::quota(
                "antigravity.geminiWeekly",
                "Weekly",
                "geminiWeekly",
                false,
                true,
                MetricSection::AlwaysVisible,
                true,
                "W",
            ),
            MetricDefinition::quota(
                "antigravity.claude",
                "Claude",
                "claude",
                true,
                true,
                MetricSection::OnDemand,
                false,
                "C",
            ),
            MetricDefinition::quota(
                "antigravity.claudeWeekly",
                "Claude Weekly",
                "claudeWeekly",
                false,
                true,
                MetricSection::OnDemand,
                false,
                "CW",
            ),
        ],
    }
}

#[derive(Debug, Error)]
pub enum AntigravityError {
    #[error("Start Antigravity or run `agy` and try again.")]
    NotSignedIn,
    #[error("Antigravity usage is temporarily unavailable. Try again shortly.")]
    Unavailable,
}

pub struct AntigravityProvider {
    client: AntigravityClient,
}

impl AntigravityProvider {
    pub fn new() -> Result<Self, AntigravityError> {
        Ok(Self {
            client: AntigravityClient::new()?,
        })
    }

    fn refresh_inner(&self) -> Result<ProviderSnapshot, AntigravityError> {
        let mut cli_signed_out = false;
        let cli_quotas = match cli::quota_summary() {
            CliQuota::Quotas(quotas) => Some(quotas),
            CliQuota::SignedOut => {
                cli_signed_out = true;
                None
            }
            CliQuota::NotInstalled | CliQuota::Unavailable => None,
        };
        let servers = discover_all();
        // Only a runtime knows the plan of the account, so it is asked even when
        // the CLI answered the quota.
        let plan = servers
            .iter()
            .find_map(|server| self.plan_from_server(server));
        if let Some(quotas) = cli_quotas {
            crate::app_debug!(
                "antigravity",
                "cli summary quotas: [{}]",
                quota_outline(&quotas)
            );
            return Ok(snapshot(plan, quotas));
        }
        for server in &servers {
            if let Some(snapshot) = self.snapshot_from_server(server) {
                return Ok(snapshot);
            }
        }
        Err(if cli_signed_out {
            AntigravityError::NotSignedIn
        } else {
            AntigravityError::Unavailable
        })
    }

    /// The plan of the signed-in account. Only a runtime knows it.
    fn plan_from_server(&self, server: &discovery::LanguageServer) -> Option<String> {
        self.client
            .call_language_server(server, "GetUserStatus")
            .as_ref()
            .and_then(parse_plan)
    }

    /// Asks one local runtime for the quota and the plan it belongs to.
    fn snapshot_from_server(&self, server: &discovery::LanguageServer) -> Option<ProviderSnapshot> {
        crate::app_debug!(
            "antigravity",
            "language server discovered (ports={:?}, origin={:?})",
            server.ports,
            server.origin
        );
        if let Some(summary) = self
            .client
            .call_language_server(server, "RetrieveUserQuotaSummary")
        {
            if let Some(quotas) = parse_quota_summary(&summary) {
                crate::app_debug!(
                    "antigravity",
                    "language server summary quotas: [{}]",
                    quota_outline(&quotas)
                );
                let plan = self
                    .client
                    .call_language_server(server, "GetUserStatus")
                    .as_ref()
                    .and_then(parse_plan);
                return Some(snapshot(plan, quotas));
            }
        }

        let status = self.client.call_language_server(server, "GetUserStatus")?;
        if let Some((plan, configs)) = parse_user_status(&status) {
            let quotas = build_legacy_quotas(configs);
            if !quotas.is_empty() {
                return Some(snapshot(plan, quotas));
            }
        }
        let configs = self
            .client
            .call_language_server(server, "GetCommandModelConfigs")
            .as_ref()
            .and_then(parse_command_model_configs)?;
        let quotas = build_legacy_quotas(configs);
        if quotas.is_empty() {
            return None;
        }
        Some(snapshot(None, quotas))
    }
}

fn quota_outline(quotas: &[crate::models::QuotaWindow]) -> String {
    quotas
        .iter()
        .map(|quota| format!("{} {:.0}%", quota.id, quota.used_percent))
        .collect::<Vec<_>>()
        .join(", ")
}

fn snapshot(plan: Option<String>, quotas: Vec<crate::models::QuotaWindow>) -> ProviderSnapshot {
    ProviderSnapshot {
        provider_id: "antigravity".into(),
        plan,
        quotas,
        value_metrics: Vec::new(),
        status_metrics: Vec::new(),
        notices: Vec::new(),
        warnings: Vec::new(),
        refreshed_at: Utc::now(),
    }
}

fn has_refresh_source(
    local_server_available: bool,
    has_credentials: impl FnOnce() -> bool,
) -> bool {
    local_server_available || has_credentials()
}
impl crate::providers::UsageProvider for AntigravityProvider {
    fn definition(&self) -> ProviderDefinition {
        definition()
    }

    fn has_local_credentials(&self) -> bool {
        has_refresh_source(!discover_all().is_empty(), || cli::command_path().is_some())
    }

    fn refresh(&self) -> Result<ProviderSnapshot, crate::providers::ProviderError> {
        self.refresh_inner().map_err(|error| {
            use crate::models::ProviderErrorKind as Kind;

            let kind = match error {
                AntigravityError::NotSignedIn => Kind::Authentication,
                AntigravityError::Unavailable => Kind::Network,
            };
            crate::providers::ProviderError::from_display(kind, error)
        })
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::has_refresh_source;

    #[cfg(unix)]
    #[test]
    fn five_hour_metric_is_named_and_short_labelled_for_the_tray() {
        let session = super::definition()
            .metrics
            .into_iter()
            .find(|metric| metric.id == "antigravity.geminiPro")
            .unwrap();
        assert_eq!(session.label, "Five Hour");
        assert_eq!(
            session.tray.map(|tray| tray.short_label),
            Some("5H".to_string())
        );
    }

    #[test]
    fn a_running_local_server_is_a_refresh_source_without_the_cli() {
        assert!(has_refresh_source(true, || false));
        assert!(!has_refresh_source(false, || false));
    }

    #[test]
    fn an_installed_cli_is_a_refresh_source_without_a_local_server() {
        assert!(has_refresh_source(false, || true));
    }

    #[test]
    fn a_local_server_spares_the_cli_lookup() {
        let cli_called = Cell::new(false);
        assert!(has_refresh_source(true, || {
            cli_called.set(true);
            false
        }));
        assert!(!cli_called.get());
    }
}
