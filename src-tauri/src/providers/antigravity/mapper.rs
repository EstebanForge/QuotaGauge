use chrono::DateTime;
use serde_json::Value;

use crate::models::{QuotaFormat, QuotaWindow};

const MODEL_BLACKLIST: [&str; 9] = [
    "MODEL_CHAT_20706",
    "MODEL_CHAT_23310",
    "MODEL_GOOGLE_GEMINI_2_5_FLASH",
    "MODEL_GOOGLE_GEMINI_2_5_FLASH_THINKING",
    "MODEL_GOOGLE_GEMINI_2_5_FLASH_LITE",
    "MODEL_GOOGLE_GEMINI_2_5_PRO",
    "MODEL_PLACEHOLDER_M19",
    "MODEL_PLACEHOLDER_M9",
    "MODEL_PLACEHOLDER_M12",
];

#[derive(Debug)]
pub struct ModelConfig {
    label: String,
    model_id: Option<String>,
    // None when the host omitted quotaInfo; such a model must not vote on the
    // pool minimum, or a missing field reads as 100% used.
    remaining_fraction: Option<f64>,
    resets_at: Option<chrono::DateTime<chrono::Utc>>,
}

const BUCKETS: [(&str, &str, &str, u64); 4] = [
    ("gemini-5h", "geminiPro", "Five Hour", 5 * 60 * 60),
    ("gemini-weekly", "geminiWeekly", "Weekly", 7 * 24 * 60 * 60),
    ("3p-5h", "claude", "Claude", 5 * 60 * 60),
    (
        "3p-weekly",
        "claudeWeekly",
        "Claude Weekly",
        7 * 24 * 60 * 60,
    ),
];

pub fn parse_quota_summary(value: &Value) -> Option<Vec<QuotaWindow>> {
    parse_quota_summaries(std::slice::from_ref(value))
}

/// Reads the quota from an `agy -p /quota --output-format json` report. The CLI
/// wraps the summary in a command envelope, so the groups sit one level deeper
/// than in a language server answer.
pub fn parse_agy_quota_report(value: &Value) -> Option<Vec<QuotaWindow>> {
    let command = value.get("command")?;
    let name = command.get("name")?.as_str()?;
    if !matches!(name, "quota" | "/quota" | "usage" | "/usage") {
        return None;
    }
    let data = command.get("data")?;
    parse_quota_summaries(std::slice::from_ref(data))
}

/// One or more `RetrieveUserQuotaSummary` bodies merged by bucket id: the first usable bucket for
/// each id wins, because a single host can omit a whole pool (the daily host has returned only the
/// Claude group).
pub fn parse_quota_summaries(values: &[Value]) -> Option<Vec<QuotaWindow>> {
    let group_lists = values
        .iter()
        .filter_map(|value| {
            value
                .pointer("/response/groups")
                .or_else(|| value.get("groups"))?
                .as_array()
        })
        .collect::<Vec<_>>();
    if group_lists.is_empty() {
        return None;
    }

    let mut found = std::collections::HashMap::new();
    for groups in &group_lists {
        for group in groups.iter() {
            for bucket in group
                .get("buckets")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                pool_bucket(bucket, &mut found);
            }
        }
    }

    let quotas: Vec<QuotaWindow> = BUCKETS
        .iter()
        .filter_map(|(bucket_id, quota_id, label, period_seconds)| {
            let (remaining, resets_at) = found.get(*bucket_id)?;
            Some(quota_window(
                quota_id,
                label,
                *remaining,
                *resets_at,
                *period_seconds,
            ))
        })
        .collect();
    // A body that answered with groups but no known bucket (signed out, renamed
    // buckets) must read as "no data" so the caller falls back to the other
    // sources instead of reporting an empty-but-healthy quota list.
    if quotas.is_empty() {
        return None;
    }
    Some(quotas)
}

fn pool_bucket(
    bucket: &Value,
    found: &mut std::collections::HashMap<String, (f64, Option<DateTime<chrono::Utc>>)>,
) {
    let Some(id) = bucket.get("bucketId").and_then(Value::as_str) else {
        return;
    };
    if !BUCKETS.iter().any(|spec| spec.0 == id) || found.contains_key(id) {
        return;
    }
    let Some(fraction) = bucket.get("remainingFraction").and_then(number) else {
        return;
    };
    let reset = bucket
        .get("resetTime")
        .and_then(Value::as_str)
        .and_then(|text| DateTime::parse_from_rfc3339(text).ok())
        .map(|date| date.to_utc());
    found.insert(id.to_owned(), (fraction, reset));
}

/// Reads the quota table that the CLI prints when it answers a print command.
///
/// The CLI answers with a table such as
/// `Gemini Models  Five Hour Limit Remaining  91%  2026-12-02 17:28 -03`.
/// The number is the remaining share, not the used share.
pub fn parse_agy_quota_text(text: &str) -> Option<Vec<QuotaWindow>> {
    let mut quotas = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("Quota:") {
            continue;
        }
        let Some(row) = parse_agy_quota_row(line) else {
            continue;
        };
        quotas.push(row);
    }
    (!quotas.is_empty()).then_some(quotas)
}

fn parse_agy_quota_row(line: &str) -> Option<QuotaWindow> {
    let words = line.split_whitespace().collect::<Vec<_>>();
    let percent_index = words.iter().position(|word| word.ends_with('%'))?;
    let remaining = words[percent_index]
        .trim_end_matches('%')
        .parse::<f64>()
        .ok()?;
    let before = &words[..percent_index];
    // The row ends with the limit name, which is three or four words long.
    let (label, group_length) = if ends_with_label(before, "Five Hour Limit Remaining") {
        ("Five Hour", before.len() - 4)
    } else if ends_with_label(before, "Weekly Limit Remaining") {
        ("Weekly", before.len() - 3)
    } else {
        return None;
    };
    let group = before[..group_length].join(" ");
    let reset = words.get(percent_index + 1..)?.join(" ");
    let lowered = group.to_ascii_lowercase();
    let quota_id = if lowered.contains("gemini") {
        match label {
            "Five Hour" => "geminiPro",
            _ => "geminiWeekly",
        }
    } else if lowered.contains("claude") || lowered.contains("gpt") {
        match label {
            "Five Hour" => "claude",
            _ => "claudeWeekly",
        }
    } else {
        return None;
    };
    let period_seconds = match quota_id {
        "geminiPro" | "claude" => 5 * 60 * 60,
        _ => 7 * 24 * 60 * 60,
    };
    Some(quota_window(
        quota_id,
        label,
        (remaining / 100.0).clamp(0.0, 1.0),
        parse_agy_reset(&reset),
        period_seconds,
    ))
}

fn ends_with_label(words: &[&str], label: &str) -> bool {
    let count = label.split_whitespace().count();
    words.len() >= count
        && words[words.len() - count..]
            .join(" ")
            .eq_ignore_ascii_case(label)
}

/// Reads the reset time of a table row. An untouched pool carries the epoch as
/// its sentinel, which means it has no reset to show.
fn parse_agy_reset(text: &str) -> Option<DateTime<chrono::Utc>> {
    let text = text.trim();
    if let Ok(date) = DateTime::parse_from_rfc3339(text) {
        let date = date.to_utc();
        return (date.timestamp() > 0).then_some(date);
    }
    // "2026-12-08 07:48 -03" or "2026-12-08 07:48:06 -03"
    let mut parts = text.split_whitespace();
    let day = parts.next()?;
    let time = parts.next()?;
    let offset = parts.next().unwrap_or("+00");
    let date = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    let time = chrono::NaiveTime::parse_from_str(time, "%H:%M")
        .or_else(|_| chrono::NaiveTime::parse_from_str(time, "%H:%M:%S"))
        .ok()?;
    let offset = offset.parse::<i32>().ok()?;
    let date = date.and_time(time) - chrono::Duration::hours(offset as i64);
    let date = DateTime::from_naive_utc_and_offset(date, chrono::Utc);
    (date.timestamp() > 0).then_some(date)
}

fn quota_window(
    quota_id: &str,
    label: &str,
    remaining: f64,
    resets_at: Option<DateTime<chrono::Utc>>,
    period_seconds: u64,
) -> QuotaWindow {
    QuotaWindow {
        id: quota_id.into(),
        label: label.into(),
        used_percent: ((1.0 - remaining.clamp(0.0, 1.0)) * 100.0).round(),
        resets_at,
        period_seconds,
        format: QuotaFormat::Percent,
        used_value: None,
        limit_value: None,
        unit: None,
        estimated: false,
        source_note: None,
    }
}

pub fn parse_plan(value: &Value) -> Option<String> {
    let raw = value
        .pointer("/userStatus/userTier/name")
        .or_else(|| value.pointer("/userStatus/planStatus/planInfo/planName"))
        .and_then(Value::as_str)?
        .trim();
    if raw.is_empty() {
        return None;
    }
    if let Some(value) = raw.strip_prefix("Google AI ") {
        return Some(title_case(value));
    }
    for tier in ["Ultra", "Pro", "Free"] {
        if raw
            .to_ascii_lowercase()
            .contains(&tier.to_ascii_lowercase())
        {
            return Some(tier.into());
        }
    }
    Some(title_case(raw))
}

pub fn parse_user_status(value: &Value) -> Option<(Option<String>, Vec<ModelConfig>)> {
    value.get("userStatus")?;
    let configs = value
        .pointer("/userStatus/cascadeModelConfigData/clientModelConfigs")
        .and_then(Value::as_array)
        .map(|values| values.iter().filter_map(model_from_ls).collect())
        .unwrap_or_default();
    Some((parse_plan(value), configs))
}

pub fn parse_command_model_configs(value: &Value) -> Option<Vec<ModelConfig>> {
    Some(
        value
            .get("clientModelConfigs")?
            .as_array()?
            .iter()
            .filter_map(model_from_ls)
            .collect(),
    )
}

pub fn build_legacy_quotas(configs: Vec<ModelConfig>) -> Vec<QuotaWindow> {
    let mut gemini: Option<(f64, Option<chrono::DateTime<chrono::Utc>>)> = None;
    let mut claude: Option<(f64, Option<chrono::DateTime<chrono::Utc>>)> = None;
    for config in configs {
        if config
            .model_id
            .as_deref()
            .is_some_and(|id| MODEL_BLACKLIST.contains(&id))
        {
            continue;
        }
        let Some(fraction) = config.remaining_fraction else {
            continue;
        };
        let pool = if config.label.to_ascii_lowercase().contains("gemini") {
            &mut gemini
        } else {
            &mut claude
        };
        if pool
            .as_ref()
            .is_none_or(|(remaining, _)| fraction < *remaining)
        {
            *pool = Some((fraction, config.resets_at));
        }
    }
    [
        ("geminiPro", "Five Hour", gemini),
        ("claude", "Claude", claude),
    ]
    .into_iter()
    .filter_map(|(id, label, pool)| {
        let (remaining, resets_at) = pool?;
        Some(quota_window(id, label, remaining, resets_at, 5 * 60 * 60))
    })
    .collect()
}

fn model_from_ls(value: &Value) -> Option<ModelConfig> {
    let label = value
        .get("label")
        .and_then(Value::as_str)
        .and_then(trimmed)?;
    let model_id = value
        .pointer("/modelOrAlias/model")
        .and_then(Value::as_str)
        .and_then(trimmed)
        .map(str::to_owned);
    Some(model_config(label, model_id, value.get("quotaInfo")))
}

fn model_config(label: &str, model_id: Option<String>, quota: Option<&Value>) -> ModelConfig {
    ModelConfig {
        label: label.to_owned(),
        model_id,
        remaining_fraction: quota
            .and_then(|value| value.get("remainingFraction"))
            .and_then(number),
        resets_at: quota
            .and_then(|value| value.get("resetTime"))
            .and_then(Value::as_str)
            .and_then(|text| DateTime::parse_from_rfc3339(text).ok())
            .map(|date| date.to_utc()),
    }
}

fn trimmed(value: &str) -> Option<&str> {
    let value = value.trim();
    (!value.is_empty()).then_some(value)
}

fn title_case(value: &str) -> String {
    value
        .split_whitespace()
        .map(|word| {
            let mut chars = word.chars();
            chars
                .next()
                .map(|first| first.to_uppercase().collect::<String>() + chars.as_str())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn number(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .or_else(|| value.as_str().and_then(|text| text.parse().ok()))
        .filter(|value| value.is_finite())
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::{
        build_legacy_quotas, parse_agy_quota_report, parse_agy_quota_text,
        parse_command_model_configs, parse_quota_summaries, parse_quota_summary, parse_user_status,
    };

    #[test]
    fn maps_authoritative_pool_summary_in_fixed_order() {
        let value: Value = serde_json::from_str(include_str!("fixtures/quota_summary.json"))
            .expect("valid fixture");
        let quotas = parse_quota_summary(&value).unwrap();
        assert_eq!(quotas.len(), 2);
        assert_eq!(quotas[0].id, "geminiPro");
        assert_eq!(quotas[0].used_percent, 20.0);
        assert_eq!(quotas[1].id, "claudeWeekly");
    }

    #[test]
    fn gemini_five_hour_window_is_named_like_the_antigravity_app() {
        let value = summary();
        let quotas = parse_quota_summary(&value).unwrap();
        let gemini = quotas.iter().find(|quota| quota.id == "geminiPro").unwrap();
        assert_eq!(gemini.label, "Five Hour");
        let claude = quotas.iter().find(|quota| quota.id == "claude").unwrap();
        assert_eq!(claude.label, "Claude");
    }

    fn summary() -> Value {
        json!({"groups": [
            {"displayName": "Gemini Models", "buckets": [
                {"bucketId": "gemini-5h", "remainingFraction": 0.8, "window": "5h"},
                {"bucketId": "gemini-weekly", "remainingFraction": 0.5, "window": "weekly"}
            ]},
            {"displayName": "Claude and GPT models", "buckets": [
                {"bucketId": "3p-5h", "remainingFraction": 0.7, "window": "5h"},
                {"bucketId": "3p-weekly", "remainingFraction": 0.6, "window": "weekly"}
            ]}
        ]})
    }

    #[test]
    fn summary_orders_session_weekly_then_claude() {
        let quotas = parse_quota_summary(&summary()).unwrap();
        assert_eq!(
            quotas.iter().map(|q| q.id.as_str()).collect::<Vec<_>>(),
            ["geminiPro", "geminiWeekly", "claude", "claudeWeekly"]
        );
        assert_eq!(quotas[1].used_percent, 50.0);
        assert_eq!(quotas[1].period_seconds, 7 * 24 * 60 * 60);
    }

    #[test]
    fn summaries_merge_across_hosts_first_bucket_wins() {
        let daily = json!({"groups": [
            {"displayName": "Gemini Models", "buckets": [
                {"bucketId": "gemini-5h", "remainingFraction": 0.8}
            ]},
            {"displayName": "Claude and GPT models", "buckets": [
                {"bucketId": "3p-5h", "remainingFraction": 0.7}
            ]}
        ]});
        let production = json!({"groups": [
            {"displayName": "Gemini Models", "buckets": [
                {"bucketId": "gemini-5h", "remainingFraction": 0.1},
                {"bucketId": "gemini-weekly", "remainingFraction": 0.5}
            ]}
        ]});
        let quotas = parse_quota_summaries(&[daily, production]).unwrap();
        assert_eq!(
            quotas.iter().map(|q| q.id.as_str()).collect::<Vec<_>>(),
            ["geminiPro", "geminiWeekly", "claude"]
        );
        assert_eq!(quotas[0].used_percent, 20.0);
    }

    #[test]
    fn pools_language_server_models_by_the_worst_remaining_fraction() {
        let value = json!({"userStatus": {
            "userTier": {"name": "Google AI Pro"},
            "cascadeModelConfigData": {"clientModelConfigs": [
                {"label": "Gemini 3 Pro", "quotaInfo": {"remainingFraction": 0.5}},
                {"label": "Gemini Flash", "quotaInfo": {"remainingFraction": 0.8}},
                {"label": "Claude Sonnet", "quotaInfo": {"remainingFraction": 0.7}}
            ]}
        }});
        let (plan, configs) = parse_user_status(&value).unwrap();
        let quotas = build_legacy_quotas(configs);
        assert_eq!(plan.as_deref(), Some("Pro"));
        assert_eq!(
            quotas
                .iter()
                .map(|quota| quota.id.as_str())
                .collect::<Vec<_>>(),
            ["geminiPro", "claude"]
        );
        assert_eq!(quotas[0].used_percent, 50.0);
        assert_eq!(quotas[1].used_percent, 30.0);
    }

    #[test]
    fn command_models_share_pooling_rules() {
        let command = json!({"clientModelConfigs": [
            {"label": "Claude Opus", "quotaInfo": {"remainingFraction": 0.25}}
        ]});
        assert_eq!(
            build_legacy_quotas(parse_command_model_configs(&command).unwrap())[0].id,
            "claude"
        );
    }

    #[test]
    fn parses_the_agy_cli_quota_report() {
        // Shape of `agy -p /quota --output-format json`: the summary travels inside
        // the command envelope, not under a response object.
        let report = json!({
            "command": {
                "name": "/quota",
                "data": {
                    "groups": [{
                        "displayName": "Gemini Models",
                        "buckets": [
                            {"bucketId": "gemini-5h", "remainingFraction": 0.617028, "resetTime": "2026-12-02T15:28:26Z"},
                            {"bucketId": "gemini-weekly", "remainingFraction": 0.64855975, "resetTime": "2026-12-08T10:48:06Z"}
                        ]
                    }, {
                        "displayName": "Claude and GPT models",
                        "buckets": [
                            {"bucketId": "3p-5h", "remainingFraction": 1.0},
                            {"bucketId": "3p-weekly", "remainingFraction": 1.0}
                        ]
                    }]
                }
            }
        });
        let quotas = parse_agy_quota_report(&report).expect("quota report");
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
    }

    #[test]
    fn parses_the_quota_table_the_cli_prints() {
        // The table the Antigravity CLI prints. The number is the remaining share.
        let table = "Quota:\n\
             Gemini Models          Weekly Limit Remaining     62%   2026-12-08 07:48 -03\n\
             Gemini Models          Five Hour Limit Remaining  91%   2026-12-02 17:28 -03\n\
             Claude and GPT models  Weekly Limit Remaining     100%  1969-12-31 21:00 -03\n\
             Claude and GPT models  Five Hour Limit Remaining  100%  1969-12-31 21:00 -03\n";
        let quotas = parse_agy_quota_text(table).expect("quota table");
        assert_eq!(
            quotas
                .iter()
                .map(|quota| quota.id.as_str())
                .collect::<Vec<_>>(),
            ["geminiWeekly", "geminiPro", "claudeWeekly", "claude"]
        );
        assert_eq!(quotas[0].used_percent, 38.0);
        assert_eq!(quotas[1].used_percent, 9.0);
        assert_eq!(quotas[2].used_percent, 0.0);
        assert_eq!(quotas[3].used_percent, 0.0);
        // The untouched pools carry the epoch as their sentinel, so they have no reset.
        assert!(quotas[2].resets_at.is_none());
        assert!(quotas[3].resets_at.is_none());
        assert_eq!(
            quotas[0].resets_at.map(|date| date.to_rfc3339()),
            Some("2026-12-08T10:48:00+00:00".to_string())
        );
    }

    #[test]
    fn a_table_without_a_quota_row_is_not_a_quota() {
        assert!(parse_agy_quota_text("Quota:\n").is_none());
        assert!(parse_agy_quota_text("").is_none());
        assert!(parse_agy_quota_text("Something else entirely\n").is_none());
    }

    #[test]
    fn rejects_a_cli_report_that_is_not_a_quota_command() {
        let chat = json!({"command": {"name": "chat", "data": {"groups": []}}});
        assert!(parse_agy_quota_report(&chat).is_none());

        let empty = json!({"command": {"name": "/quota", "data": {"groups": []}}});
        assert!(parse_agy_quota_report(&empty).is_none());

        let malformed = json!({"command": {"name": "/quota"}});
        assert!(parse_agy_quota_report(&malformed).is_none());
    }
}
