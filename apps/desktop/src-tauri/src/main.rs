mod permissions;
mod runtime;
use runtime::Host;
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use tokio::sync::Mutex;

#[derive(Default)]
struct Studio(Mutex<Option<Host>>);

fn testing() -> bool {
    std::env::args().any(|s| s == "--smoke-test")
}

#[tauri::command]
async fn host_request(
    app: AppHandle,
    state: State<'_, Studio>,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    let connection = {
        let mut host = state.0.lock().await;
        if host.is_none() {
            let dir = if cfg!(debug_assertions) {
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("runtime")
            } else {
                app.path()
                    .resource_dir()
                    .map_err(|_| "Missing resources")?
                    .join("runtime")
            };
            *host = Some(Host::start(&dir, testing()).await?);
        }
        let service = host.as_mut().ok_or("Host unavailable")?;
        if !service.alive() {
            *host = None;
            return Err("The host exited. Refresh the studio and inspect Activity.".into());
        }
        service.connection.clone()
    };
    connection.request(&method, &path, body).await
}

/// Only the fixed, bundled document can be opened from Studio.
#[tauri::command]
fn open_manual(app: AppHandle) -> Result<(), String> {
    let root = if cfg!(debug_assertions) {
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
    } else {
        app.path()
            .resource_dir()
            .map_err(|_| "Missing app resources.")?
    };
    let manual = root.join("runtime").join("Snoop-Manual.pdf");
    if !manual.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return Err("The manual is missing. Reinstall Snoop from the disk image.".into());
    }
    if std::process::Command::new("/usr/bin/open")
        .args(["-a", "Preview"])
        .arg(&manual)
        .status()
        .is_ok_and(|status| status.success())
    {
        Ok(())
    } else {
        Err("Couldn’t open the manual in Preview. Check that Preview is available.".into())
    }
}

#[tauri::command]
fn studio_ready(app: AppHandle, tools: usize) {
    if testing() {
        println!("Snoop WebView connected to {tools} tools");
        app.exit(if tools > 0 { 0 } else { 1 });
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            if testing() {
                println!("Snoop smoke PID {}", std::process::id());
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(90));
                    eprintln!("Snoop studio readiness timeout");
                    handle.exit(1);
                });
            }
            Ok(())
        })
        .manage(Studio::default())
        .invoke_handler(tauri::generate_handler![
            host_request,
            permissions::permissions,
            permissions::settings,
            open_manual,
            studio_ready
        ])
        .build(tauri::generate_context!())
        .expect("Cannot launch Snoop")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                tauri::async_runtime::block_on(async {
                    if let Some(host) = app.state::<Studio>().0.lock().await.take() {
                        host.stop().await;
                    }
                });
            }
        });
}
