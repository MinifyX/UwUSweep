//! macOS: the `.icns` file an app bundle names in its `Info.plist`.

use std::path::Path;
use std::process::Command;

use crate::icons::IconSource;
use crate::{App, Source};

fn bundle_icon(bundle: &Path) -> Option<IconSource> {
    let resources = bundle.join("Contents/Resources");
    let named = plist::Value::from_file(bundle.join("Contents/Info.plist"))
        .ok()?
        .into_dictionary()?
        .get("CFBundleIconFile")
        .and_then(|v| v.as_string())
        .filter(|f| !f.contains('/'))
        .map(|f| match f.ends_with(".icns") {
            true => resources.join(f),
            false => resources.join(format!("{f}.icns")),
        });
    // Apps that only name an asset catalog usually still ship AppIcon.icns.
    [named, Some(resources.join("AppIcon.icns"))]
        .into_iter()
        .flatten()
        .find(|p| p.is_file())
        .map(IconSource::Icns)
}

pub fn app_icon(app: &App) -> Option<IconSource> {
    match &app.source {
        Source::MacApp { bundle_path, .. } => bundle_icon(bundle_path),
        _ => None,
    }
}

/// The bundle a launch agent's program lives in, if any.
pub fn program_icon(command: &str, _location: &str) -> Option<IconSource> {
    let end = command.find(".app/").map(|i| i + 4).or_else(|| {
        command
            .trim_end()
            .ends_with(".app")
            .then(|| command.trim_end().len())
    })?;
    // The path may hold spaces: try each `/` that starts a word.
    let head = &command[..end];
    head.char_indices()
        .filter(|&(i, c)| c == '/' && (i == 0 || head[..i].ends_with([' ', '"', '\''])))
        .map(|(i, _)| Path::new(&head[i..]))
        .find(|p| p.is_dir())
        .and_then(bundle_icon)
}

/// Old `.icns` files without PNGs inside: `sips` converts them.
pub fn convert_icon(source: &IconSource) -> Option<Vec<u8>> {
    let IconSource::Icns(path) = source else {
        return None;
    };
    let dir = tempfile_dir()?;
    let out = dir.join("icon.png");
    let ok = Command::new("/usr/bin/sips")
        .args(["-s", "format", "png", "-Z", "128"])
        .arg(path)
        .arg("--out")
        .arg(&out)
        .output()
        .is_ok_and(|o| o.status.success());
    let png = ok.then(|| std::fs::read(&out).ok()).flatten();
    let _ = std::fs::remove_dir_all(&dir);
    png
}

fn tempfile_dir() -> Option<std::path::PathBuf> {
    let dir = std::env::temp_dir().join(format!(
        "uwusweep-icon-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}
