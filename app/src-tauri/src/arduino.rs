//! Compiling and uploading through `arduino-cli`.

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use crate::bootloader;

/// `Command` for arduino-cli. On Windows it must not open a console window for every call.
pub(crate) fn cli_command(cli: &Path) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(cli);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Name of the sketch the header belongs to; the folder must have the same name.
const SKETCH: &str = "LEDs_AutoProg";

#[derive(Debug, Clone, Serialize)]
pub struct Status {
    /// Path of arduino-cli, None if it wasn't found
    pub cli: Option<String>,
    pub version: String,
    /// The LEDs_AutoProg sketch of the installed MobaLedLib, None if not installed
    pub sketch: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Port {
    pub address: String,
    pub label: String,
    /// Detected board name, "" if unknown (clones usually are)
    pub board: String,
    pub fqbn: String,
}

/// The PATH as it is now. On Windows a running program keeps the PATH it was started with, so a
/// folder added to PATH afterwards is only found after a restart (#29): read the current user and
/// system PATH from the registry instead.
#[cfg(windows)]
fn current_path() -> Option<std::ffi::OsString> {
    let mut parts: Vec<String> = Vec::new();
    for key in [r"HKCU\Environment", r"HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment"] {
        let mut cmd = Command::new("reg");
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let Ok(out) = cmd.args(["query", key, "/v", "Path"]).output() else { continue };
        if let Some(value) = reg_path_value(&String::from_utf8_lossy(&out.stdout)) {
            parts.push(expand_env(&value));
        }
    }
    // The system part first, as Windows builds PATH; the PATH of this process last
    parts.reverse();
    if let Some(p) = std::env::var_os("PATH") {
        parts.push(p.to_string_lossy().into_owned());
    }
    (!parts.is_empty()).then(|| parts.join(";").into())
}

#[cfg(not(windows))]
fn current_path() -> Option<std::ffi::OsString> {
    std::env::var_os("PATH")
}

/// The value of `Path` in the output of `reg query <key> /v Path`.
#[cfg_attr(not(windows), allow(dead_code))]
fn reg_path_value(out: &str) -> Option<String> {
    out.lines().find_map(|l| {
        let l = l.trim();
        if !l.to_ascii_lowercase().starts_with("path ") {
            return None;
        }
        let i = l.find("REG_")?;
        let rest = &l[i..];
        let value = rest[rest.find(char::is_whitespace)?..].trim();
        (!value.is_empty()).then(|| value.to_string())
    })
}

/// Expands `%NAME%` with the environment of this process (REG_EXPAND_SZ values).
#[cfg_attr(not(windows), allow(dead_code))]
fn expand_env(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(a) = rest.find('%') {
        out.push_str(&rest[..a]);
        let after = &rest[a + 1..];
        match after.find('%') {
            Some(b) if b > 0 => {
                let name = &after[..b];
                match std::env::var(name) {
                    Ok(v) => out.push_str(&v),
                    Err(_) => out.push_str(&format!("%{name}%")),
                }
                rest = &after[b + 1..];
            }
            _ => {
                out.push('%');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn candidates() -> Vec<PathBuf> {
    let mut v = Vec::new();
    let cwd = std::env::current_dir().unwrap_or_default();
    if let Ok(p) = which::which_in("arduino-cli", current_path(), cwd) {
        v.push(p);
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);
    if cfg!(target_os = "macos") {
        v.push("/opt/homebrew/bin/arduino-cli".into());
        v.push("/usr/local/bin/arduino-cli".into());
        v.push("/Applications/Arduino IDE.app/Contents/Resources/app/lib/backend/resources/arduino-cli".into());
    } else if cfg!(target_os = "windows") {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            v.push(
                PathBuf::from(local).join("Programs/Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe"),
            );
        }
        v.push("C:/Program Files/Arduino CLI/arduino-cli.exe".into());
    } else {
        v.push("/usr/bin/arduino-cli".into());
        v.push("/usr/local/bin/arduino-cli".into());
        if let Some(h) = &home {
            v.push(h.join("bin/arduino-cli"));
            v.push(h.join(".local/bin/arduino-cli"));
        }
    }
    v
}

pub fn find_cli() -> Option<PathBuf> {
    candidates().into_iter().find(|p| p.is_file())
}

pub(crate) fn run_json(cli: &Path, args: &[&str]) -> Result<Value, String> {
    let out = cli_command(cli).args(args).output().map_err(|e| format!("arduino-cli: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("arduino-cli output: {e}"))
}

/// A directory setting of arduino-cli. `config get` also gives the defaults; `config dump` of
/// arduino-cli 1.x lists only what is set in its config file, which is empty after a plain install.
fn config_dir(cli: &Path, key: &str) -> Option<PathBuf> {
    if let Some(p) =
        run_json(cli, &["config", "get", key, "--format", "json"]).ok().and_then(|v| v.as_str().map(PathBuf::from))
    {
        return Some(p);
    }
    // older arduino-cli without `config get`
    let v = run_json(cli, &["config", "dump", "--format", "json"]).ok()?;
    let dirs = v.get("config").unwrap_or(&v).get("directories")?;
    dirs.get(key.trim_start_matches("directories.")).and_then(|u| u.as_str()).map(PathBuf::from)
}

/// The Arduino "sketchbook" folder, which contains `libraries/`.
fn user_dir(cli: &Path) -> Option<PathBuf> {
    config_dir(cli, "directories.user")
}

/// The Arduino data folder, which contains the installed board packages and tools (`packages/`).
pub(crate) fn data_dir(cli: &Path) -> Option<PathBuf> {
    config_dir(cli, "directories.data")
}

pub(crate) fn installed_sketch(cli: &Path) -> Option<PathBuf> {
    let lib = user_dir(cli)?.join("libraries");
    // The library folder is "MobaLedLib", the sketch folder is spelled "LEDs_Autoprog"
    for libname in ["MobaLedLib", "Mobaledlib", "mobaledlib"] {
        for dir in ["LEDs_Autoprog", SKETCH] {
            let p = lib.join(libname).join("extras").join(dir);
            if p.join(format!("{SKETCH}.ino")).is_file() {
                return Some(p);
            }
        }
    }
    None
}

pub fn status() -> Status {
    let Some(cli) = find_cli() else {
        return Status { cli: None, version: String::new(), sketch: None };
    };
    let version = run_json(&cli, &["version", "--format", "json"])
        .ok()
        .and_then(|v| v.get("VersionString").and_then(|s| s.as_str()).map(|s| s.to_string()))
        .unwrap_or_default();
    let sketch = installed_sketch(&cli).map(|p| p.display().to_string());
    Status { cli: Some(cli.display().to_string()), version, sketch }
}

pub fn ports() -> Result<Vec<Port>, String> {
    let cli = find_cli().ok_or("arduino-cli was not found")?;
    let v = run_json(&cli, &["board", "list", "--format", "json"])?;
    // arduino-cli >= 1.0 wraps the list in "detected_ports"
    let list = v.get("detected_ports").unwrap_or(&v).as_array().cloned().unwrap_or_default();
    let mut ports = Vec::new();
    for entry in list {
        let port = entry.get("port").unwrap_or(&entry);
        if port.get("protocol").and_then(|p| p.as_str()) != Some("serial") {
            continue;
        }
        let address = port.get("address").and_then(|a| a.as_str()).unwrap_or("").to_string();
        let label = port.get("label").and_then(|a| a.as_str()).unwrap_or(&address).to_string();
        let board = entry.get("matching_boards").and_then(|b| b.as_array()).and_then(|b| b.first());
        ports.push(Port {
            address,
            label,
            board: board.and_then(|b| b.get("name")).and_then(|s| s.as_str()).unwrap_or("").to_string(),
            fqbn: board.and_then(|b| b.get("fqbn")).and_then(|s| s.as_str()).unwrap_or("").to_string(),
        });
    }
    Ok(ports)
}

fn copy_dir(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for e in std::fs::read_dir(src)? {
        let e = e?;
        let target = dst.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &target)?;
        } else {
            std::fs::copy(e.path(), target)?;
        }
    }
    Ok(())
}

/// Copy the sketch into the app's work folder and write the generated header next to it.
fn prepare_sketch(app: &AppHandle, sketch_src: &Path, header: &str) -> Result<PathBuf, String> {
    let work = app.path().app_data_dir().map_err(|e| e.to_string())?.join("build").join(SKETCH);
    if work.exists() {
        std::fs::remove_dir_all(&work).map_err(|e| format!("cleaning {}: {e}", work.display()))?;
    }
    copy_dir(sketch_src, &work).map_err(|e| format!("copying the sketch: {e}"))?;
    std::fs::write(work.join(format!("{SKETCH}.h")), header).map_err(|e| format!("writing the header: {e}"))?;
    Ok(work)
}

/// Ask the Nano on `port` which bootloader it has and return the board type to upload with, as the
/// Excel tool does with "AutoDet" (#34). A changed board type is sent to the window as a
/// "board-detected" event, so the layout keeps it. If no bootloader answers, the upload is tried
/// with the chosen board type, like the Excel tool's "No" answer to its question.
fn check_bootloader(app: &AppHandle, port: &str, fqbn: &str) -> Result<String, String> {
    log(app, format!("› Checking which bootloader the Arduino on {port} has…"));
    match bootloader::detect(&bootloader::Serial { port: port.to_string() }, fqbn) {
        Ok(Some(found)) => {
            let detected = found.fqbn();
            log(app, format!("› Found: {}", found.describe()));
            if detected != fqbn {
                log(app, format!("› Board changed to {detected}"));
                let _ = app.emit("board-detected", detected);
            }
            Ok(detected.to_string())
        }
        Ok(None) => {
            log(
                app,
                format!(
                    "› No bootloader answered on {port}. It may be a broken Arduino or the wrong bootloader; trying the upload anyway with {fqbn}."
                ),
            );
            Ok(fqbn.to_string())
        }
        Err(e) => Err(format!(
            "{port} cannot be opened ({e}). It may be used by another program, such as the serial monitor of the Arduino IDE; close it and try again."
        )),
    }
}

fn log(app: &AppHandle, line: impl Into<String>) {
    let _ = app.emit("build-log", line.into());
}

/// Compile the sketch with the header and, if a port is given, upload it.
/// Output lines are sent to the window as "build-log" events.
pub fn build(app: &AppHandle, header: &str, fqbn: &str, port: Option<&str>) -> Result<(), String> {
    let cli = find_cli().ok_or("arduino-cli was not found. Install it from https://arduino.github.io/arduino-cli/")?;
    let sketch_src = installed_sketch(&cli).ok_or(
        "The MobaLedLib Arduino library is not installed. Install the library bundle from https://github.com/CuriousTimo/MobaLedLib-Libraries",
    )?;
    let work = prepare_sketch(app, &sketch_src, header)?;
    log(app, format!("› Sketch: {}", work.display()));

    let fqbn = match port {
        Some(p) if bootloader::applies_to(fqbn) => check_bootloader(app, p, fqbn)?,
        _ => fqbn.to_string(),
    };
    let mut args: Vec<String> = vec!["compile".into(), "--fqbn".into(), fqbn.clone()];
    if let Some(p) = port {
        args.push("--upload".into());
        args.push("-p".into());
        args.push(p.into());
    }
    args.push(work.display().to_string());
    log(app, format!("› arduino-cli {}", args.join(" ")));

    let mut child = cli_command(&cli)
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("starting arduino-cli: {e}"))?;
    let stderr = child.stderr.take().unwrap();
    let app2 = app.clone();
    let err_thread = std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            log(&app2, line);
        }
    });
    if let Some(stdout) = child.stdout.take() {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            log(app, line);
        }
    }
    let _ = err_thread.join();
    let status = child.wait().map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("arduino-cli failed ({status})"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_path_from_reg_query() {
        let out = "\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\bin;C:\\Tools\\arduino-cli\r\n\r\n";
        assert_eq!(reg_path_value(out).as_deref(), Some("%USERPROFILE%\\bin;C:\\Tools\\arduino-cli"));
        assert_eq!(reg_path_value("ERROR: The system was unable to find the specified registry key"), None);
    }

    #[test]
    fn expands_environment_names() {
        std::env::set_var("MLL_TEST_DIR", "C:\\Users\\x");
        assert_eq!(expand_env("%MLL_TEST_DIR%\\bin;C:\\a"), "C:\\Users\\x\\bin;C:\\a");
        assert_eq!(expand_env("%MLL_NOT_SET%;50%"), "%MLL_NOT_SET%;50%");
    }
}
