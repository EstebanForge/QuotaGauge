mod auth;
mod client;
mod mapper;

use std::sync::Arc;

use chrono::Utc;
use reqwest::StatusCode;
use serde_json::Value;
use thiserror::Error;

use crate::models::{
    MetricDefinition, MetricSection, ProviderDefinition, ProviderErrorKind, ProviderLink,
    ProviderNotice, ProviderNoticeTone, ProviderSnapshot,
};

use self::{
    auth::NexusIdentity,
    client::{EndpointResponse, FireworksClient},
    mapper::{NexusPlan, NexusTier},
};

use super::{ProviderError, UsageProvider};

pub(crate) fn definition() -> ProviderDefinition {
    ProviderDefinition {
        id: "fireworks".into(),
        display_name: "Fireworks Nexus".into(),
        short_name: "Fw".into(),
        fallback_enabled: false,
        links: vec![
            ProviderLink::new("Dashboard", "https://nexus.fireworks.ai/"),
            ProviderLink::new("Plans", "https://docs.fireworks.ai/nexus/plans"),
        ],
        metrics: vec![
            MetricDefinition::quota(
                "fireworks.session",
                "Session",
                "session",
                true,
                true,
                MetricSection::AlwaysVisible,
                true,
                "S",
            ),
            MetricDefinition::quota(
                "fireworks.monthly",
                "Monthly",
                "monthly",
                false,
                true,
                MetricSection::AlwaysVisible,
                true,
                "M",
            ),
        ],
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub(crate) enum FireworksError {
    #[error("The Fireworks Nexus CLI was not found. Install it and run `nexus login`.")]
    CliNotInstalled,
    #[error(
        "The Fireworks Nexus CLI did not respond in time. Check for a keychain prompt, then retry."
    )]
    CliTimedOut,
    #[error("Could not run the Fireworks Nexus CLI. Check the installation and try again.")]
    CliUnavailable,
    #[error("Fireworks Nexus could not access the system keychain. Allow the Nexus CLI access, then retry.")]
    KeychainDenied,
    #[error("The Fireworks Nexus CLI returned an unexpected key. Update the Nexus CLI and run `nexus login` again.")]
    KeyOutputInvalid,
    #[error("Sign in to Fireworks Nexus with `nexus login`.")]
    SignInRequired,
    #[error("Your Fireworks Nexus sign-in expired. Run `nexus login` again.")]
    SignInExpired,
    #[error("Fireworks Nexus rejected the stored key or account. Run `nexus login` again.")]
    RejectedKey,
    #[error("Fireworks Nexus sign-in data could not be read. Run `nexus login` again.")]
    IdentityUnreadable,
    #[error("No active Fireworks Nexus plan. Subscribe at nexus.fireworks.ai.")]
    NoActivePlan,
    #[error("Could not reach Fireworks Nexus. Check your internet connection.")]
    ConnectionFailed,
    #[error("Fireworks Nexus returned an invalid usage response.")]
    InvalidResponse,
    #[error("Fireworks Nexus request failed (HTTP {0}).")]
    RequestFailed(u16),
    #[error("Fireworks Nexus rate limit reached. Try again shortly.")]
    RateLimited,
}

impl From<crate::providers::http::HttpError> for FireworksError {
    fn from(error: crate::providers::http::HttpError) -> Self {
        match error {
            crate::providers::http::HttpError::Transport => Self::ConnectionFailed,
            crate::providers::http::HttpError::Body => Self::InvalidResponse,
        }
    }
}

impl From<FireworksError> for ProviderError {
    fn from(error: FireworksError) -> Self {
        let kind = match error {
            FireworksError::CliNotInstalled
            | FireworksError::KeychainDenied
            | FireworksError::SignInRequired
            | FireworksError::SignInExpired
            | FireworksError::RejectedKey
            | FireworksError::IdentityUnreadable => ProviderErrorKind::Authentication,
            FireworksError::CliTimedOut
            | FireworksError::CliUnavailable
            | FireworksError::ConnectionFailed => ProviderErrorKind::Network,
            FireworksError::NoActivePlan => ProviderErrorKind::Permission,
            FireworksError::RequestFailed(500..=599) => ProviderErrorKind::Network,
            FireworksError::RateLimited => ProviderErrorKind::RateLimited,
            FireworksError::KeyOutputInvalid
            | FireworksError::InvalidResponse
            | FireworksError::RequestFailed(_) => ProviderErrorKind::InvalidResponse,
        };
        ProviderError::new(kind, error.to_string())
    }
}

pub struct FireworksProvider {
    client: Arc<FireworksClient>,
}

impl FireworksProvider {
    pub fn new() -> Result<Self, ProviderError> {
        Ok(Self {
            client: Arc::new(FireworksClient::new().map_err(ProviderError::from)?),
        })
    }

    fn refresh_snapshot(&self) -> Result<ProviderSnapshot, ProviderError> {
        let identity = auth::identity().map_err(ProviderError::from)?;
        ensure_identity_active(&identity)?;
        let api_key = auth::export_stored_key().map_err(ProviderError::from)?;
        self.refresh_with(&api_key, &identity)
    }

    fn refresh_with(
        &self,
        api_key: &str,
        identity: &NexusIdentity,
    ) -> Result<ProviderSnapshot, ProviderError> {
        ensure_identity_active(identity)?;
        let plans = check_response(
            self.client
                .fetch_plans(api_key, &identity.account_id)
                .map_err(ProviderError::from)?,
        )
        .map_err(ProviderError::from)?;
        let plan = mapper::current_plan(&plans.body).map_err(ProviderError::from)?;
        let usage_body = if plan.tier == NexusTier::Enterprise {
            None
        } else {
            let usage = check_response(
                self.client
                    .fetch_plan_usage(api_key, &identity.account_id, &identity.user_id)
                    .map_err(ProviderError::from)?,
            )
            .map_err(ProviderError::from)?;
            Some(usage.body)
        };
        snapshot_from_parts(plan, usage_body.as_ref()).map_err(ProviderError::from)
    }
}

impl UsageProvider for FireworksProvider {
    fn definition(&self) -> ProviderDefinition {
        definition()
    }

    fn has_local_credentials(&self) -> bool {
        auth::command_path().is_some() && auth::identity().is_ok()
    }

    fn refresh(&self) -> Result<ProviderSnapshot, ProviderError> {
        self.refresh_snapshot()
    }
}

fn ensure_identity_active(identity: &NexusIdentity) -> Result<(), ProviderError> {
    if identity.is_expired(Utc::now()) {
        return Err(FireworksError::SignInExpired.into());
    }
    Ok(())
}

fn check_response(response: EndpointResponse) -> Result<EndpointResponse, FireworksError> {
    if matches!(
        response.status,
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
    ) {
        return Err(FireworksError::RejectedKey);
    }
    if response.status == StatusCode::TOO_MANY_REQUESTS {
        return Err(FireworksError::RateLimited);
    }
    if !response.status.is_success() {
        return Err(FireworksError::RequestFailed(response.status.as_u16()));
    }
    Ok(response)
}

fn snapshot_from_parts(
    plan: NexusPlan,
    usage_body: Option<&Value>,
) -> Result<ProviderSnapshot, FireworksError> {
    let mut quotas = Vec::new();
    let mut notices = Vec::new();
    if let Some(body) = usage_body {
        quotas = mapper::map_usage(body)?;
    } else {
        notices.push(ProviderNotice {
            id: "fireworks.enterprise".into(),
            title: "Enterprise plan".into(),
            message: "Fireworks Nexus Enterprise plans do not include the monthly and session usage windows.".into(),
            tone: ProviderNoticeTone::Info,
        });
    }
    Ok(ProviderSnapshot {
        provider_id: "fireworks".into(),
        plan: Some(plan.plan_name),
        quotas,
        value_metrics: Vec::new(),
        status_metrics: Vec::new(),
        notices,
        warnings: Vec::new(),
        refreshed_at: Utc::now(),
    })
}

#[cfg(test)]
mod tests {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        sync::Arc,
        thread,
        time::Duration,
    };

    use chrono::{Duration as ChronoDuration, Utc};
    use serde_json::json;

    use super::{definition, snapshot_from_parts, FireworksError, FireworksProvider};
    use crate::models::{MetricSection, ProviderErrorKind};
    use crate::providers::fireworks::auth::NexusIdentity;
    use crate::providers::fireworks::client::FireworksClient;
    use crate::providers::fireworks::mapper::NexusPlan;
    use crate::providers::fireworks::mapper::NexusTier;
    use crate::providers::ProviderError;

    #[test]
    fn definition_exposes_session_and_monthly_with_two_default_pins() {
        let definition = definition();
        assert_eq!(definition.id, "fireworks");
        assert_eq!(definition.display_name, "Fireworks Nexus");
        assert_eq!(definition.short_name, "Fw");
        assert_eq!(
            definition
                .metrics
                .iter()
                .map(|metric| metric.id.as_str())
                .collect::<Vec<_>>(),
            ["fireworks.session", "fireworks.monthly"]
        );
        assert!(definition
            .metrics
            .iter()
            .all(|metric| metric.default_section == MetricSection::AlwaysVisible));
        assert_eq!(
            definition
                .metrics
                .iter()
                .filter(|metric| metric.default_pinned)
                .count(),
            2
        );
    }

    #[test]
    fn builds_a_snapshot_with_the_plan_and_both_windows() {
        let plan = NexusPlan {
            tier: NexusTier::Pro,
            plan_name: "Nexus Pro".into(),
        };
        let usage = json!({
            "monthly": {"usedPercent": 10, "endTime": "2026-12-31T00:00:00Z"},
            "rollingWindow": {"usedPercent": 35, "endTime": "2026-12-21T22:00:00Z"}
        });
        let snapshot = snapshot_from_parts(plan, Some(&usage)).unwrap();
        assert_eq!(snapshot.provider_id, "fireworks");
        assert_eq!(snapshot.plan.as_deref(), Some("Nexus Pro"));
        assert_eq!(snapshot.quotas.len(), 2);
        assert_eq!(snapshot.quotas[0].id, "session");
        assert_eq!(snapshot.quotas[1].id, "monthly");
        assert!(snapshot.notices.is_empty());
    }

    #[test]
    fn enterprise_plans_show_a_notice_instead_of_windows() {
        let plan = NexusPlan {
            tier: NexusTier::Enterprise,
            plan_name: "Nexus Enterprise".into(),
        };
        let snapshot = snapshot_from_parts(plan, None).unwrap();
        assert_eq!(snapshot.plan.as_deref(), Some("Nexus Enterprise"));
        assert!(snapshot.quotas.is_empty());
        assert_eq!(snapshot.notices.len(), 1);
        assert_eq!(snapshot.notices[0].id, "fireworks.enterprise");
    }

    #[test]
    fn refresh_reads_plans_then_usage_with_the_stored_identity() {
        let url = serve_sequence(vec![
            (200, r#"{"nexusPlans":[{"tier":"PRO","state":"ACTIVE"}]}"#),
            (
                200,
                r#"{"monthly":{"usedPercent":12,"endTime":"2026-12-31T00:00:00Z"},"rollingWindow":{"usedPercent":40,"endTime":"2026-12-21T22:00:00Z"}}"#,
            ),
        ]);
        let provider = provider_for(&url);
        let snapshot = provider.refresh_with("test-key", &identity()).unwrap();
        assert_eq!(snapshot.plan.as_deref(), Some("Nexus Pro"));
        assert_eq!(snapshot.quotas.len(), 2);
    }

    #[test]
    fn team_and_unknown_tiers_still_read_usage() {
        let cases = [
            (
                r#"{"nexusPlans":[{"tier":"TEAMS","state":"ACTIVE"}]}"#,
                "Nexus Team",
            ),
            (
                r#"{"nexusPlans":[{"tier":"STARTER","state":"ACTIVE"}]}"#,
                "STARTER",
            ),
        ];
        for (plans, expected_plan) in cases {
            let url = serve_sequence(vec![
                (200, plans),
                (
                    200,
                    r#"{"monthly":{"usedPercent":12},"rollingWindow":{"usedPercent":40}}"#,
                ),
            ]);
            let provider = provider_for(&url);
            let snapshot = provider.refresh_with("test-key", &identity()).unwrap();
            assert_eq!(snapshot.plan.as_deref(), Some(expected_plan));
            assert_eq!(snapshot.quotas.len(), 2);
        }
    }

    #[test]
    fn enterprise_refresh_does_not_request_seat_usage() {
        let url = serve_sequence(vec![(
            200,
            r#"{"nexusPlans":[{"tier":"ENTERPRISE","state":"ACTIVE"}]}"#,
        )]);
        let provider = provider_for(&url);
        let snapshot = provider.refresh_with("test-key", &identity()).unwrap();
        assert_eq!(snapshot.plan.as_deref(), Some("Nexus Enterprise"));
        assert!(snapshot.quotas.is_empty());
    }

    #[test]
    fn an_expired_identity_fails_before_network() {
        let provider = provider_for("http://127.0.0.1:1");
        let expired = NexusIdentity {
            account_id: "acme".into(),
            user_id: "ana".into(),
            expires_at: Some(Utc::now() - ChronoDuration::hours(1)),
        };
        let error = provider.refresh_with("test-key", &expired).unwrap_err();
        assert_eq!(error.kind(), ProviderErrorKind::Authentication);
        assert!(error.to_string().contains("expired"));
    }

    #[test]
    fn maps_http_failures_to_provider_errors() {
        let cases = [
            (
                401,
                r#"{"error":{"code":"UNAUTHORIZED"}}"#,
                ProviderErrorKind::Authentication,
            ),
            (
                403,
                r#"{"error":{"code":"FORBIDDEN"}}"#,
                ProviderErrorKind::Authentication,
            ),
            (
                429,
                r#"{"error":{"code":"RATE_LIMITED"}}"#,
                ProviderErrorKind::RateLimited,
            ),
            (
                404,
                r#"{"error":{"code":"NOT_FOUND"}}"#,
                ProviderErrorKind::InvalidResponse,
            ),
            (
                500,
                r#"{"error":{"code":"INTERNAL"}}"#,
                ProviderErrorKind::Network,
            ),
        ];
        for (status, body, expected) in cases {
            let url = serve_sequence(vec![(status, body)]);
            let provider = provider_for(&url);
            let error = provider.refresh_with("test-key", &identity()).unwrap_err();
            assert_eq!(error.kind(), expected, "status {status}");
        }
    }

    #[test]
    fn a_non_json_plan_response_is_invalid() {
        let url = serve_sequence(vec![(200, "not json")]);
        let provider = provider_for(&url);
        let error = provider.refresh_with("test-key", &identity()).unwrap_err();
        assert_eq!(error.kind(), ProviderErrorKind::InvalidResponse);
    }

    fn identity() -> NexusIdentity {
        NexusIdentity {
            account_id: "acme".into(),
            user_id: "ana".into(),
            expires_at: None,
        }
    }

    fn provider_for(base_url: &str) -> FireworksProvider {
        FireworksProvider {
            client: Arc::new(FireworksClient::for_test(base_url, Duration::from_secs(1))),
        }
    }

    fn serve_sequence(responses: Vec<(u16, &'static str)>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("mock listener should bind");
        let address = listener.local_addr().expect("mock address");
        thread::spawn(move || {
            for (status, body) in responses {
                let Ok((mut stream, _)) = listener.accept() else {
                    return;
                };
                let mut request = [0_u8; 4096];
                let _ = stream.read(&mut request);
                let response = format!(
                    "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(response.as_bytes());
            }
        });
        format!("http://{address}")
    }

    #[test]
    fn maps_errors_to_provider_error_kinds() {
        let cases = [
            (
                FireworksError::CliNotInstalled,
                ProviderErrorKind::Authentication,
            ),
            (FireworksError::CliTimedOut, ProviderErrorKind::Network),
            (FireworksError::CliUnavailable, ProviderErrorKind::Network),
            (
                FireworksError::KeychainDenied,
                ProviderErrorKind::Authentication,
            ),
            (
                FireworksError::KeyOutputInvalid,
                ProviderErrorKind::InvalidResponse,
            ),
            (
                FireworksError::SignInRequired,
                ProviderErrorKind::Authentication,
            ),
            (
                FireworksError::SignInExpired,
                ProviderErrorKind::Authentication,
            ),
            (
                FireworksError::RejectedKey,
                ProviderErrorKind::Authentication,
            ),
            (
                FireworksError::IdentityUnreadable,
                ProviderErrorKind::Authentication,
            ),
            (FireworksError::NoActivePlan, ProviderErrorKind::Permission),
            (FireworksError::RateLimited, ProviderErrorKind::RateLimited),
            (FireworksError::ConnectionFailed, ProviderErrorKind::Network),
            (
                FireworksError::InvalidResponse,
                ProviderErrorKind::InvalidResponse,
            ),
            (
                FireworksError::RequestFailed(503),
                ProviderErrorKind::Network,
            ),
            (
                FireworksError::RequestFailed(404),
                ProviderErrorKind::InvalidResponse,
            ),
        ];
        for (error, expected) in cases {
            let provider_error: ProviderError = error.into();
            assert_eq!(provider_error.kind(), expected);
        }
    }
}
