//! Linux: icons named by `.desktop` files, looked up in the icon themes
//! (also Flatpak's exported ones) or given as a path (Snap).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use crate::icons::{desktop_icon, theme_index, IconSource};
use crate::scan::home_dir;
use crate::{App, Source};

fn data_dirs() -> Vec<PathBuf> {
    let home = home_dir().unwrap_or_default();
    let mut dirs = vec![home.join(".local/share")];
    let system = std::env::var("XDG_DATA_DIRS")
        .ok()
        .filter(|d| !d.is_empty())
        .unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    dirs.extend(std::env::split_paths(&system));
    dirs.push(home.join(".local/share/flatpak/exports/share"));
    dirs.push("/var/lib/flatpak/exports/share".into());
    dirs.push("/var/lib/snapd/desktop".into());
    dirs.dedup();
    dirs
}

/// All theme icons by name, read once per run.
fn index() -> &'static HashMap<String, PathBuf> {
    static INDEX: OnceLock<HashMap<String, PathBuf>> = OnceLock::new();
    INDEX.get_or_init(|| {
        let mut bases: Vec<PathBuf> = data_dirs().iter().map(|d| d.join("icons")).collect();
        bases.push("/usr/share/pixmaps".into());
        theme_index(&bases)
    })
}

/// An `Icon=` value as a file: a path as it is, a name through the themes.
/// `snap` fills in `${SNAP}`.
fn resolve(icon: &str, snap: Option<&str>) -> Option<IconSource> {
    let icon = match snap {
        Some(name) => icon.replace("${SNAP}", &format!("/snap/{name}/current")),
        None => icon.to_string(),
    };
    let path = Path::new(&icon);
    if path.is_absolute() {
        return path.is_file().then(|| IconSource::Image(path.into()));
    }
    let name = icon
        .strip_suffix(".png")
        .or_else(|| icon.strip_suffix(".svg"))
        .unwrap_or(&icon);
    index().get(name).map(|p| IconSource::Image(p.clone()))
}

fn desktop_file_icon(path: &Path) -> Option<String> {
    desktop_icon(&std::fs::read_to_string(path).ok()?)
}

pub fn app_icon(app: &App) -> Option<IconSource> {
    let snap = match &app.source {
        Source::Snap { name } => Some(name.as_str()),
        _ => None,
    };
    // The app list keeps the stems of its `.desktop` files in the hints.
    let mut names: Vec<&str> = app.hints.iter().map(String::as_str).collect();
    if let Source::Flatpak { app_id, .. } = &app.source {
        names.insert(0, app_id);
    }
    let dirs = data_dirs();
    for name in &names {
        for dir in &dirs {
            let file = dir.join("applications").join(format!("{name}.desktop"));
            if let Some(found) = desktop_file_icon(&file).and_then(|i| resolve(&i, snap)) {
                return Some(found);
            }
        }
    }
    // Flatpaks export their icon under their id.
    names.iter().find_map(|n| resolve(n, snap))
}

pub fn program_icon(command: &str, location: &str) -> Option<IconSource> {
    if location.ends_with(".desktop") {
        if let Some(found) = desktop_file_icon(Path::new(location)).and_then(|i| resolve(&i, None))
        {
            return Some(found);
        }
    }
    let program = command.split_whitespace().next()?;
    let name = Path::new(program.trim_matches(['"', '\''])).file_name()?;
    resolve(&name.to_string_lossy(), None)
}

pub fn convert_icon(_source: &IconSource) -> Option<Vec<u8>> {
    None
}
