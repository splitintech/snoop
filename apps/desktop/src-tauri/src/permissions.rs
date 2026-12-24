use serde_json::{json, Value};
use std::{ffi::c_void, process::Command};

// AEDataModel.h uses two-byte packing on Darwin, including on arm64.
#[repr(C, packed(2))]
struct Descriptor {
    kind: u32,
    data: *mut c_void,
}
#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> bool;
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn AECreateDesc(kind: u32, data: *const u8, length: isize, result: *mut Descriptor) -> i16;
    fn AEDisposeDesc(desc: *mut Descriptor) -> i16;
    fn AEDeterminePermissionToAutomateTarget(
        target: *const Descriptor,
        class: u32,
        event: u32,
        ask: u8,
    ) -> i32;
}

fn automation(id: &str, ask: bool) -> &'static str {
    let mut target = Descriptor {
        kind: 0,
        data: std::ptr::null_mut(),
    };
    let any = u32::from_be_bytes(*b"****");
    // Apple Event Manager copies the bundle id and owns the descriptor until disposal.
    unsafe {
        if AECreateDesc(
            u32::from_be_bytes(*b"bund"),
            id.as_ptr(),
            id.len() as isize,
            &mut target,
        ) != 0
        {
            return "unknown";
        }
        let status = AEDeterminePermissionToAutomateTarget(&target, any, any, u8::from(ask));
        AEDisposeDesc(&mut target);
        match status {
            0 => "granted",
            -1743 => "denied",
            -1744 => "not requested",
            -600 => "app closed",
            _ => "unknown",
        }
    }
}
#[tauri::command]
pub async fn permissions(request: bool) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        json!({"accessibility":unsafe{ AXIsProcessTrusted() },
          "screenCapture":unsafe{ CGPreflightScreenCaptureAccess() },
          "garageBand":automation("com.apple.garageband10",request),
          "systemEvents":automation("com.apple.systemevents",request)})
    })
    .await
    .map_err(|_| "Permission check failed".into())
}
#[tauri::command]
pub fn settings(pane: &str) -> Result<(), String> {
    let key = match pane {
        "accessibility" => "Accessibility",
        "automation" => "Automation",
        "screenCapture" => "ScreenCapture",
        _ => return Err("Unknown pane".into()),
    };
    let url = format!("x-apple.systempreferences:com.apple.preference.security?Privacy_{key}");
    if Command::new("/usr/bin/open")
        .arg(url)
        .status()
        .is_ok_and(|s| s.success())
    {
        Ok(())
    } else {
        Err("Open System Settings → Privacy & Security.".into())
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn apple_event_descriptor_matches_the_macos_abi() {
        assert_eq!(std::mem::offset_of!(super::Descriptor, data), 4);
        assert_eq!(std::mem::size_of::<super::Descriptor>(), 12);
    }
    #[test]
    fn no_arbitrary_urls() {
        assert!(super::settings("https://example.com").is_err());
    }
}
