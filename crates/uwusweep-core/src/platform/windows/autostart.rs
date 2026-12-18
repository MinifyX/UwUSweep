//! Run keys and Startup folders, switched on and off like Task Manager does:
//! through `Explorer\StartupApproved`, leaving the entry itself alone. Also
//! services (`sc config`, the old start mode kept in the service's key) and
//! logon/boot scheduled tasks (`schtasks /change`).

use std::path::Path;
use std::time::Duration;

use windows_sys::Win32::UI::Shell::{FOLDERID_CommonStartup, FOLDERID_Startup};
use winreg::enums::*;
use winreg::types::FromRegValue;

use super::registry::{hive_of, open};
use super::{capture, known_folder, wp};
use crate::autostart::finish;
use crate::{AutostartEntry, AutostartPlace, Error, Result};

fn expand(s: &str) -> String {
    wp::expand_env(s, |n| std::env::var(n).ok())
}

const APPROVED: &str = r"Microsoft\Windows\CurrentVersion\Explorer\StartupApproved";

/// (place, id prefix, hive, key below the hive, StartupApproved subkey)
const RUN: [(AutostartPlace, &str, &str, &str, &str); 3] = [
    (
        AutostartPlace::RunUser,
        "run:HKCU",
        "HKCU",
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        "Run",
    ),
    (
        AutostartPlace::RunMachine,
        "run:HKLM",
        "HKLM",
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run",
        "Run",
    ),
    (
        AutostartPlace::RunMachine,
        "run32:HKLM",
        "HKLM",
        r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run",
        "Run32",
    ),
];

fn approved_path(hive: &str, sub: &str) -> String {
    let root = if hive == "HKLM" {
        "SOFTWARE"
    } else {
        "Software"
    };
    format!(r"{hive}\{root}\{APPROVED}\{sub}")
}

fn is_enabled(hive: &str, sub: &str, value: &str) -> bool {
    let blob = open(&approved_path(hive, sub), KEY_READ)
        .ok()
        .and_then(|k| k.get_raw_value(value).ok());
    wp::approved_enabled(blob.as_ref().map(|v| v.bytes.as_slice()))
}

pub fn autostart_list() -> Result<Vec<AutostartEntry>> {
    let mut out = Vec::new();
    for (place, prefix, hive, key, sub) in RUN {
        let location = format!(r"{hive}\{key}");
        let Ok(k) = open(&location, KEY_READ) else {
            continue;
        };
        for (name, value) in k.enum_values().flatten() {
            let Ok(command) = String::from_reg_value(&value) else {
                continue;
            };
            let (exe, _) = wp::split_command_line(&expand(&command));
            out.push(AutostartEntry {
                id: format!("{prefix}:{name}"),
                enabled: is_enabled(hive, sub, &name),
                name,
                command,
                place,
                location: location.clone(),
                needs_admin: hive == "HKLM",
                exe: Some(exe),
                impact: Default::default(),
            });
        }
    }
    let folders = [
        (
            AutostartPlace::StartupUser,
            "startup:user",
            "HKCU",
            known_folder(&FOLDERID_Startup),
        ),
        (
            AutostartPlace::StartupCommon,
            "startup:common",
            "HKLM",
            known_folder(&FOLDERID_CommonStartup),
        ),
    ];
    for (place, prefix, hive, dir) in folders {
        let Some(Ok(entries)) = dir.map(std::fs::read_dir) else {
            continue;
        };
        for path in entries.flatten().map(|e| e.path()) {
            let ext = path
                .extension()
                .map(|e| e.to_string_lossy().to_ascii_lowercase());
            if !matches!(ext.as_deref(), Some("lnk" | "exe" | "bat" | "cmd")) {
                continue;
            }
            let file = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            let name = path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            let command = path.to_string_lossy().into_owned();
            out.push(AutostartEntry {
                id: format!("{prefix}:{file}"),
                enabled: is_enabled(hive, "StartupFolder", &file),
                name,
                location: command.clone(),
                // shortcut: the `.lnk` itself (its icon is the target's, its
                // impact stays low); resolve the target via IShellLink if the
                // impact guess matters there.
                exe: Some(command.clone()),
                command,
                place,
                needs_admin: hive == "HKLM",
                impact: Default::default(),
            });
        }
    }
    out.extend(services());
    out.extend(tasks());
    for e in &mut out {
        e.exe = e.exe.take().filter(|x| Path::new(x).is_file());
    }
    Ok(finish(out))
}

fn services() -> Vec<AutostartEntry> {
    let Ok(root) = open(wp::SERVICES_KEY, KEY_READ) else {
        return Vec::new();
    };
    let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    root.enum_keys()
        .flatten()
        .filter_map(|name| {
            let k = root.open_subkey_with_flags(&name, KEY_READ).ok()?;
            let s = wp::ServiceKey {
                display_name: k.get_value("DisplayName").ok(),
                kind: k.get_value("Type").ok()?,
                start: k.get_value("Start").ok()?,
                saved_start: k.get_value(wp::SAVED_START).ok(),
                image_path: k
                    .get_value::<String, _>("ImagePath")
                    .ok()
                    .map(|p| expand(&p)),
                name,
            };
            wp::service_entry(&s, &system_root)
        })
        .collect()
}

fn tasks() -> Vec<AutostartEntry> {
    capture(
        &wp::powershell_argv(wp::TASKS_SCRIPT),
        Duration::from_secs(30),
    )
    .map(|o| wp::parse_tasks_json(&o.stdout))
    .unwrap_or_default()
    .iter()
    .map(|t| wp::task_entry(t, expand))
    .collect()
}

/// Runs a system tool and turns a non-zero exit into an error with its output.
fn run(argv: &[&str]) -> Result<()> {
    let argv: Vec<String> = argv.iter().map(|s| s.to_string()).collect();
    let o = capture(&argv, Duration::from_secs(60))
        .ok_or_else(|| Error::Failed(format!("{} did not finish", argv[0])))?;
    if o.code == Some(0) {
        Ok(())
    } else {
        let msg = if o.stdout.trim().is_empty() {
            o.stderr
        } else {
            o.stdout
        };
        Err(Error::Failed(format!("{}: {}", argv[0], msg.trim())))
    }
}

fn service_set(entry: &AutostartEntry, enabled: bool) -> Result<()> {
    let name = entry
        .id
        .strip_prefix("service:")
        .ok_or_else(|| Error::Failed("Not a service entry.".into()))?;
    let key = open(&entry.location, KEY_READ | KEY_SET_VALUE)?;
    if enabled {
        let saved: String = key.get_value(wp::SAVED_START).unwrap_or_default();
        let mode = if saved == "delayed-auto" {
            "delayed-auto"
        } else {
            "auto"
        };
        run(&["sc.exe", "config", name, "start=", mode])?;
        let _ = key.delete_value(wp::SAVED_START);
    } else {
        let delayed: u32 = key.get_value("DelayedAutostart").unwrap_or(0);
        let mode = if delayed == 1 { "delayed-auto" } else { "auto" };
        // Kept first, so a service that is off can always be found again.
        key.set_value(wp::SAVED_START, &mode)?;
        if let Err(e) = run(&["sc.exe", "config", name, "start=", "disabled"]) {
            let _ = key.delete_value(wp::SAVED_START);
            return Err(e);
        }
    }
    Ok(())
}

pub fn autostart_set(entry: &AutostartEntry, enabled: bool) -> Result<()> {
    let file_name = || {
        Path::new(&entry.location)
            .file_name()
            .map(|f| f.to_string_lossy().into_owned())
            .ok_or_else(|| Error::Failed("Not a Startup folder entry.".into()))
    };
    let (hive, sub, value) = match entry.place {
        AutostartPlace::RunUser => ("HKCU", "Run", entry.name.clone()),
        AutostartPlace::RunMachine
            if entry.location.to_ascii_lowercase().contains("wow6432node") =>
        {
            ("HKLM", "Run32", entry.name.clone())
        }
        AutostartPlace::RunMachine => ("HKLM", "Run", entry.name.clone()),
        AutostartPlace::StartupUser => ("HKCU", "StartupFolder", file_name()?),
        AutostartPlace::StartupCommon => ("HKLM", "StartupFolder", file_name()?),
        AutostartPlace::Service => return service_set(entry, enabled),
        AutostartPlace::ScheduledTask => {
            let flag = if enabled { "/enable" } else { "/disable" };
            return run(&["schtasks.exe", "/change", "/tn", &entry.location, flag]);
        }
        _ => return Err(Error::Unsupported),
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    let bytes = wp::approved_bytes(enabled, wp::filetime(now.as_secs(), now.subsec_nanos()));
    let path = approved_path(hive, sub);
    let rest = path.split_once('\\').map(|(_, r)| r).unwrap_or_default();
    let (key, _) = hive_of(hive).create_subkey_with_flags(rest, KEY_SET_VALUE | KEY_WOW64_64KEY)?;
    key.set_raw_value(
        &value,
        &winreg::RegValue {
            bytes: bytes.to_vec(),
            vtype: REG_BINARY,
        },
    )?;
    Ok(())
}
