use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use encoding_rs::GB18030;
use serde::Serialize;

#[derive(Serialize, Debug)]
pub struct FileDoc {
    pub path: String,
    pub name: String,
    /// Always LF-normalized so the editor and the highlighter see the same bytes.
    pub text: String,
    pub mtime_ms: u64,
    pub size: u64,
    pub encoding: String,
    pub eol: String,
}

#[derive(Serialize, Debug)]
pub struct SaveResult {
    pub mtime_ms: u64,
    pub size: u64,
}

fn mtime_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn decode(bytes: &[u8]) -> (String, String) {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return (String::from_utf8_lossy(rest).into_owned(), "utf-8-bom".to_string());
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => (text.to_string(), "utf-8".to_string()),
        Err(_) => {
            let (text, _, had_errors) = GB18030.decode(bytes);
            match had_errors {
                true => (String::from_utf8_lossy(bytes).into_owned(), "utf-8".to_string()),
                false => (text.into_owned(), "gb18030".to_string()),
            }
        }
    }
}

fn decode_with_override(bytes: &[u8], encoding_override: Option<&str>) -> (String, String) {
    if let Some(enc) = encoding_override {
        match enc.to_ascii_lowercase().as_str() {
            "gb18030" | "gbk" | "gb2312" => {
                let (text, _, _) = GB18030.decode(bytes);
                return (text.into_owned(), "gb18030".to_string());
            }
            "utf-8-bom" => {
                let slice = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
                return (String::from_utf8_lossy(slice).into_owned(), "utf-8-bom".to_string());
            }
            "utf-8" => {
                let slice = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
                return (String::from_utf8_lossy(slice).into_owned(), "utf-8".to_string());
            }
            _ => {}
        }
    }
    decode(bytes)
}

fn encode(text: &str, encoding: &str) -> Vec<u8> {
    match encoding {
        "utf-8-bom" => {
            let mut out = vec![0xEF, 0xBB, 0xBF];
            out.extend_from_slice(text.as_bytes());
            out
        }
        "gb18030" => {
            let (bytes, _, had_errors) = GB18030.encode(text);
            match had_errors {
                true => text.as_bytes().to_vec(),
                false => bytes.into_owned(),
            }
        }
        _ => text.as_bytes().to_vec(),
    }
}

fn detect_eol(text: &str) -> String {
    if text.contains("\r\n") {
        "crlf".to_string()
    } else {
        "lf".to_string()
    }
}

fn looks_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8192).any(|b| *b == 0)
}

pub fn read(path: &Path) -> Result<FileDoc, String> {
    read_with_encoding(path, None)
}

pub fn read_with_encoding(path: &Path, encoding_override: Option<&str>) -> Result<FileDoc, String> {
    let meta = fs::metadata(path).map_err(|e| format!("无法读取文件信息：{e}"))?;
    if meta.is_dir() {
        return Err("这是一个文件夹".to_string());
    }
    let bytes = fs::read(path).map_err(|e| format!("读取失败：{e}"))?;
    if looks_binary(&bytes) {
        return Err("二进制文件不支持预览".to_string());
    }

    let (text, encoding) = decode_with_override(&bytes, encoding_override);
    let eol = detect_eol(&text);

    Ok(FileDoc {
        path: path.to_string_lossy().into_owned(),
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned()),
        text: text.replace("\r\n", "\n"),
        mtime_ms: mtime_ms(&meta),
        size: meta.len(),
        encoding,
        eol,
    })
}

pub fn save(
    path: &Path,
    text: &str,
    expected_mtime_ms: u64,
    encoding: &str,
    eol: &str,
    force: bool,
) -> Result<SaveResult, String> {
    if !force {
        if let Ok(meta) = fs::metadata(path) {
            let current = mtime_ms(&meta);
            if expected_mtime_ms != 0 && current != expected_mtime_ms {
                return Err("conflict".to_string());
            }
        }
    }

    let body = if eol == "crlf" {
        text.replace('\n', "\r\n")
    } else {
        text.to_string()
    };
    let bytes = encode(&body, encoding);
    fs::write(path, &bytes).map_err(|e| format!("保存失败：{e}"))?;

    let meta = fs::metadata(path).map_err(|e| format!("保存后读取信息失败：{e}"))?;
    Ok(SaveResult {
        mtime_ms: mtime_ms(&meta),
        size: meta.len(),
    })
}

pub fn mtime_of(path: &Path) -> Option<u64> {
    fs::metadata(path).ok().map(|m| mtime_ms(&m))
}
