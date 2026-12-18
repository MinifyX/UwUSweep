//! The real icons of installed programs and autostart entries, as `data:`
//! URLs for the page. Each system says where an icon lives
//! ([`platform::app_icon`], [`platform::program_icon`]); this module reads or
//! converts it and keeps the result in a cache folder, keyed by the source
//! file and its modification time, so a changed program gets a new icon.
//!
//! `None` means "no icon found": the page then shows a neutral app symbol.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::{platform, App};

/// Bigger files are not icons worth sending to the page.
const MAX_BYTES: u64 = 1024 * 1024;
const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

/// Where a program's icon is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IconSource {
    /// A PNG or SVG file, shown as it is.
    Image(PathBuf),
    /// A macOS `.icns` file.
    Icns(PathBuf),
    /// An icon in a Windows `.exe`, `.dll`, `.ico` or shortcut, with the
    /// index as `DisplayIcon` writes it (negative: a resource id).
    Resource(PathBuf, i32),
}

impl IconSource {
    fn path(&self) -> &Path {
        match self {
            Self::Image(p) | Self::Icns(p) | Self::Resource(p, _) => p,
        }
    }
}

/// The icon of an app from the list, as a `data:` URL.
pub fn app_icon(cache: &Path, app: &App) -> Option<String> {
    cached(cache, &platform::app_icon(app)?)
}

/// The icon of the program a command line starts (an autostart entry);
/// `location` is where the entry is stored (a `.desktop` file on Linux is
/// asked for its `Icon`).
pub fn program_icon(cache: &Path, command: &str, location: &str) -> Option<String> {
    cached(cache, &platform::program_icon(command, location)?)
}

/// Loads `source` through the cache folder. A miss is cached too (as an
/// empty file), so a program without an icon is not converted again.
pub fn cached(cache: &Path, source: &IconSource) -> Option<String> {
    let meta = std::fs::metadata(source.path()).ok()?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    let key = format!("{source:?}|{modified}|{}", meta.len());
    let hash = Sha256::digest(key.as_bytes());
    let file = cache.join(format!("{}.txt", to_hex(&hash[..16])));
    if let Ok(text) = std::fs::read_to_string(&file) {
        return (!text.is_empty()).then_some(text);
    }
    let url = load(source)
        .map(|(mime, bytes)| format!("data:{mime};base64,{}", base64(&bytes)))
        .unwrap_or_default();
    // A failed write only costs a reload next time.
    if std::fs::create_dir_all(cache).is_ok() {
        let tmp = file.with_extension(format!("{}.tmp", std::process::id()));
        if std::fs::write(&tmp, &url).is_ok() && std::fs::rename(&tmp, &file).is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
    }
    (!url.is_empty()).then_some(url)
}

/// The icon as image bytes with their MIME type.
fn load(source: &IconSource) -> Option<(&'static str, Vec<u8>)> {
    let small = |p: &Path| std::fs::metadata(p).is_ok_and(|m| m.len() <= MAX_BYTES * 4);
    match source {
        IconSource::Image(path) => {
            if std::fs::metadata(path).ok()?.len() > MAX_BYTES {
                return None;
            }
            image(std::fs::read(path).ok()?)
        }
        IconSource::Icns(path) if small(path) => {
            let data = std::fs::read(path).ok()?;
            match icns_png(&data) {
                Some(png) => Some(("image/png", png.to_vec())),
                None => platform::convert_icon(source).map(|png| ("image/png", png)),
            }
        }
        IconSource::Icns(_) => None,
        IconSource::Resource(..) => platform::convert_icon(source).map(|png| ("image/png", png)),
    }
}

/// PNG or SVG bytes with their MIME type; anything else is refused.
fn image(bytes: Vec<u8>) -> Option<(&'static str, Vec<u8>)> {
    if bytes.starts_with(PNG_SIGNATURE) {
        return Some(("image/png", bytes));
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]);
    head.contains("<svg").then_some(("image/svg+xml", bytes))
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Standard Base64 with padding.
pub fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, &b)| n | (b as u32) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i)) as usize & 63] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// The best PNG inside an `.icns` file: about 128 pixels, bigger before
/// smaller. Old files with only the raw formats give `None`.
pub fn icns_png(data: &[u8]) -> Option<&[u8]> {
    const PREFER: [&[u8; 4]; 11] = [
        b"ic07", b"ic13", b"ic08", b"ic12", b"icp6", b"ic14", b"ic09", b"ic10", b"ic11", b"icp5",
        b"icp4",
    ];
    if data.get(..4)? != b"icns" {
        return None;
    }
    let mut found: Vec<(&[u8], &[u8])> = Vec::new();
    let mut pos = 8;
    while let Some(head) = data.get(pos..pos + 8) {
        let len = u32::from_be_bytes([head[4], head[5], head[6], head[7]]) as usize;
        let Some(body) = data
            .get(pos + 8..pos.checked_add(len)?)
            .filter(|_| len >= 8)
        else {
            break;
        };
        if body.starts_with(PNG_SIGNATURE) {
            found.push((&head[..4], body));
        }
        pos += len;
    }
    PREFER
        .iter()
        .find_map(|k| found.iter().find(|(t, _)| t == k).map(|(_, b)| *b))
}

/// The `Icon=` key of a `.desktop` file's main group.
pub fn desktop_icon(text: &str) -> Option<String> {
    let mut in_main = false;
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            in_main = line == "[Desktop Entry]";
        } else if let Some(v) = line.strip_prefix("Icon=").filter(|_| in_main) {
            let v = v.trim();
            return (!v.is_empty()).then(|| v.to_string());
        }
    }
    None
}

/// Every app icon in freedesktop icon theme folders (and loose files such
/// as `/usr/share/pixmaps`), by name, best file first: `hicolor` (where apps
/// install theirs) before loose files before other themes, SVG before PNG,
/// bigger PNG before smaller up to 256 pixels.
// shortcut: ignores the user's chosen theme, read it from the desktop
// settings if people want themed icons.
#[cfg(any(target_os = "linux", test))]
pub fn theme_index(bases: &[PathBuf]) -> std::collections::HashMap<String, PathBuf> {
    use walkdir::WalkDir;
    let keep = |e: &walkdir::DirEntry| {
        let name = e.file_name().to_string_lossy();
        match e.depth() {
            0 | 1 => true,
            _ if !e.file_type().is_dir() => true,
            2 => {
                name == "apps"
                    || name == "scalable"
                    || name.starts_with(|c: char| c.is_ascii_digit())
            }
            3 => {
                name == "apps"
                    || (e.path().parent())
                        .and_then(Path::file_name)
                        .is_some_and(|n| n == "apps")
            }
            _ => true,
        }
    };
    let mut best = std::collections::HashMap::<String, (u32, PathBuf)>::new();
    for base in bases {
        let walk = WalkDir::new(base).max_depth(4).follow_links(true);
        for e in walk.into_iter().filter_entry(keep).flatten() {
            let path = e.path();
            let Some(ext) = path.extension().and_then(|x| x.to_str()) else {
                continue;
            };
            let Ok(rel) = path.strip_prefix(base) else {
                continue;
            };
            let parts: Vec<String> = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect();
            let loose = parts.len() == 1;
            if !(loose || parts.iter().any(|p| p == "apps")) || !e.file_type().is_file() {
                continue;
            }
            let size = match ext {
                "svg" => 257,
                "png" => parts
                    .iter()
                    .filter_map(|p| {
                        let digits: String = p.chars().take_while(|c| c.is_ascii_digit()).collect();
                        digits.parse::<u32>().ok()
                    })
                    .max()
                    .unwrap_or(48)
                    .min(256),
                _ => continue,
            };
            let rank = if loose {
                1
            } else if parts[0] == "hicolor" {
                2
            } else {
                0
            };
            let score = rank * 1000 + size;
            let Some(stem) = path.file_stem().map(|s| s.to_string_lossy().into_owned()) else {
                continue;
            };
            if best.get(&stem).is_none_or(|(s, _)| score > *s) {
                best.insert(stem, (score, path.to_path_buf()));
            }
        }
    }
    best.into_iter().map(|(k, (_, p))| (k, p)).collect()
}

/// The index part of a Windows `DisplayIcon` value: `"C:\app.exe",-101` →
/// -101; 0 when there is none.
#[cfg(any(windows, test))]
pub fn display_icon_index(s: &str) -> i32 {
    s.trim()
        .rsplit_once(',')
        .and_then(|(_, i)| i.trim().parse().ok())
        .unwrap_or(0)
}

/// The square logo of a Store package from its `AppxManifest.xml`; `dir` is
/// the package folder. Logos exist only in scaled variants
/// (`Square44x44Logo.targetsize-256_altform-unplated.png`): the unplated
/// ones (no coloured tile behind) come first, then the biggest file.
#[cfg(any(windows, test))]
pub fn appx_logo(manifest: &str, dir: &Path) -> Option<PathBuf> {
    let attr = |name: &str| {
        let start = manifest.find(&format!("{name}=\""))? + name.len() + 2;
        manifest[start..].split('"').next().map(str::to_string)
    };
    let tag = || {
        let start = manifest.find("<Logo>")? + 6;
        manifest[start..].split('<').next().map(str::to_string)
    };
    let logo = attr("Square44x44Logo").or_else(tag)?;
    let logo = PathBuf::from_iter(logo.trim().split(['\\', '/']));
    if logo
        .components()
        .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return None;
    }
    let folder = dir.join(logo.parent()?);
    let stem = logo.file_stem()?.to_string_lossy().to_lowercase();
    std::fs::read_dir(&folder)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_lowercase();
            let ours = name.strip_suffix(".png")?;
            let ours = ours == stem || ours.starts_with(&format!("{stem}."));
            (ours && !name.contains("contrast-")).then(|| {
                let len = e.metadata().map_or(0, |m| m.len());
                ((name.contains("altform-unplated"), len), e.path())
            })
        })
        .max_by_key(|(score, _)| *score)
        .map(|(_, path)| path)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    #[test]
    fn base64_matches_the_standard() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64(&[0xff, 0xfe, 0x00]), "//4A");
    }

    fn icns(entries: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
        let body: Vec<u8> = entries
            .iter()
            .flat_map(|(t, d)| {
                let mut e = t.to_vec();
                e.extend((d.len() as u32 + 8).to_be_bytes());
                e.extend(*d);
                e
            })
            .collect();
        let mut out = b"icns".to_vec();
        out.extend((body.len() as u32 + 8).to_be_bytes());
        out.extend(body);
        out
    }

    #[test]
    fn icns_picks_a_png_near_128() {
        let big = [PNG, b"big"].concat();
        let mid = [PNG, b"mid"].concat();
        let data = icns(&[(b"it32", b"raw"), (b"ic09", &big), (b"ic07", &mid)]);
        assert_eq!(icns_png(&data), Some(&mid[..]));
        assert_eq!(icns_png(&icns(&[(b"it32", b"raw")])), None);
        assert_eq!(icns_png(b"nope"), None);
        // A length running past the end stops the walk.
        let mut cut = icns(&[(b"ic07", &mid)]);
        cut.truncate(cut.len() - 1);
        assert_eq!(icns_png(&cut), None);
    }

    #[test]
    fn desktop_icon_reads_the_main_group() {
        let text = "[Desktop Action new]\nIcon=other\n[Desktop Entry]\nName=Tool\nIcon=tool\n";
        assert_eq!(desktop_icon(text).as_deref(), Some("tool"));
        assert_eq!(desktop_icon("[Desktop Entry]\nIcon=\n"), None);
    }

    #[test]
    fn theme_index_prefers_hicolor_and_size() {
        let dir = tempfile::tempdir().unwrap();
        let icons = dir.path().join("icons");
        let pixmaps = dir.path().join("pixmaps");
        let put = |p: PathBuf| {
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, PNG).unwrap();
            p
        };
        put(icons.join("hicolor/48x48/apps/tool.png"));
        let best = put(icons.join("hicolor/128x128/apps/tool.png"));
        put(icons.join("Papirus/scalable/apps/tool.svg"));
        put(icons.join("hicolor/48x48/mimetypes/tool.png"));
        let other = put(icons.join("breeze/apps/48/other.svg"));
        let loose = put(pixmaps.join("old.png"));
        put(pixmaps.join("old.xpm"));
        let index = theme_index(&[icons, pixmaps]);
        assert_eq!(index["tool"], best);
        assert_eq!(index["other"], other);
        assert_eq!(index["old"], loose);
        assert_eq!(index.len(), 3);
    }

    #[test]
    fn display_icon_index_and_appx_logo() {
        assert_eq!(display_icon_index(r#""C:\app.exe",-101"#), -101);
        assert_eq!(display_icon_index(r"C:\app.exe,2"), 2);
        assert_eq!(display_icon_index(r"C:\app.exe"), 0);

        let dir = tempfile::tempdir().unwrap();
        let assets = dir.path().join("Assets");
        std::fs::create_dir_all(&assets).unwrap();
        for (name, len) in [
            ("Square44x44Logo.scale-200.png", 50),
            ("Square44x44Logo.targetsize-256.png", 90),
            ("Square44x44Logo.targetsize-48_altform-unplated.png", 20),
            ("Square44x44Logo.targetsize-256_contrast-white.png", 99),
            ("Other.png", 999),
        ] {
            std::fs::write(assets.join(name), vec![0; len]).unwrap();
        }
        let manifest = r#"<uap:VisualElements Square150x150Logo="Assets\Big.png" Square44x44Logo="Assets\Square44x44Logo.png" />"#;
        assert_eq!(
            appx_logo(manifest, dir.path()),
            Some(assets.join("Square44x44Logo.targetsize-48_altform-unplated.png"))
        );
        assert_eq!(appx_logo(r#"Square44x44Logo="..\x.png""#, dir.path()), None);
        assert_eq!(
            appx_logo("<Logo>Assets\\Other.png</Logo>", dir.path()),
            Some(assets.join("Other.png"))
        );
    }

    #[test]
    fn cache_keeps_hits_and_misses() {
        let dir = tempfile::tempdir().unwrap();
        let cache = dir.path().join("cache");
        let png = dir.path().join("a.png");
        std::fs::write(&png, PNG).unwrap();
        let url = cached(&cache, &IconSource::Image(png.clone())).unwrap();
        assert_eq!(url, format!("data:image/png;base64,{}", base64(PNG)));
        assert_eq!(std::fs::read_dir(&cache).unwrap().count(), 1);
        assert_eq!(
            cached(&cache, &IconSource::Image(png)).as_deref(),
            Some(&url[..])
        );

        let svg = dir.path().join("b.svg");
        std::fs::write(&svg, "<?xml?><svg xmlns='http://www.w3.org/2000/svg'/>").unwrap();
        assert!(cached(&cache, &IconSource::Image(svg))
            .unwrap()
            .starts_with("data:image/svg+xml;base64,"));

        let junk = dir.path().join("c.png");
        std::fs::write(&junk, b"not an image").unwrap();
        assert_eq!(cached(&cache, &IconSource::Image(junk.clone())), None);
        // The miss is remembered as an empty file.
        assert_eq!(std::fs::read_dir(&cache).unwrap().count(), 3);
        assert_eq!(cached(&cache, &IconSource::Image(junk)), None);
        assert_eq!(
            cached(&cache, &IconSource::Image(dir.path().join("missing.png"))),
            None
        );
    }
}
