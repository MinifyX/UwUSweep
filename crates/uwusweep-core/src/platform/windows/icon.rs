//! Program icons: `DisplayIcon` of an uninstall entry, the logo in a Store
//! package's manifest, or the first icon of an autostart program, drawn
//! into a 32-bit bitmap and written out as PNG.

use std::path::{Path, PathBuf};

use windows_sys::Win32::Graphics::Gdi::{
    CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC,
};
use windows_sys::Win32::UI::Shell::{
    SHDefExtractIconW, SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, HICON, ICONINFO};
use winreg::enums::{
    HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY,
};
use winreg::RegKey;

use super::{wide, wp};
use crate::icons::{appx_logo, display_icon_index, IconSource};
use crate::{App, Source};

/// Pixels of the extracted icons: crisp at 64 px on a 2x screen.
const SIZE: u32 = 128;

fn expand(s: &str) -> String {
    wp::expand_env(s, |n| std::env::var(n).ok())
}

/// A `DisplayIcon` value or a program path as an icon source.
fn source(path: &str, index: i32) -> Option<IconSource> {
    let path = PathBuf::from(expand(path));
    if !path.is_absolute() || !path.is_file() {
        return None;
    }
    let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => IconSource::Image(path),
        _ => IconSource::Resource(path, index),
    })
}

pub fn app_icon(app: &App) -> Option<IconSource> {
    match &app.source {
        Source::Registry {
            hive, key, wow64, ..
        } => {
            let root = RegKey::predef(if hive == "HKLM" {
                HKEY_LOCAL_MACHINE
            } else {
                HKEY_CURRENT_USER
            });
            let view = if *wow64 {
                KEY_WOW64_32KEY
            } else {
                KEY_WOW64_64KEY
            };
            let value: String = root
                .open_subkey_with_flags(key, KEY_READ | view)
                .ok()?
                .get_value("DisplayIcon")
                .ok()?;
            source(&wp::icon_path(&value)?, display_icon_index(&value))
        }
        Source::Store {
            package_full_name, ..
        } => {
            // shortcut: only packages in the default WindowsApps folder,
            // ask Get-AppxPackage for InstallLocation if others go missing.
            let programs = std::env::var("ProgramW6432")
                .or_else(|_| std::env::var("ProgramFiles"))
                .ok()?;
            let dir = Path::new(&programs)
                .join("WindowsApps")
                .join(package_full_name);
            let manifest = std::fs::read_to_string(dir.join("AppxManifest.xml")).ok()?;
            appx_logo(&manifest, &dir).map(IconSource::Image)
        }
        _ => None,
    }
}

pub fn program_icon(command: &str, location: &str) -> Option<IconSource> {
    let (program, _) = wp::split_command_line(command);
    source(&program, 0).or_else(|| source(location, 0))
}

pub fn convert_icon(source: &IconSource) -> Option<Vec<u8>> {
    let IconSource::Resource(path, index) = source else {
        return None;
    };
    let name = wide(path);
    let mut icon: HICON = std::ptr::null_mut();
    // SAFETY: `name` is NUL-terminated and outlives the calls; every icon
    // handed back is destroyed below.
    unsafe {
        let hr = SHDefExtractIconW(
            name.as_ptr(),
            *index,
            0,
            &mut icon,
            std::ptr::null_mut(),
            SIZE,
        );
        if hr != 0 || icon.is_null() {
            // Shortcuts and plain files: the icon Explorer shows.
            let mut info: SHFILEINFOW = std::mem::zeroed();
            let ok = SHGetFileInfoW(
                name.as_ptr(),
                0,
                &mut info,
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON,
            );
            if ok == 0 || info.hIcon.is_null() {
                return None;
            }
            icon = info.hIcon;
        }
        let pixels = icon_rgba(icon);
        DestroyIcon(icon);
        let (width, height, rgba) = pixels?;
        encode_png(width, height, &rgba)
    }
}

/// The icon's pixels as RGBA, top row first.
///
/// # Safety
/// `icon` must be a valid icon handle.
unsafe fn icon_rgba(icon: HICON) -> Option<(u32, u32, Vec<u8>)> {
    let mut info: ICONINFO = std::mem::zeroed();
    if GetIconInfo(icon, &mut info) == 0 {
        return None;
    }
    let dc = CreateCompatibleDC(std::ptr::null_mut());
    let out = (|| {
        // Monochrome icons have no colour bitmap; not worth drawing.
        if info.hbmColor.is_null() || dc.is_null() {
            return None;
        }
        let mut bm: BITMAP = std::mem::zeroed();
        let size = std::mem::size_of::<BITMAP>() as i32;
        if GetObjectW(info.hbmColor, size, (&mut bm as *mut BITMAP).cast()) == 0 {
            return None;
        }
        let (w, h) = (bm.bmWidth, bm.bmHeight);
        if !(1..=1024).contains(&w) || !(1..=1024).contains(&h) {
            return None;
        }
        let mut px = bits(dc, info.hbmColor, w, h)?;
        if px.chunks(4).all(|p| p[3] == 0) {
            // No alpha channel: the mask says which pixels show (black).
            let mask = bits(dc, info.hbmMask, w, h)?;
            for (p, m) in px.chunks_mut(4).zip(mask.chunks(4)) {
                p[3] = if m[0] == 0 { 255 } else { 0 };
            }
        }
        for p in px.chunks_mut(4) {
            p.swap(0, 2); // BGRA → RGBA
        }
        Some((w as u32, h as u32, px))
    })();
    if !dc.is_null() {
        DeleteDC(dc);
    }
    DeleteObject(info.hbmColor);
    DeleteObject(info.hbmMask);
    out
}

/// A bitmap's pixels as 32-bit BGRA, top row first.
///
/// # Safety
/// `dc` and `bitmap` must be valid handles.
unsafe fn bits(dc: HDC, bitmap: HBITMAP, w: i32, h: i32) -> Option<Vec<u8>> {
    let mut info: BITMAPINFO = std::mem::zeroed();
    info.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: w,
        biHeight: -h,
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        ..std::mem::zeroed()
    };
    let mut buf = vec![0u8; (w * h * 4) as usize];
    let lines = GetDIBits(
        dc,
        bitmap,
        0,
        h as u32,
        buf.as_mut_ptr().cast(),
        &mut info,
        DIB_RGB_COLORS,
    );
    (lines == h).then_some(buf)
}

fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().ok()?;
    writer.write_image_data(rgba).ok()?;
    writer.finish().ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_icons_become_png() {
        let windir = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let shell = Path::new(&windir).join(r"System32\shell32.dll");
        let png = convert_icon(&IconSource::Resource(shell, 0)).unwrap();
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        let notepad = format!(r#""{windir}\System32\notepad.exe" %1"#);
        assert!(matches!(
            program_icon(&notepad, ""),
            Some(IconSource::Resource(_, 0))
        ));
        assert_eq!(program_icon("not-a-program.exe", ""), None);
    }
}
