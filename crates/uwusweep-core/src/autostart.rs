//! Shared parsing for autostart entries: XDG `.desktop` files (also used for
//! the Linux app list) and the override that switches one off or on; the
//! startup impact guess and the list order for every system.

use std::path::Path;

use crate::{AutostartEntry, Impact};

/// Bytes a program brings along from which its start counts as medium/high.
const MEDIUM: u64 = 10_000_000;
const HIGH: u64 = 100_000_000;

/// Folders many programs share; there only the file itself counts.
const SHARED_DIRS: &[&str] = &["bin", "sbin", "libexec", "system32", "syswow64", "windows"];

pub fn impact_of(bytes: Option<u64>) -> Impact {
    match bytes {
        Some(b) if b >= HIGH => Impact::High,
        Some(b) if b >= MEDIUM => Impact::Medium,
        _ => Impact::Low,
    }
}

/// What a program loads at its start, roughly: its `.app` bundle or its own
/// folder (Electron and launcher-style apps keep the big part next to a small
/// exe), else the file alone. `None` when it does not exist.
// shortcut: a size guess, not a measurement like Task Manager's; use the
// system's startup data where it can be read.
pub fn program_weight(exe: &Path) -> Option<u64> {
    let meta = std::fs::metadata(exe).ok()?;
    let bundle = exe
        .ancestors()
        .find(|a| a.extension().is_some_and(|e| e.eq_ignore_ascii_case("app")));
    let dir = match (bundle, exe.parent()) {
        (Some(b), _) => b,
        (None, Some(p))
            if p.parent().is_some()
                && !p.file_name().is_some_and(|n| {
                    SHARED_DIRS.contains(&n.to_string_lossy().to_ascii_lowercase().as_str())
                }) =>
        {
            p
        }
        _ => return Some(meta.len()),
    };
    // Stop as soon as it is clearly high, and after a bounded walk (a Steam
    // folder with games below it).
    let mut sum = 0u64;
    for e in walkdir::WalkDir::new(dir)
        .max_depth(4)
        .into_iter()
        .flatten()
        .take(20_000)
    {
        sum += e
            .metadata()
            .map(|m| if m.is_file() { m.len() } else { 0 })
            .unwrap_or(0);
        if sum >= HIGH {
            break;
        }
    }
    Some(sum.max(meta.len()))
}

/// Fills in the impact from each program and sorts: high impact first, then
/// by name.
pub fn finish(mut entries: Vec<AutostartEntry>) -> Vec<AutostartEntry> {
    for e in &mut entries {
        e.impact = impact_of(e.exe.as_deref().and_then(|x| program_weight(Path::new(x))));
    }
    entries.sort_by(|a, b| {
        b.impact
            .cmp(&a.impact)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries
}

/// The `.app` bundle's name when the program lives in one:
/// `/Applications/Some Tool.app/Contents/MacOS/x` → `Some Tool`.
pub fn bundle_name(exe: &str) -> Option<String> {
    Path::new(exe)
        .ancestors()
        .find(|a| a.extension().is_some_and(|e| e == "app"))
        .and_then(|a| a.file_stem())
        .map(|n| n.to_string_lossy().into_owned())
}

/// The keys of a `[Desktop Entry]` group that UwUSweep reads.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DesktopEntry {
    pub name: Option<String>,
    pub exec: Option<String>,
    /// `Type=`, usually `Application`.
    pub kind: Option<String>,
    pub hidden: bool,
    pub no_display: bool,
    /// `X-GNOME-Autostart-enabled`, true when missing.
    pub autostart_enabled: bool,
}

impl DesktopEntry {
    /// Does it start at login? (`OnlyShowIn` is ignored: it depends on the
    /// desktop, and turning an entry off works the same everywhere.)
    pub fn is_active(&self) -> bool {
        !self.hidden && self.autostart_enabled
    }
}

fn is_true(v: &str) -> bool {
    v.trim().eq_ignore_ascii_case("true")
}

/// Reads the `[Desktop Entry]` group; localised keys (`Name[de]`) and other
/// groups (`[Desktop Action …]`) are skipped.
pub fn parse_desktop(text: &str) -> DesktopEntry {
    let mut e = DesktopEntry {
        autostart_enabled: true,
        ..Default::default()
    };
    let mut in_main = false;
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            in_main = line == "[Desktop Entry]";
            continue;
        }
        if !in_main || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim();
        match key.trim() {
            "Name" => e.name = Some(value.to_string()),
            "Exec" => e.exec = Some(value.to_string()),
            "Type" => e.kind = Some(value.to_string()),
            "Hidden" => e.hidden = is_true(value),
            "NoDisplay" => e.no_display = is_true(value),
            "X-GNOME-Autostart-enabled" => e.autostart_enabled = is_true(value),
            _ => {}
        }
    }
    e
}

/// `Exec` without the field codes (`%u`, `%F`…), for showing.
pub fn exec_display(exec: &str) -> String {
    exec.split_whitespace()
        .filter(|t| !(t.len() == 2 && t.starts_with('%')))
        .collect::<Vec<_>>()
        .join(" ")
}

/// The program from `Exec`: `env A=b /opt/x/bin/tool --flag` → `/opt/x/bin/tool`.
pub fn exec_path(exec: &str) -> Option<&str> {
    exec.split_whitespace()
        .map(|t| t.trim_matches(['"', '\'']))
        .find(|t| *t != "env" && !t.contains('=') && !t.starts_with('-'))
}

/// The program's file name from `Exec`: `env A=b /opt/x/bin/tool --flag` → `tool`.
pub fn exec_program(exec: &str) -> Option<String> {
    let base = exec_path(exec)?.rsplit('/').next()?;
    (!base.is_empty()).then(|| base.to_string())
}

/// The text of a user override: the original entry (when known) with
/// `Hidden` and `X-GNOME-Autostart-enabled` set, so both the spec and GNOME
/// see it.
pub fn write_override(original: Option<&str>, enabled: bool) -> String {
    let text = original.unwrap_or("[Desktop Entry]\nType=Application\n");
    let text = set_key(text, "Hidden", if enabled { "false" } else { "true" });
    set_key(
        &text,
        "X-GNOME-Autostart-enabled",
        if enabled { "true" } else { "false" },
    )
}

/// Sets `key=value` in the `[Desktop Entry]` group, replacing it or adding it
/// at the group's end.
pub fn set_key(text: &str, key: &str, value: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut in_main = false;
    let mut seen_main = false;
    let mut done = false;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with('[') {
            if in_main && !done {
                out.push(format!("{key}={value}"));
                done = true;
            }
            in_main = t == "[Desktop Entry]";
            seen_main |= in_main;
        } else if in_main && t.split_once('=').is_some_and(|(k, _)| k.trim() == key) {
            if !done {
                out.push(format!("{key}={value}"));
                done = true;
            }
            continue;
        }
        out.push(line.to_string());
    }
    if !done {
        if !seen_main {
            out.insert(0, "[Desktop Entry]".into());
        }
        if in_main || !seen_main {
            out.push(format!("{key}={value}"));
        }
    }
    let mut s = out.join("\n");
    s.push('\n');
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "# comment\n[Desktop Entry]\nType=Application\nName=Some Tool\nName[de]=Ein Werkzeug\nExec=env FOO=1 /opt/some/bin/some-tool --minimized %U\nOnlyShowIn=GNOME;\nX-GNOME-Autostart-enabled=false\n\n[Desktop Action new]\nName=New\nExec=other\n";

    #[test]
    fn parses() {
        let e = parse_desktop(SAMPLE);
        assert_eq!(e.name.as_deref(), Some("Some Tool"));
        assert_eq!(e.kind.as_deref(), Some("Application"));
        assert!(!e.hidden && !e.autostart_enabled && !e.is_active());
        let exec = e.exec.unwrap();
        assert_eq!(
            exec_display(&exec),
            "env FOO=1 /opt/some/bin/some-tool --minimized"
        );
        assert_eq!(exec_program(&exec).as_deref(), Some("some-tool"));
        assert!(parse_desktop("[Desktop Entry]\nHidden=true\n").hidden);
        assert!(parse_desktop("[Desktop Entry]\nName=x\n").is_active());
    }

    fn entry(name: &str, exe: Option<String>) -> AutostartEntry {
        AutostartEntry {
            id: name.into(),
            name: name.into(),
            command: String::new(),
            place: crate::AutostartPlace::Xdg,
            location: String::new(),
            enabled: true,
            needs_admin: false,
            exe,
            impact: Impact::High,
        }
    }

    #[test]
    fn impact_and_order() {
        assert_eq!(impact_of(None), Impact::Low);
        assert_eq!(impact_of(Some(MEDIUM)), Impact::Medium);
        assert_eq!(impact_of(Some(HIGH + 1)), Impact::High);

        let dir = tempfile::tempdir().unwrap();
        let tool = dir.path().join("tool");
        std::fs::create_dir(&tool).unwrap();
        let exe = tool.join("launcher");
        std::fs::write(&exe, b"x").unwrap();
        // The folder's other files count: a small launcher next to a big app.
        std::fs::File::create(tool.join("big.pak"))
            .unwrap()
            .set_len(MEDIUM)
            .unwrap();
        assert!(program_weight(&exe).unwrap() >= MEDIUM);
        // In a shared folder only the file itself counts.
        let bin = dir.path().join("bin");
        std::fs::create_dir(&bin).unwrap();
        std::fs::write(bin.join("small"), b"xy").unwrap();
        std::fs::File::create(bin.join("other"))
            .unwrap()
            .set_len(HIGH)
            .unwrap();
        assert_eq!(program_weight(&bin.join("small")), Some(2));
        assert_eq!(program_weight(&dir.path().join("missing")), None);

        let s = |p: &Path| Some(p.to_string_lossy().into_owned());
        let list = finish(vec![
            entry("b", s(&bin.join("small"))),
            entry("gone", s(&dir.path().join("missing"))),
            entry("Tool", s(&exe)),
            entry("a", None),
        ]);
        let names: Vec<_> = list.iter().map(|e| (e.name.as_str(), e.impact)).collect();
        assert_eq!(
            names,
            [
                ("Tool", Impact::Medium),
                ("a", Impact::Low),
                ("b", Impact::Low),
                ("gone", Impact::Low)
            ]
        );
        assert_eq!(
            bundle_name("/Applications/Some Tool.app/Contents/MacOS/x").as_deref(),
            Some("Some Tool")
        );
        assert_eq!(bundle_name("/usr/bin/x"), None);
    }

    #[test]
    fn overrides() {
        let on = write_override(Some(SAMPLE), true);
        let e = parse_desktop(&on);
        assert!(e.is_active(), "{on}");
        assert_eq!(e.name.as_deref(), Some("Some Tool"));
        assert_eq!(on.matches("X-GNOME-Autostart-enabled").count(), 1);
        assert!(on.contains("[Desktop Action new]\nName=New"));
        // The new key lands in the main group, before the action group.
        assert!(on.find("Hidden=false").unwrap() < on.find("[Desktop Action").unwrap());
        let off = write_override(Some(&on), false);
        assert!(parse_desktop(&off).hidden && !parse_desktop(&off).is_active());
        assert!(!parse_desktop(&write_override(None, false)).is_active());
        assert!(parse_desktop(&write_override(Some("Name=odd\n"), true)).is_active());
    }
}
