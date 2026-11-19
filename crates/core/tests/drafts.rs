use std::fs;
use std::path::PathBuf;

use npd_core::DraftStore;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("npds-drafts-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn drafts_survive_reopen() {
    let dir = temp_dir("reopen");
    let store = DraftStore::new(dir.clone());
    store.save("abc-1", "未命名 1", "第一行\n中文内容", Some("java"), Some("text")).unwrap();

    let reopened = DraftStore::new(dir.clone());
    let drafts = reopened.list();
    assert_eq!(drafts.len(), 1);
    assert_eq!(drafts[0].id, "abc-1");
    assert_eq!(drafts[0].name, "未命名 1");
    assert_eq!(drafts[0].text, "第一行\n中文内容");
    assert_eq!(drafts[0].language.as_deref(), Some("java"));
    assert_eq!(drafts[0].doc_type.as_deref(), Some("text"));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn saving_again_updates_in_place() {
    let dir = temp_dir("update");
    let store = DraftStore::new(dir.clone());
    store.save("d1", "未命名 1", "a", None, None).unwrap();
    store.save("d1", "未命名 1", "ab", None, None).unwrap();
    store.save("d2", "未命名 2", "b", None, None).unwrap();

    let drafts = store.list();
    assert_eq!(drafts.len(), 2);
    let first = drafts.iter().find(|d| d.id == "d1").unwrap();
    assert_eq!(first.text, "ab");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn delete_removes_body_and_index_entry() {
    let dir = temp_dir("delete");
    let store = DraftStore::new(dir.clone());
    store.save("gone", "未命名", "x", None, None).unwrap();
    store.delete("gone").unwrap();
    assert!(store.list().is_empty());
    assert!(!dir.join("gone.txt").exists());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn unsafe_ids_are_rejected() {
    let dir = temp_dir("unsafe");
    let store = DraftStore::new(dir.clone());
    assert!(store.save("../escape", "x", "y", None, None).is_err());
    assert!(store.delete("a/b").is_err());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn missing_body_files_are_skipped() {
    let dir = temp_dir("missing");
    let store = DraftStore::new(dir.clone());
    store.save("keep", "保留", "ok", None, None).unwrap();
    store.save("drop", "丢失", "bye", None, None).unwrap();
    fs::remove_file(dir.join("drop.txt")).unwrap();
    let drafts = store.list();
    assert_eq!(drafts.len(), 1);
    assert_eq!(drafts[0].id, "keep");
    let _ = fs::remove_dir_all(&dir);
}
