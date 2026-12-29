use reqwest::{Client, Method};
use serde::Deserialize;
use serde_json::Value;
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, BufReader},
    process::{Child, Command},
    time::timeout,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Handshake {
    port: u16,
    token: String,
}

fn handshake(line: &str) -> Result<Handshake, String> {
    let h: Handshake = serde_json::from_str(line).map_err(|_| "Unexpected host response")?;
    if h.port == 0 || !digest(&h.token) {
        return Err("Invalid local credentials".into());
    }
    Ok(h)
}

fn digest(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn allowed(method: &str, path: &str) -> bool {
    let parts: Vec<_> = path.split('/').collect();
    match (method, parts.as_slice()) {
        ("GET" | "POST", ["", "v1", "studio"]) => true,
        ("GET", ["", "v1", "tools" | "actions" | "models"]) => true,
        ("POST", ["", "v1", "commands" | "call" | "chat" | "models"]) => true,
        ("POST", ["", "v1", "music", "settings"] | ["", "v1", "models", "discover"]) => true,
        ("GET", ["", "v1", "actions", id] | ["", "v1", "actions", id, "preview"])
        | ("POST", ["", "v1", "actions", id, "approve" | "cancel"]) => digest(id),
        ("POST", ["", "v1", "models", id, "select" | "probe" | "rotate"])
        | ("DELETE", ["", "v1", "models", id]) => {
            !id.is_empty()
                && id.len() <= 48
                && id
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_')
        }
        _ => false,
    }
}

#[derive(Clone)]
pub struct Connection {
    client: Client,
    port: u16,
    token: String,
}

impl Connection {
    pub async fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, String> {
        if !allowed(method, path) || (method == "POST") != body.is_some() {
            return Err("Unsupported studio request".into());
        }
        let url = format!("http://127.0.0.1:{}{}", self.port, path);
        let mut req = self
            .client
            .request(
                Method::from_bytes(method.as_bytes()).map_err(|_| "Invalid method")?,
                url,
            )
            .bearer_auth(&self.token);
        if let Some(value) = body {
            req = req.json(&value)
        }
        let mut response = req
            .send()
            .await
            .map_err(|_| "Host disconnected. Check Activity before retrying a change.")?;
        let mut buf = Vec::new();
        while let Some(bytes) = response
            .chunk()
            .await
            .map_err(|_| "Incomplete reply. Check Activity before retrying.")?
        {
            if buf.len() + bytes.len() > 32 * 1024 * 1024 {
                return Err("Reply too large. Check Activity for the outcome.".into());
            }
            buf.extend_from_slice(&bytes);
        }
        let data: Value = serde_json::from_slice(&buf).map_err(|_| "Unreadable host reply")?;
        if !response.status().is_success() {
            return Err(data
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("Request rejected")
                .to_string());
        }
        Ok(data)
    }
}
fn worker_keys(smoke: bool, qualifying: bool) -> &'static [&'static str] {
    if smoke || qualifying {
        return &[];
    }
    &[
        "SNOOP_ENABLE_GB_MODELS",
        "SNOOP_GB_MODELS_DIR",
        "SNOOP_GB_ENGINE_DIR",
        "SNOOP_ENABLE_LMMS_VST3",
        "LMMS_VST3_PYTHON",
        "LMMS_SURGE_XT_VST3",
        "LMMS_DECENT_SAMPLER_VST3",
        "LMMS_ATELIER_DSP",
        "LMMS_ATELIER_INSTRUMENTS",
        "LMMS_SAMPLE_LIBRARIES",
    ]
}

pub struct Host {
    child: Child,
    pub connection: Connection,
}

impl Host {
    pub async fn start(dir: &Path, smoke: bool) -> Result<Self, String> {
        let node = dir.join("node");
        let entry = dir.join("sidecar.mjs");
        if !node.is_file() || !entry.is_file() {
            return Err("Missing Node runtime. Rebuild Snoop.app.".into());
        }
        let mut command = Command::new(node);
        // Finder launches with a different environment than a terminal. Do not inherit
        // NODE_OPTIONS, module search paths, injected loaders or host credentials.
        command.env_clear().env(
            "PATH",
            "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
        );
        for key in [
            "HOME",
            "USER",
            "TMPDIR",
            "LANG",
            "LC_ALL",
            "TZ",
            "LMMS_WORKSPACE",
            "LMMS_EXECUTABLE",
            "LMMS_FFMPEG",
            "SNOOP_LMMS_BRIDGE_SOCKET",
            "SNOOP_SONGS_DIR",
            "SNOOP_STATE_DIR",
            "MPC_BEATS_APP",
            "SNOOP_AKAI_DIR",
            "GARAGEBAND_MCP_DIR",
        ] {
            if let Some(v) = std::env::var_os(key) {
                command.env(key, v);
            }
        }
        // Optional local workers are only available in an ordinary owner launch.
        // Smoke and qualification runs must remain isolated from configured models.
        let qualifying = std::env::args().any(|arg| arg == "--qualify");
        for key in worker_keys(smoke, qualifying) {
            if let Some(v) = std::env::var_os(key) {
                command.env(key, v);
            }
        }
        if !smoke && qualifying {
            let root =
                std::env::var_os("SNOOP_QUALIFICATION_DIR").ok_or("No qualification workspace")?;
            command.env("SNOOP_QUALIFICATION_DIR", root);
        }
        if smoke {
            command.env("SNOOP_EPHEMERAL", "1");
            for key in [
                "LMMS_WORKSPACE",
                "LMMS_EXECUTABLE",
                "LMMS_FFMPEG",
                "SNOOP_LMMS_BRIDGE_SOCKET",
                "MPC_BEATS_APP",
                "SNOOP_STATE_DIR",
                "SNOOP_SONGS_DIR",
                "SNOOP_AKAI_DIR",
                "GARAGEBAND_MCP_DIR",
            ] {
                command.env_remove(key);
            }
        }
        let mut child = command
            .arg(entry)
            .current_dir(dir)
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|_| "Could not start bundled Node")?;
        let mut line = String::new();
        let mut reader = BufReader::new(child.stdout.take().ok_or("No startup pipe")?.take(512));
        timeout(Duration::from_secs(60), reader.read_line(&mut line))
            .await
            .map_err(|_| "Snoop host startup timed out")?
            .map_err(|_| "Host startup failed")?;
        if line.is_empty() {
            return Err(
                "Host unavailable. Close any running Snoop host and check Keychain access.".into(),
            );
        }
        let h = handshake(&line)?;
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(180))
            .build()
            .map_err(|_| "Cannot initialize local client")?;
        Ok(Self {
            child,
            connection: Connection {
                client,
                token: h.token,
                port: h.port,
            },
        })
    }
    pub fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
    pub async fn stop(mut self) {
        drop(self.child.stdin.take());
        if timeout(Duration::from_secs(8), self.child.wait())
            .await
            .is_err()
        {
            let _ = self.child.kill().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn allow_only_studio_routes() {
        let id = "a".repeat(64);
        for (method, path) in [
            ("GET", "/v1/tools"),
            ("GET", "/v1/studio"),
            ("POST", "/v1/studio"),
            ("POST", "/v1/chat"),
            ("POST", "/v1/models/home/probe"),
            ("POST", "/v1/models/home/rotate"),
            ("POST", "/v1/music/settings"),
            ("GET", &format!("/v1/actions/{id}/preview")),
            ("POST", &format!("/v1/actions/{id}/approve")),
        ] {
            assert!(allowed(method, path));
        }
        for path in [
            "//remote/v1/chat",
            "http://localhost/v1/call",
            "/v1/policies",
            "/v1/models/../probe",
            "/v1/models/foo%2f/select",
            "/v1/actions/abc/approve",
            "/v1/chat?x=y",
            "/v1/tools",
        ] {
            assert!(!allowed("POST", path));
        }
        assert!(!allowed("GET", &format!("/v1/actions/{id}/approve")));
        assert!(!allowed("GET", "/v1/models/home/rotate"));
        assert!(!allowed("POST", "/v1/models/../rotate"));
    }
    #[test]
    fn worker_configuration_is_owner_only() {
        for key in [
            "LMMS_ATELIER_DSP",
            "LMMS_ATELIER_INSTRUMENTS",
            "LMMS_SAMPLE_LIBRARIES",
            "SNOOP_ENABLE_LMMS_VST3",
        ] {
            assert!(super::worker_keys(false, false).contains(&key));
        }
        for (smoke, qualifying) in [(true, false), (true, true), (false, true)] {
            assert!(super::worker_keys(smoke, qualifying).is_empty());
        }
    }
    #[test]
    fn validate_private_handshake() {
        let line = serde_json::json!({"port":8080,"token":"a".repeat(64)}).to_string();
        assert!(handshake(&line).is_ok());
        assert!(handshake(&line.replace("8080", "0")).is_err());
        assert!(handshake(&line.replace("aaaa", "zzzz")).is_err());
        assert!(handshake("{}").is_err());
    }
}
