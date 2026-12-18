//! UwUSweep's shell: hands the page the core's app list, leftover search,
//! trash, install watches and autostart list as commands, and starts the
//! elevated helper (this same binary) when a step needs admin rights.
//!
//! A setup opened through UwUSweep (Explorer's "Install with UwUSweep", Open
//! with, a file argument, a second start, or a drop on the window) starts an
//! install watch by itself: snapshot, run the setup, snapshot again once it
//! has exited. The page follows it through the `install-watch` event.

mod log;

use std::path::{Path, PathBuf};

use parking_lot::Mutex;
use serde::Serialize;
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use uwusweep_core::helper::{self, Op, Outcome};
use uwusweep_core::snapshot::{self, Snapshot, Watches};
use uwusweep_core::trash::{self, real_path, valid_id, PutReport, Trash, ADMIN_PREFIX};
use uwusweep_core::{
    platform, scan, App, AutostartEntry, InstallWatch, ItemKind, Leftover, ScanLevel, Source,
    TrashBatch, TrashItem,
};

/// What a setup may be; anything else is not started.
const INSTALLER_EXTENSIONS: &[&str] = &[
    "exe",
    "msi",
    "msix",
    "msixbundle",
    "appx",
    "dmg",
    "pkg",
    "deb",
    "rpm",
    "AppImage",
];

struct AppState {
    data: PathBuf,
    elevated: bool,
    /// The last app list, so the page can name an app by its id.
    apps: Mutex<Vec<App>>,
    /// The last leftover search. Only these items may go into the trash,
    /// with the flags the search gave them, whatever the page sends.
    scanned: Mutex<Vec<Leftover>>,
    /// The install watch, if one runs or just ended.
    watch: Mutex<Watch>,
}

impl AppState {
    fn trash_root(&self) -> PathBuf {
        trash::user_root(&self.data)
    }

    fn trash(&self) -> Trash {
        Trash::new(self.trash_root())
    }

    /// The user's own trash for a restore or purge. Elevated, only
    /// where it really is: a link to it could lead the admin elsewhere.
    fn own_trash(&self) -> Result<Trash> {
        let root = self.trash_root();
        if self.elevated && root.exists() {
            let real = std::fs::canonicalize(&root).map_err(text)?;
            let real = real.to_string_lossy();
            let real = real.strip_prefix(r"\\?\").unwrap_or(&real);
            if !real.eq_ignore_ascii_case(&root.to_string_lossy()) {
                return Err("the trash folder is a link".into());
            }
        }
        Ok(Trash::new(root))
    }

    /// Still `traces/`: the folder of 0.1, whose watches stay valid.
    fn watches(&self) -> Watches {
        Watches::new(self.data.join("traces"))
    }

    fn app(&self, id: &str) -> Result<App> {
        self.apps
            .lock()
            .iter()
            .find(|app| app.id == id)
            .cloned()
            .ok_or_else(|| "unknown app".to_owned())
    }

    /// Runs `op` in the elevated helper, or right here when this process
    /// already has admin rights; `Err("cancelled")` when the user declined
    /// the admin prompt.
    fn as_admin(&self, op: Op) -> Result<(Option<PutReport>, Failed)> {
        let outcome = if self.elevated {
            Some(helper::run_op(&op))
        } else {
            let exe = std::env::current_exe().map_err(text)?;
            let jobs = self.data.join("jobs");
            std::fs::create_dir_all(&jobs).map_err(text)?;
            helper::run_as_admin(&exe, &[op], &jobs)
                .map_err(text)?
                .into_iter()
                .next()
        };
        match outcome {
            Some(Outcome::Ok { report, failed }) => Ok((report, failed)),
            Some(Outcome::Err { message }) => Err(message),
            None => Err("the helper gave no result".into()),
        }
    }
}

type Result<T> = std::result::Result<T, String>;
/// Path and why it could not be handled.
type Failed = Vec<(String, String)>;

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// Runs `work` off the async runtime: scans and uninstallers take a while.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(text)?
}

fn state(app: &tauri::AppHandle) -> State<'_, AppState> {
    app.state::<AppState>()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlatformInfo {
    os: &'static str,
    elevated: bool,
    restore_point_supported: bool,
    version: &'static str,
}

#[tauri::command]
fn platform_info(state: State<'_, AppState>) -> PlatformInfo {
    PlatformInfo {
        os: if cfg!(windows) {
            "windows"
        } else if cfg!(target_os = "macos") {
            "macos"
        } else {
            "linux"
        },
        elevated: state.elevated,
        restore_point_supported: cfg!(windows),
        version: env!("CARGO_PKG_VERSION"),
    }
}

#[tauri::command]
async fn apps_list(app: tauri::AppHandle) -> Result<Vec<App>> {
    blocking(move || {
        let apps = platform::list_apps().map_err(text)?;
        *state(&app).apps.lock() = apps.clone();
        Ok(apps)
    })
    .await
}

#[tauri::command]
async fn leftovers_scan(
    app: tauri::AppHandle,
    app_id: String,
    level: ScanLevel,
) -> Result<Vec<Leftover>> {
    blocking(move || {
        let state = state(&app);
        let target = state.app(&app_id)?;
        let watches = state.watches().list().unwrap_or_else(|error| {
            tracing::warn!(%error, "install watches");
            Vec::new()
        });
        let found = scan::find_leftovers(&target, level, &watches);
        *state.scanned.lock() = found.clone();
        Ok(found)
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UninstallReport {
    /// The restore point failed; the uninstall went ahead anyway.
    restore_point_error: Option<String>,
}

/// System packages need root; everything else either runs as the user or
/// asks for admin itself (Windows uninstallers bring their own UAC prompt).
fn uninstall_needs_helper(app: &App, elevated: bool) -> bool {
    app.needs_admin
        && !elevated
        && matches!(
            app.source,
            Source::Package { .. } | Source::Snap { .. } | Source::Flatpak { user: false, .. }
        )
}

#[tauri::command]
async fn uninstall_start(
    app: tauri::AppHandle,
    app_id: String,
    quiet: bool,
    restore_point: bool,
) -> Result<UninstallReport> {
    blocking(move || {
        let state = state(&app);
        let target = state.app(&app_id)?;
        let mut report = UninstallReport {
            restore_point_error: None,
        };
        if restore_point && cfg!(windows) {
            let description = format!("UwUSweep: {}", target.name);
            let made = if state.elevated {
                platform::create_restore_point(&description).map_err(text)
            } else {
                state.as_admin(Op::RestorePoint { description }).map(drop)
            };
            if let Err(error) = made {
                tracing::warn!(%error, "restore point");
                report.restore_point_error = Some(error);
            }
        }
        if uninstall_needs_helper(&target, state.elevated) {
            state.as_admin(Op::Uninstall { app: target, quiet })?;
        } else {
            platform::uninstall(&target, quiet).map_err(text)?;
        }
        Ok(report)
    })
    .await
}

/// What moving leftovers aside did: up to two batches (the user's own items,
/// and those the helper moved), and what could not be moved.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SweepReport {
    batches: Vec<TrashBatch>,
    failed: Vec<(String, String)>,
}

fn same_item(a: &Leftover, b: &Leftover) -> bool {
    a.kind == b.kind && a.path == b.path && a.value == b.value
}

#[tauri::command]
async fn trash_put(
    app: tauri::AppHandle,
    app_name: String,
    items: Vec<Leftover>,
) -> Result<SweepReport> {
    blocking(move || {
        let state = state(&app);
        let mut failed = Vec::new();
        let (mut own, mut admin) = (Vec::new(), Vec::new());
        {
            let scanned = state.scanned.lock();
            for item in &items {
                match scanned.iter().find(|known| same_item(known, item)) {
                    Some(known) if scan::is_protected_item(known) => {
                        failed.push((known.path.clone(), "protected".into()))
                    }
                    // Elevated, everything goes to the admins' trash:
                    // the user's own is theirs to change.
                    Some(known) if known.needs_admin || state.elevated => admin.push(known.clone()),
                    Some(known) => own.push(known.clone()),
                    None => failed.push((item.path.clone(), "not from the last search".into())),
                }
            }
        }
        let mut batches = Vec::new();
        if !own.is_empty() {
            let report = state.trash().put(&app_name, &own).map_err(text)?;
            batches.extend(report.batch);
            failed.extend(report.failed);
        }
        if !admin.is_empty() {
            let op = Op::Trash {
                app_name,
                items: admin.clone(),
            };
            match state.as_admin(op) {
                Ok((report, more)) => {
                    if let Some(report) = report {
                        batches.extend(report.batch);
                        failed.extend(report.failed);
                    }
                    failed.extend(more);
                }
                Err(error) => {
                    failed.extend(admin.into_iter().map(|item| (item.path, error.clone())))
                }
            }
        }
        // Moved items are gone; a second click must not find them again.
        state
            .scanned
            .lock()
            .retain(|item| failed.iter().any(|(path, _)| *path == item.path));
        Ok(SweepReport { batches, failed })
    })
    .await
}

fn is_admin_batch(id: &str) -> Result<bool> {
    if !valid_id(id) {
        return Err("bad batch id".into());
    }
    Ok(id.starts_with(ADMIN_PREFIX))
}

/// Both trashes: the user's own and the elevated helper's, which users
/// may read but not change.
#[tauri::command]
async fn trash_list(app: tauri::AppHandle) -> Result<Vec<TrashBatch>> {
    blocking(move || {
        let mut batches = state(&app).trash().list().map_err(text)?;
        batches.retain(|batch| !batch.id.starts_with(ADMIN_PREFIX));
        let admin = Trash::new(platform::admin_trash_root())
            .list()
            .unwrap_or_else(|error| {
                tracing::warn!(%error, "admin trash");
                Vec::new()
            });
        batches.extend(admin.into_iter().map(|batch| TrashBatch {
            needs_admin: true,
            ..batch
        }));
        batches.sort_by(|a, b| (b.created, &b.id).cmp(&(a.created, &a.id)));
        Ok(batches)
    })
    .await
}

/// Elevated, a restore from the user's own trash only goes back into
/// their home and `HKCU`: its manifest is theirs to change.
fn own_place(item: &TrashItem, home: Option<&Path>) -> bool {
    match item.kind {
        ItemKind::File | ItemKind::Dir => home.is_some_and(|home| {
            real_path(Path::new(&item.original)).is_some_and(|real| {
                scan::is_under(&real.to_string_lossy(), &home.to_string_lossy())
            })
        }),
        _ => item
            .original
            .get(..5)
            .is_some_and(|hive| hive.eq_ignore_ascii_case(r"HKCU\")),
    }
}

#[tauri::command]
async fn trash_restore(app: tauri::AppHandle, id: String) -> Result<Vec<(String, String)>> {
    blocking(move || {
        let state = state(&app);
        if is_admin_batch(&id)? {
            state.as_admin(Op::Restore { id }).map(|(_, failed)| failed)
        } else if state.elevated {
            let home = scan::home_dir().and_then(|home| real_path(&home));
            state
                .own_trash()?
                .restore_where(&id, |item| own_place(item, home.as_deref()))
                .map_err(text)
        } else {
            state.trash().restore(&id).map_err(text)
        }
    })
    .await
}

#[tauri::command]
async fn trash_purge(app: tauri::AppHandle, id: String) -> Result<()> {
    blocking(move || {
        let state = state(&app);
        if is_admin_batch(&id)? {
            state.as_admin(Op::Purge { id }).map(drop)
        } else {
            state.own_trash()?.purge(&id).map_err(text)
        }
    })
    .await
}

/// Called once on start with the kept days from the settings. The helper's
/// batches only expire here when the app runs with admin rights; otherwise
/// the user purges them by hand.
#[tauri::command]
async fn trash_cleanup(app: tauri::AppHandle, days: u64) -> Result<usize> {
    blocking(move || {
        let state = state(&app);
        let mut n = state
            .own_trash()?
            .purge_older_than(days.max(1))
            .map_err(text)?;
        if state.elevated {
            n += Trash::admin()
                .and_then(|q| q.purge_older_than(days.max(1)))
                .map_err(text)?;
        }
        Ok(n)
    })
    .await
}

/// Shows a batch's folder in the file manager.
#[tauri::command]
fn trash_reveal(app: tauri::AppHandle, id: String) -> Result<()> {
    let root = if is_admin_batch(&id)? {
        platform::admin_trash_root()
    } else {
        state(&app).trash_root()
    };
    let dir = root.join(id);
    app.opener().reveal_item_in_dir(dir).map_err(text)
}

/// Where converted program icons are kept between runs.
fn icon_cache(app: &tauri::AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_cache_dir().map_err(text)?.join("icons"))
}

/// The real icon of an app from the last list, as a `data:` URL; `None`
/// when it has none (the page shows a neutral symbol).
#[tauri::command]
async fn app_icon(app: tauri::AppHandle, id: String) -> Result<Option<String>> {
    blocking(move || {
        let listed = state(&app).app(&id)?;
        Ok(uwusweep_core::icons::app_icon(&icon_cache(&app)?, &listed))
    })
    .await
}

/// The icon of the program an autostart entry starts, as a `data:` URL.
#[tauri::command]
async fn program_icon(
    app: tauri::AppHandle,
    command: String,
    location: String,
) -> Result<Option<String>> {
    blocking(move || {
        let cache = icon_cache(&app)?;
        Ok(uwusweep_core::icons::program_icon(
            &cache, &command, &location,
        ))
    })
    .await
}

#[tauri::command]
async fn autostart_list() -> Result<Vec<AutostartEntry>> {
    blocking(|| platform::autostart_list().map_err(text)).await
}

#[tauri::command]
async fn autostart_set(app: tauri::AppHandle, entry: AutostartEntry, enabled: bool) -> Result<()> {
    blocking(move || {
        let state = state(&app);
        // Trust the system's entry, not the page's copy of it.
        let entry = platform::autostart_list()
            .map_err(text)?
            .into_iter()
            .find(|known| known.id == entry.id)
            .ok_or_else(|| "unknown autostart entry".to_owned())?;
        if entry.needs_admin && !state.elevated {
            state.as_admin(Op::Autostart { entry, enabled }).map(drop)
        } else {
            platform::autostart_set(&entry, enabled).map_err(text)
        }
    })
    .await
}

/// Where an install watch stands; sent as the `install-watch` event and
/// returned by `watch_status`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
enum WatchStatus {
    Idle,
    /// The snapshot before; the setup starts after it.
    #[serde(rename_all = "camelCase")]
    Preparing {
        setup: String,
    },
    /// The setup runs. `auto`: the watch ends when it exits; otherwise the
    /// system only opened it and the user ends it with `watch_finish`.
    #[serde(rename_all = "camelCase")]
    Running {
        setup: String,
        auto: bool,
    },
    /// The snapshot after.
    #[serde(rename_all = "camelCase")]
    Finishing {
        setup: String,
    },
    Done {
        watch: InstallWatch,
    },
    /// `error` is `"cancelled"` when the user declined the admin prompt.
    #[serde(rename_all = "camelCase")]
    Failed {
        setup: String,
        error: String,
    },
}

struct Watch {
    status: WatchStatus,
    /// The setup's path while a watch runs.
    setup: Option<PathBuf>,
    before: Option<Snapshot>,
    /// Bumped by every start and cancel, so a stale worker drops its result.
    run: u64,
}

impl Watch {
    fn busy(&self) -> bool {
        matches!(
            self.status,
            WatchStatus::Preparing { .. }
                | WatchStatus::Running { .. }
                | WatchStatus::Finishing { .. }
        )
    }
}

/// Sets the status of watch `run` and tells the page; false when that watch
/// was cancelled or replaced meanwhile.
fn set_status(app: &tauri::AppHandle, run: u64, status: WatchStatus) -> bool {
    {
        let mut watch = state(app).inner().watch.lock();
        if watch.run != run {
            return false;
        }
        watch.status = status.clone();
    }
    if let Err(error) = app.emit("install-watch", &status) {
        tracing::warn!(%error, "install-watch event");
    }
    true
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Starts an install watch for the setup at `path`: snapshot, run it, and,
/// when the system lets us wait for it, finish once it has exited.
fn begin_watch(app: &tauri::AppHandle, path: PathBuf) -> Result<()> {
    if !is_installer(&path) {
        return Err("not an installer".into());
    }
    let setup = file_name(&path);
    let run = {
        let mut watch = state(app).inner().watch.lock();
        if watch.busy() {
            return Err("an install watch is already running".into());
        }
        watch.run += 1;
        watch.setup = Some(path.clone());
        watch.before = None;
        watch.run
    };
    set_status(
        app,
        run,
        WatchStatus::Preparing {
            setup: setup.clone(),
        },
    );
    let app = app.clone();
    std::thread::spawn(move || {
        let fail = |error: String| {
            tracing::warn!(%error, "install watch");
            set_status(
                &app,
                run,
                WatchStatus::Failed {
                    setup: setup.clone(),
                    error,
                },
            );
        };
        let before = match snapshot::take() {
            Ok(before) => before,
            Err(error) => return fail(text(error)),
        };
        {
            let mut watch = state(&app).inner().watch.lock();
            if watch.run != run {
                return;
            }
            watch.before = Some(before);
        }
        let running = |auto| WatchStatus::Running {
            setup: setup.clone(),
            auto,
        };
        if !set_status(&app, run, running(true)) {
            return;
        }
        match platform::run_installer(&path) {
            Ok(true) => {
                // Errors end up in the status; a cancelled watch has none.
                let _ = finish_watch(&app, run);
            }
            Ok(false) => {
                set_status(&app, run, running(false));
            }
            Err(error) => fail(text(error)),
        }
    });
    Ok(())
}

/// The snapshot after and the saved watch; also ends a watch whose setup
/// still runs, when the user says it is done.
fn finish_watch(app: &tauri::AppHandle, run: u64) -> Result<InstallWatch> {
    let (before, setup) = {
        let mut watch = state(app).inner().watch.lock();
        if watch.run != run || !matches!(watch.status, WatchStatus::Running { .. }) {
            return Err("no install watch running".into());
        }
        let before = watch.before.take().ok_or("no install watch running")?;
        (before, watch.setup.take().unwrap_or_default())
    };
    let name = file_name(&setup);
    set_status(
        app,
        run,
        WatchStatus::Finishing {
            setup: name.clone(),
        },
    );
    let result = snapshot::take().map_err(text).and_then(|after| {
        let id = format!("{}-{}", uwusweep_core::now(), std::process::id());
        let watch = snapshot::record(&before, &after, Some(&name), id);
        state(app).watches().save(&watch).map_err(text)?;
        Ok(watch)
    });
    set_status(
        app,
        run,
        match &result {
            Ok(watch) => WatchStatus::Done {
                watch: watch.clone(),
            },
            Err(error) => WatchStatus::Failed {
                setup: name,
                error: error.clone(),
            },
        },
    );
    result
}

#[tauri::command]
fn watch_status(state: State<'_, AppState>) -> WatchStatus {
    state.watch.lock().status.clone()
}

/// Lets the user pick a setup and starts watching it; `None` when the
/// dialog was closed.
#[tauri::command]
async fn watch_pick(app: tauri::AppHandle) -> Result<Option<String>> {
    blocking(move || {
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("Installer", INSTALLER_EXTENSIONS)
            .blocking_pick_file()
            .and_then(|file| file.into_path().ok())
        else {
            return Ok(None);
        };
        begin_watch(&app, path.clone())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
}

/// Ends the running watch now: when the system only opened the setup, or
/// the user knows it is done while something it started still runs.
#[tauri::command]
async fn watch_finish(app: tauri::AppHandle) -> Result<InstallWatch> {
    blocking(move || {
        let run = state(&app).inner().watch.lock().run;
        finish_watch(&app, run)
    })
    .await
}

/// Drops the running watch (or the last result); the setup itself is left
/// alone.
#[tauri::command]
fn watch_cancel(app: tauri::AppHandle) {
    let run = {
        let mut watch = state(&app).inner().watch.lock();
        watch.run += 1;
        watch.setup = None;
        watch.before = None;
        watch.run
    };
    set_status(&app, run, WatchStatus::Idle);
}

#[tauri::command]
async fn watches_list(app: tauri::AppHandle) -> Result<Vec<InstallWatch>> {
    blocking(move || state(&app).watches().list().map_err(text)).await
}

#[tauri::command]
async fn watch_delete(app: tauri::AppHandle, id: String) -> Result<()> {
    blocking(move || state(&app).watches().delete(&id).map_err(text)).await
}

fn is_installer(path: &Path) -> bool {
    path.is_file()
        && path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|ext| {
                INSTALLER_EXTENSIONS
                    .iter()
                    .any(|known| known.eq_ignore_ascii_case(ext))
            })
}

/// The setup named on a command line (Explorer's menu entry, Open with, a
/// second start): the first argument that is not a flag, relative to `cwd`,
/// or a `file://` URL (desktop entries with `%U`).
fn setup_arg(args: &[String], cwd: &Path) -> Option<PathBuf> {
    let arg = args.iter().skip(1).find(|arg| !arg.starts_with('-'))?;
    let path = match tauri::Url::parse(arg) {
        Ok(url) if url.scheme() == "file" => url.to_file_path().ok()?,
        _ => cwd.join(arg),
    };
    Some(path).filter(|path| is_installer(path))
}

/// Starts a watch for a setup that reached us from outside the page, and
/// brings the window forward.
fn offer_setup(app: &tauri::AppHandle, path: PathBuf) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    if let Err(error) = begin_watch(app, path) {
        tracing::warn!(%error, "setup from outside");
    }
}

/// Shows a leftover in the file manager. Reveal only: nothing is opened or run.
#[tauri::command]
fn reveal_path(app: tauri::AppHandle, path: String) -> Result<()> {
    let path = PathBuf::from(path);
    if !path.is_absolute() || !path.exists() {
        return Err("no such path".into());
    }
    app.opener().reveal_item_in_dir(path).map_err(text)
}

/// Opens a web page in the browser: only https, only what the page links to.
#[tauri::command]
fn open_link(app: tauri::AppHandle, url: String) -> Result<()> {
    if !url.starts_with("https://") {
        return Err("only https links".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(text)
}

/// The detailed log on or off (Settings → General).
#[tauri::command]
fn log_detail(on: bool) {
    log::set_detailed(on);
}

/// Shows the log folder in the file manager, for attaching the log to an issue.
#[tauri::command]
fn open_log_folder(app: tauri::AppHandle) -> Result<()> {
    let dir = app.path().app_log_dir().map_err(text)?;
    std::fs::create_dir_all(&dir).map_err(text)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(text)
}

pub fn run() {
    tauri::Builder::default()
        // First: a second start hands its setup to this one and quits.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let path = setup_arg(&args, Path::new(&cwd));
            match path {
                Some(path) => offer_setup(app, path),
                None => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                }
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            log::init(&app.path().app_log_dir()?);
            app.manage(AppState {
                data: app.path().app_data_dir()?,
                elevated: platform::is_elevated(),
                apps: Mutex::new(Vec::new()),
                scanned: Mutex::new(Vec::new()),
                watch: Mutex::new(Watch {
                    status: WatchStatus::Idle,
                    setup: None,
                    before: None,
                    run: 0,
                }),
            });
            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            if let Some(path) = setup_arg(&args, &cwd) {
                offer_setup(app.handle(), path);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Only Rust sees dropped paths; the page never names one.
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                if let Some(path) = paths.iter().find(|path| is_installer(path)) {
                    offer_setup(window.app_handle(), path.clone());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            platform_info,
            apps_list,
            app_icon,
            program_icon,
            leftovers_scan,
            uninstall_start,
            trash_put,
            trash_list,
            trash_restore,
            trash_purge,
            trash_cleanup,
            trash_reveal,
            autostart_list,
            autostart_set,
            watch_status,
            watch_pick,
            watch_finish,
            watch_cancel,
            watches_list,
            watch_delete,
            reveal_path,
            open_link,
            log_detail,
            open_log_folder,
        ])
        .build(tauri::generate_context!())
        .expect("UwUSweep failed to start")
        .run(|_app, _event| {
            // macOS hands Open with and Finder drops on the Dock icon over as
            // an event, not as arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                if let Some(path) = urls
                    .iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .find(|path| is_installer(path))
                {
                    offer_setup(_app, path);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn leftover(path: &str, kind: ItemKind) -> Leftover {
        Leftover {
            kind,
            path: path.into(),
            value: None,
            size: None,
            confidence: uwusweep_core::Confidence::High,
            reason: "test".into(),
            needs_admin: false,
        }
    }

    #[test]
    fn items_match_by_kind_path_and_value() {
        let a = leftover("/opt/example", ItemKind::Dir);
        assert!(same_item(&a, &a.clone()));
        assert!(!same_item(&a, &leftover("/opt/example", ItemKind::File)));
        let mut b = a.clone();
        b.value = Some("x".into());
        assert!(!same_item(&a, &b));
    }

    #[test]
    fn elevated_restores_from_the_own_trash_stay_at_home() {
        let item = |kind, original: &str| TrashItem {
            kind,
            original: original.into(),
            value: None,
            stored: "files/0".into(),
            trashed: None,
            size: None,
        };
        // A real folder: `/home` itself is a link on macOS.
        let dir = tempfile::tempdir().unwrap();
        let home = real_path(dir.path()).unwrap();
        let inside = home.join(".app").to_string_lossy().into_owned();
        assert!(own_place(&item(ItemKind::File, &inside), Some(&home)));
        assert!(!own_place(&item(ItemKind::File, "/etc/app"), Some(&home)));
        assert!(!own_place(&item(ItemKind::File, &inside), None));
        assert!(own_place(
            &item(ItemKind::RegKey, r"HKCU\Software\App"),
            None
        ));
        assert!(!own_place(
            &item(ItemKind::RegKey, r"HKLM\Software\App"),
            None
        ));
        assert!(is_admin_batch("admin-1-x").unwrap() && !is_admin_batch("1-x").unwrap());
        assert!(is_admin_batch("../x").is_err());
    }

    #[test]
    fn only_installers_are_started() {
        let dir = tempfile::tempdir().unwrap();
        let setup = dir.path().join("setup.EXE");
        let script = dir.path().join("run.sh");
        std::fs::write(&setup, b"").unwrap();
        std::fs::write(&script, b"").unwrap();
        assert!(is_installer(&setup));
        assert!(!is_installer(&script));
        assert!(!is_installer(&dir.path().join("missing.msi")));
    }

    #[test]
    fn setup_comes_from_the_first_plain_argument() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("setup.msi"), b"").unwrap();
        std::fs::write(dir.path().join("notes.txt"), b"").unwrap();
        let args = |rest: &[&str]| {
            std::iter::once("UwUSweep")
                .chain(rest.iter().copied())
                .map(String::from)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            setup_arg(&args(&["--flag", "setup.msi"]), dir.path()),
            Some(dir.path().join("setup.msi"))
        );
        let absolute = dir.path().join("setup.msi");
        assert_eq!(
            setup_arg(
                &args(&[&absolute.to_string_lossy()]),
                Path::new("/elsewhere")
            ),
            Some(absolute.clone())
        );
        let url = tauri::Url::from_file_path(&absolute).unwrap().to_string();
        assert_eq!(
            setup_arg(&args(&[&url]), dir.path()),
            Some(absolute.clone())
        );
        assert_eq!(setup_arg(&args(&["notes.txt"]), dir.path()), None);
        assert_eq!(setup_arg(&args(&[]), dir.path()), None);
    }
}
