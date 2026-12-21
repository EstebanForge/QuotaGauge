use std::time::Duration;

use super::FireworksError;
use crate::providers::http;

const API_BASE_URL: &str = "https://api.fireworks.ai/v1";

pub(crate) use crate::providers::http::EndpointResponse;

pub(crate) struct FireworksClient {
    client: reqwest::blocking::Client,
    base_url: String,
}

impl FireworksClient {
    pub fn new() -> Result<Self, FireworksError> {
        Self::with_base(API_BASE_URL, Duration::from_secs(15))
    }

    fn with_base(base_url: &str, timeout: Duration) -> Result<Self, FireworksError> {
        let client = http::build_client(timeout).map_err(|_| FireworksError::ConnectionFailed)?;
        Ok(Self {
            client,
            base_url: base_url.trim_end_matches('/').to_owned(),
        })
    }

    pub fn fetch_plans(
        &self,
        api_key: &str,
        account_id: &str,
    ) -> Result<EndpointResponse, FireworksError> {
        let url = format!(
            "{}/accounts/{account_id}/nexusPlans?pageSize=10",
            self.base_url
        );
        http::get_json(&self.client, &url, api_key, "fireworks nexus plans")
            .map_err(FireworksError::from)
    }

    pub fn fetch_plan_usage(
        &self,
        api_key: &str,
        account_id: &str,
        user_id: &str,
    ) -> Result<EndpointResponse, FireworksError> {
        let url = format!(
            "{}/accounts/{account_id}/users/{user_id}/nexusPlanUsage",
            self.base_url
        );
        http::get_json(&self.client, &url, api_key, "fireworks nexus plan usage")
            .map_err(FireworksError::from)
    }
}

#[cfg(test)]
impl FireworksClient {
    pub fn for_test(base_url: &str, timeout: Duration) -> Self {
        Self::with_base(base_url, timeout).unwrap()
    }
}

#[cfg(test)]
mod tests {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
        time::Duration,
    };

    use reqwest::StatusCode;
    use serde_json::json;

    use super::FireworksClient;
    use crate::providers::test_http;

    #[test]
    fn fetches_the_active_plans_from_a_test_endpoint() {
        let url = test_http::serve_once(
            200,
            &[],
            r#"{"nexusPlans":[{"tier":"PRO","state":"ACTIVE"}]}"#,
        );
        let client = FireworksClient::for_test(&url, Duration::from_secs(1));
        let response = client.fetch_plans("test-key", "acme").unwrap();
        assert_eq!(response.status, StatusCode::OK);
        assert_eq!(response.body["nexusPlans"][0]["tier"], json!("PRO"));
    }

    #[test]
    fn fetches_plan_usage_from_a_test_endpoint() {
        let url = test_http::serve_once(
            200,
            &[],
            r#"{"monthly":{"usedPercent":12},"rollingWindow":{"usedPercent":40}}"#,
        );
        let client = FireworksClient::for_test(&url, Duration::from_secs(1));
        let response = client.fetch_plan_usage("test-key", "acme", "ana").unwrap();
        assert_eq!(response.status, StatusCode::OK);
        assert_eq!(response.body["monthly"]["usedPercent"], json!(12));
    }

    #[test]
    fn sends_the_bearer_key_to_the_expected_paths() {
        let (url, request) = capture_once("{}");
        let client = FireworksClient::for_test(&url, Duration::from_secs(1));
        let _ = client.fetch_plans("secret-key", "acme");
        let request = request.join().unwrap();
        assert!(
            request.starts_with("GET /accounts/acme/nexusPlans?pageSize=10 HTTP/1.1"),
            "unexpected request: {request}"
        );
        assert!(
            request
                .to_ascii_lowercase()
                .contains("authorization: bearer secret-key"),
            "missing bearer header: {request}"
        );

        let (url, request) = capture_once("{}");
        let client = FireworksClient::for_test(&url, Duration::from_secs(1));
        let _ = client.fetch_plan_usage("secret-key", "acme", "ana");
        let request = request.join().unwrap();
        assert!(
            request.starts_with("GET /accounts/acme/users/ana/nexusPlanUsage HTTP/1.1"),
            "unexpected request: {request}"
        );
        assert!(
            request
                .to_ascii_lowercase()
                .contains("authorization: bearer secret-key"),
            "missing bearer header: {request}"
        );
    }

    fn capture_once(body: &'static str) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("mock listener should bind");
        let address = listener.local_addr().expect("mock address");
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("mock request");
            let mut request = [0_u8; 4096];
            let read = stream.read(&mut request).expect("read request");
            let request = String::from_utf8_lossy(&request[..read]).to_string();
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream
                .write_all(response.as_bytes())
                .expect("write response");
            request
        });
        (format!("http://{address}"), handle)
    }
}
