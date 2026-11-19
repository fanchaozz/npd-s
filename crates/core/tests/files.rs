use std::fs;
use std::path::PathBuf;

use encoding_rs::GB18030;
use npd_core::files;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("npds-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn crlf_is_normalized_on_read_and_restored_on_save() {
    let dir = temp_dir("crlf");
    let path = dir.join("a.properties");
    fs::write(&path, b"a=1\r\nb=2\r\n").unwrap();

    let doc = files::read(&path).unwrap();
    assert_eq!(doc.text, "a=1\nb=2\n");
    assert_eq!(doc.eol, "crlf");
    assert_eq!(doc.encoding, "utf-8");

    files::save(&path, &doc.text, doc.mtime_ms, &doc.encoding, &doc.eol, false).unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"a=1\r\nb=2\r\n");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn gb18030_is_detected_and_round_tripped() {
    let dir = temp_dir("gbk");
    let path = dir.join("zh.properties");
    let (bytes, _, _) = GB18030.encode("中文=值\n");
    fs::write(&path, &bytes).unwrap();

    let doc = files::read(&path).unwrap();
    assert_eq!(doc.encoding, "gb18030");
    assert_eq!(doc.text, "中文=值\n");

    files::save(&path, "中文=新值\n", doc.mtime_ms, &doc.encoding, &doc.eol, false).unwrap();
    let written = fs::read(&path).unwrap();
    let (expected, _, _) = GB18030.encode("中文=新值\n");
    assert_eq!(written, expected.to_vec());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn bom_is_preserved() {
    let dir = temp_dir("bom");
    let path = dir.join("a.json");
    let mut raw = vec![0xEF, 0xBB, 0xBF];
    raw.extend_from_slice(b"{\"a\":1}\n");
    fs::write(&path, &raw).unwrap();

    let doc = files::read(&path).unwrap();
    assert_eq!(doc.encoding, "utf-8-bom");
    assert_eq!(doc.text, "{\"a\":1}\n");
    assert!(!doc.text.starts_with('\u{feff}'));

    files::save(&path, &doc.text, doc.mtime_ms, &doc.encoding, &doc.eol, false).unwrap();
    assert_eq!(fs::read(&path).unwrap(), raw);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn external_change_is_reported_as_conflict() {
    let dir = temp_dir("conflict");
    let path = dir.join("a.txt");
    fs::write(&path, b"one").unwrap();

    let doc = files::read(&path).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(20));
    fs::write(&path, b"two").unwrap();

    let err = files::save(&path, "mine", doc.mtime_ms, &doc.encoding, &doc.eol, false).unwrap_err();
    assert_eq!(err, "conflict");

    files::save(&path, "mine", doc.mtime_ms, &doc.encoding, &doc.eol, true).unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"mine");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn binary_files_are_rejected() {
    let dir = temp_dir("binary");
    let path = dir.join("a.bin");
    fs::write(&path, [0x00, 0x01, 0x02, 0xFF]).unwrap();
    let err = files::read(&path).unwrap_err();
    assert!(err.contains("二进制"), "{err}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn directory_is_rejected() {
    let dir = temp_dir("dir");
    let err = files::read(&dir).unwrap_err();
    assert!(err.contains("文件夹"), "{err}");
    let _ = fs::remove_dir_all(&dir);
}
