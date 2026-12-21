use chrono::{DateTime, Utc};
use serde_json::Value;

use crate::models::{QuotaFormat, QuotaWindow};

use super::FireworksError;

const SESSION_PERIOD_SECONDS: u64 = 5 * 60 * 60;
const MONTHLY_PERIOD_SECONDS: u64 = 30 * 24 * 60 * 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NexusTier {
    Pro,
    Team,
    Enterprise,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NexusPlan {
    pub tier: NexusTier,
    pub plan_name: String,
}

pub(crate) fn current_plan(body: &Value) -> Result<NexusPlan, FireworksError> {
    let plans = body
        .get("nexusPlans")
        .and_then(Value::as_array)
        .ok_or(FireworksError::InvalidResponse)?;
    let plan = plans
        .iter()
        .find(|plan| matches!(plan_state(plan), Some("ACTIVE") | Some("CANCELING")))
        .or_else(|| plans.iter().find(|plan| plan_state(plan) != Some("ENDED")))
        .ok_or(FireworksError::NoActivePlan)?;
    let tier_value = plan
        .get("tier")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    let (tier, plan_name) = match tier_value {
        "PRO" => (NexusTier::Pro, "Nexus Pro".to_owned()),
        "TEAMS" => (NexusTier::Team, "Nexus Team".to_owned()),
        "ENTERPRISE" => (NexusTier::Enterprise, "Nexus Enterprise".to_owned()),
        "" => (NexusTier::Other, "Fireworks Nexus".to_owned()),
        other => (NexusTier::Other, other.to_owned()),
    };
    Ok(NexusPlan { tier, plan_name })
}

fn plan_state(plan: &Value) -> Option<&str> {
    plan.get("state").and_then(Value::as_str)
}

pub(crate) fn map_usage(body: &Value) -> Result<Vec<QuotaWindow>, FireworksError> {
    let session = parse_window(
        body.get("rollingWindow"),
        "session",
        "Session",
        SESSION_PERIOD_SECONDS,
    )?;
    let monthly = parse_window(
        body.get("monthly"),
        "monthly",
        "Monthly",
        MONTHLY_PERIOD_SECONDS,
    )?;
    if session.is_none() && monthly.is_none() {
        return Err(FireworksError::InvalidResponse);
    }
    Ok([session, monthly].into_iter().flatten().collect())
}

fn parse_window(
    value: Option<&Value>,
    id: &str,
    label: &str,
    default_period_seconds: u64,
) -> Result<Option<QuotaWindow>, FireworksError> {
    let Some(value) = value else {
        return Ok(None);
    };
    if value.is_null() {
        return Ok(None);
    }
    let object = value.as_object().ok_or(FireworksError::InvalidResponse)?;
    let used_percent = object
        .get("usedPercent")
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite())
        .ok_or(FireworksError::InvalidResponse)?
        .clamp(0.0, 100.0);
    let start = object.get("startTime").and_then(timestamp);
    let end = object.get("endTime").and_then(timestamp);
    let (period_seconds, estimated) = match (start, end) {
        (Some(start), Some(end)) if end > start => {
            ((end - start).num_seconds().max(1) as u64, false)
        }
        _ => (default_period_seconds, true),
    };
    Ok(Some(QuotaWindow {
        id: id.into(),
        label: label.into(),
        used_percent,
        resets_at: end,
        period_seconds,
        format: QuotaFormat::Percent,
        used_value: None,
        limit_value: None,
        unit: None,
        estimated,
        source_note: None,
    }))
}

fn timestamp(value: &Value) -> Option<DateTime<Utc>> {
    value
        .as_str()
        .and_then(|text| DateTime::parse_from_rfc3339(text.trim()).ok())
        .map(|time| time.with_timezone(&Utc))
}

#[cfg(test)]
mod tests {
    use chrono::{TimeZone, Utc};
    use serde_json::{json, Value};

    use super::{current_plan, map_usage, NexusPlan, NexusTier};
    use crate::providers::fireworks::FireworksError;

    fn plans(tier: &str, state: &str) -> Value {
        json!({
            "nexusPlans": [
                {"tier": "PRO", "state": "ENDED"},
                {"tier": tier, "state": state}
            ]
        })
    }

    #[test]
    fn selects_the_plan_that_has_not_ended() {
        assert_eq!(
            current_plan(&plans("PRO", "ACTIVE")).unwrap(),
            NexusPlan {
                tier: NexusTier::Pro,
                plan_name: "Nexus Pro".into(),
            }
        );
        assert_eq!(
            current_plan(&plans("TEAMS", "CANCELING")).unwrap(),
            NexusPlan {
                tier: NexusTier::Team,
                plan_name: "Nexus Team".into(),
            }
        );
        assert_eq!(
            current_plan(&plans("ENTERPRISE", "ACTIVE")).unwrap(),
            NexusPlan {
                tier: NexusTier::Enterprise,
                plan_name: "Nexus Enterprise".into(),
            }
        );
    }

    #[test]
    fn prefers_an_in_force_plan_over_a_newer_pending_one() {
        let body = json!({
            "nexusPlans": [
                {"tier": "TEAMS", "state": "PENDING"},
                {"tier": "PRO", "state": "ACTIVE"}
            ]
        });
        assert_eq!(
            current_plan(&body).unwrap(),
            NexusPlan {
                tier: NexusTier::Pro,
                plan_name: "Nexus Pro".into(),
            }
        );
    }

    #[test]
    fn accepts_a_plan_without_a_state() {
        let body = json!({"nexusPlans": [{"tier": "PRO"}]});
        assert_eq!(current_plan(&body).unwrap().tier, NexusTier::Pro);
    }

    #[test]
    fn reports_no_active_plan_when_every_plan_ended() {
        let body = json!({"nexusPlans": [{"tier": "PRO", "state": "ENDED"}]});
        assert_eq!(
            current_plan(&body).unwrap_err(),
            FireworksError::NoActivePlan
        );
    }

    #[test]
    fn keeps_unknown_tiers_as_other() {
        let plan = current_plan(&plans("MYSTERY", "ACTIVE")).unwrap();
        assert_eq!(plan.tier, NexusTier::Other);
        assert_eq!(plan.plan_name, "MYSTERY");
        assert_eq!(
            current_plan(&json!({})).unwrap_err(),
            FireworksError::InvalidResponse
        );
    }

    #[test]
    fn maps_the_monthly_and_session_windows_with_reset_times() {
        let body = json!({
            "monthly": {
                "usedPercent": 12.5,
                "startTime": "2026-12-01T00:00:00Z",
                "endTime": "2026-12-31T00:00:00Z"
            },
            "rollingWindow": {
                "usedPercent": 40,
                "startTime": "2026-12-21T17:00:00Z",
                "endTime": "2026-12-21T22:00:00Z"
            },
            "overageStatus": "OVERAGE_STATUS_ACTIVE"
        });
        let quotas = map_usage(&body).unwrap();
        assert_eq!(
            quotas
                .iter()
                .map(|quota| quota.id.as_str())
                .collect::<Vec<_>>(),
            ["session", "monthly"]
        );
        let session = &quotas[0];
        assert_eq!(session.used_percent, 40.0);
        assert_eq!(
            session.resets_at,
            Some(Utc.with_ymd_and_hms(2026, 12, 21, 22, 0, 0).unwrap())
        );
        assert_eq!(session.period_seconds, 5 * 60 * 60);
        assert!(!session.estimated);
        let monthly = &quotas[1];
        assert_eq!(monthly.used_percent, 12.5);
        assert_eq!(
            monthly.resets_at,
            Some(Utc.with_ymd_and_hms(2026, 12, 31, 0, 0, 0).unwrap())
        );
        assert_eq!(monthly.period_seconds, 30 * 24 * 60 * 60);
        assert!(!monthly.estimated);
    }

    #[test]
    fn a_null_rolling_window_leaves_only_the_monthly_window() {
        let body = json!({
            "monthly": {"usedPercent": 3, "endTime": "2027-01-01T00:00:00Z"},
            "rollingWindow": null
        });
        let quotas = map_usage(&body).unwrap();
        assert_eq!(quotas.len(), 1);
        assert_eq!(quotas[0].id, "monthly");
        assert_eq!(quotas[0].period_seconds, 30 * 24 * 60 * 60);
        assert!(quotas[0].estimated);
    }

    #[test]
    fn clamps_out_of_range_percentages_and_ignores_bad_timestamps() {
        let body = json!({
            "monthly": {"usedPercent": 140, "startTime": "not-a-date", "endTime": "also-bad"},
            "rollingWindow": {"usedPercent": -5}
        });
        let quotas = map_usage(&body).unwrap();
        assert_eq!(quotas[0].used_percent, 0.0);
        assert_eq!(quotas[0].resets_at, None);
        assert!(quotas[0].estimated);
        assert_eq!(quotas[1].used_percent, 100.0);
        assert_eq!(quotas[1].resets_at, None);
        assert!(quotas[1].estimated);
    }

    #[test]
    fn accepts_either_window_alone() {
        let session_only = map_usage(&json!({"rollingWindow": {"usedPercent": 10}})).unwrap();
        assert_eq!(session_only.len(), 1);
        assert_eq!(session_only[0].id, "session");
        let monthly_only = map_usage(&json!({"monthly": {"usedPercent": 10}})).unwrap();
        assert_eq!(monthly_only.len(), 1);
        assert_eq!(monthly_only[0].id, "monthly");
        assert_eq!(
            map_usage(&json!({})).unwrap_err(),
            FireworksError::InvalidResponse
        );
    }
}
