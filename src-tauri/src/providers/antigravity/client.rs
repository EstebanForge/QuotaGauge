use reqwest::blocking::Client;
use serde_json::{json, Value};

use super::{discovery::LanguageServer, AntigravityError};

const SERVICE: &str = "exa.language_server_pb.LanguageServerService";

pub struct AntigravityClient {
    local: Client,
}

impl AntigravityClient {
    pub fn new() -> Result<Self, AntigravityError> {
        Ok(Self {
            // Localhost-only client: never follow redirects (the CSRF header could
            // ride to another host) and ignore proxy env vars (the header could leak).
            local: Client::builder()
                .danger_accept_invalid_certs(true)
                .connect_timeout(crate::providers::http::CONNECT_TIMEOUT)
                .timeout(std::time::Duration::from_secs(5))
                .redirect(reqwest::redirect::Policy::none())
                .no_proxy()
                .build()
                .map_err(|_| AntigravityError::Unavailable)?,
        })
    }

    /// Calls a method of the language server that the Antigravity app runs on this
    /// machine. The server belongs to the service itself, so no credential is read
    /// and no service endpoint is called from here.
    pub fn call_language_server(&self, server: &LanguageServer, method: &str) -> Option<Value> {
        let mut endpoints = Vec::new();
        for port in &server.ports {
            endpoints.push(("https", *port));
            endpoints.push(("http", *port));
        }
        if let Some(port) = server.extension_port {
            endpoints.push(("http", port));
        }
        for (scheme, port) in endpoints {
            let url = format!("{scheme}://127.0.0.1:{port}/{SERVICE}/{method}");
            let response = self
                .local
                .post(url)
                .header("Content-Type", "application/json")
                .header("Connect-Protocol-Version", "1")
                .header("x-codeium-csrf-token", &server.csrf)
                .json(&json!({"metadata": {
                    "ideName": "antigravity",
                    "extensionName": "antigravity",
                    "ideVersion": "unknown",
                    "locale": "en"
                }}))
                .send();
            let Ok(response) = response else {
                crate::app_debug!(
                    "http",
                    "antigravity local language-server request unavailable"
                );
                continue;
            };
            crate::app_debug!(
                "http",
                "antigravity local language-server HTTP {}",
                response.status().as_u16()
            );

            if response.status().is_success() {
                if let Ok(body) = response.json() {
                    return Some(body);
                }
            }
        }
        None
    }
}
