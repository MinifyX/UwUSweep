//! Starting a setup for an install watch, the way a double-click would.

use std::path::Path;

use crate::Result;

/// Starts the setup at `path` and returns when it is done: `Ok(true)` once
/// it and everything it started have exited, `Ok(false)` right away when it
/// was only handed to the system and there is nothing to wait for (a disk
/// image, a package the software centre installs); the user ends the watch
/// then. `Error::Cancelled` when the user declined the admin prompt.
#[cfg(windows)]
pub fn run_installer(path: &Path) -> Result<bool> {
    // A Windows path cannot contain `"`, so quoting is enough.
    let quoted = format!("\"{}\"", path.display());
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase());
    match ext.as_deref() {
        Some("exe") => super::windows::run_line(&quoted).map(|_| true),
        Some("msi") => super::windows::run_line(&format!("msiexec.exe /i {quoted}")).map(|_| true),
        // MSIX and AppX go to App Installer, which stays open on its own.
        _ => super::windows::shell_open(path).map(|()| false),
    }
}

#[cfg(target_os = "macos")]
pub fn run_installer(path: &Path) -> Result<bool> {
    // Installer.app quits when the package is in; a disk image only mounts.
    let pkg = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pkg"));
    let mut open = std::process::Command::new("/usr/bin/open");
    if pkg {
        open.arg("-W");
    }
    let status = open.arg(path).status()?;
    if !status.success() {
        return Err(crate::Error::Failed(format!(
            "open ended with {status} for this setup."
        )));
    }
    Ok(pkg)
}

/// shortcut: .deb/.rpm/AppImage only go to the desktop's handler (usually a
/// software centre that keeps running), so the user ends the watch; install
/// packages through the helper if that turns out to be too vague.
#[cfg(all(unix, not(target_os = "macos")))]
pub fn run_installer(path: &Path) -> Result<bool> {
    let status = std::process::Command::new("xdg-open").arg(path).status()?;
    if !status.success() {
        return Err(crate::Error::Failed(format!(
            "xdg-open ended with {status}: nothing opens this kind of file."
        )));
    }
    Ok(false)
}
