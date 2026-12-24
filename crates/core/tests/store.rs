use std::fs;
use std::path::PathBuf;

use npd_core::Store;

fn temp_path(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("npds-store-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir.join("state.json")
}

#[test]
fn recents_are_ordered_deduped_and_persisted() {
    let path = temp_path("recents");
    let mut store = Store::open(path.clone());
    store.record_open("C:/a/one.java").unwrap();
    store.record_open("C:/a/two.java").unwrap();
    store.record_open("C:/a/one.java").unwrap();

    let data = store.data();
    assert_eq!(data.recents.len(), 2);
    assert_eq!(data.recents[0].path, "C:/a/one.java");
    assert_eq!(data.recents[0].name, "one.java");

    let reopened = Store::open(path.clone());
    assert_eq!(reopened.data().recents.len(), 2);
    assert_eq!(reopened.data().recents[0].path, "C:/a/one.java");

    store.forget_recent("C:/a/one.java").unwrap();
    assert_eq!(store.data().recents.len(), 1);
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn recents_are_capped() {
    let path = temp_path("cap");
    let mut store = Store::open(path.clone());
    for i in 0..80 {
        store.record_open(&format!("C:/a/f{i}.java")).unwrap();
    }
    assert_eq!(store.data().recents.len(), 60);
    assert_eq!(store.data().recents[0].path, "C:/a/f79.java");
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn groups_survive_reload_and_keep_unique_items() {
    let path = temp_path("groups");
    let mut store = Store::open(path.clone());
    let group = store.create_group("测试组", None).unwrap();
    store.add_to_group(&group.id, "C:/a/one.java").unwrap();
    store.add_to_group(&group.id, "C:/a/one.java").unwrap();
    store.add_to_group(&group.id, "C:/a/two.java").unwrap();
    store.rename_group(&group.id, "改名后").unwrap();

    let reopened = Store::open(path.clone());
    let groups = &reopened.data().groups;
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].name, "改名后");
    assert_eq!(groups[0].items.len(), 2);

    let mut reopened = reopened;
    reopened.remove_from_group(&group.id, "C:/a/one.java").unwrap();
    assert_eq!(reopened.data().groups[0].items, vec!["C:/a/two.java"]);
    reopened.delete_group(&group.id).unwrap();
    assert!(reopened.data().groups.is_empty());
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn corrupt_state_is_quarantined() {
    let path = temp_path("corrupt");
    fs::write(&path, b"{ not json").unwrap();
    let store = Store::open(path.clone());
    assert!(store.data().groups.is_empty());
    assert!(path.with_extension("json.broken").exists(), "broken file should be kept");
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn session_is_persisted_and_restored() {
    use npd_core::{SessionData, SessionTab};

    let path = temp_path("session");
    let mut store = Store::open(path.clone());
    assert!(store.get_session().is_none());

    let session = SessionData {
        tabs: vec![
            SessionTab {
                path: Some("C:/a/main.rs".to_string()),
                name: "main.rs".to_string(),
                kind: "file".to_string(),
                doc_type: Some("text".to_string()),
                line: Some(42),
                col: Some(10),
                language: Some("java".to_string()),
            },
            SessionTab {
                path: None,
                name: "新建草稿".to_string(),
                kind: "untitled".to_string(),
                doc_type: Some("text".to_string()),
                line: None,
                col: None,
                language: None,
            },
        ],
        active_index: Some(0),
    };

    store.save_session(session.clone()).unwrap();
    assert_eq!(store.get_session(), Some(session.clone()));

    let reopened = Store::open(path.clone());
    assert_eq!(reopened.get_session(), Some(session));
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn pinned_recents_stay_on_top() {
    let path = temp_path("pinned");
    let mut store = Store::open(path.clone());
    store.record_open("C:/a/one.java").unwrap();
    store.record_open("C:/a/two.java").unwrap();
    store.set_pinned("C:/a/one.java", true).unwrap();

    // 置顶项排在最前，即使它更早打开
    assert_eq!(store.data().recents[0].path, "C:/a/one.java");
    assert!(store.data().recents[0].pinned);

    // 再次打开别的文件不会把置顶项挤下去
    store.record_open("C:/a/three.java").unwrap();
    assert_eq!(store.data().recents[0].path, "C:/a/one.java");

    // 重新打开置顶文件后仍保持置顶
    store.record_open("C:/a/one.java").unwrap();
    assert_eq!(store.data().recents[0].path, "C:/a/one.java");
    assert!(store.data().recents[0].pinned);

    let reopened = Store::open(path.clone());
    assert!(reopened.data().recents[0].pinned);

    let mut store = reopened;
    store.set_pinned("C:/a/one.java", false).unwrap();
    assert_eq!(store.data().recents[0].path, "C:/a/one.java"); // 刚打开过，自然在最前
    assert!(!store.data().recents[0].pinned);
    let _ = fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn clear_recents_empties_the_list_but_keeps_groups() {
    let dir = std::env::temp_dir().join(format!("npd-clear-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("state.json");

    let mut store = Store::open(path.clone());
    let file = dir.join("a.txt");
    std::fs::write(&file, "a").unwrap();
    store.record_open(file.to_str().unwrap()).unwrap();
    let group = store.create_group("g", None).unwrap();
    store.add_to_group(&group.id, file.to_str().unwrap()).unwrap();

    store.clear_recents().unwrap();
    let data = Store::open(path).data().clone();
    assert!(data.recents.is_empty());
    assert_eq!(data.groups.len(), 1);
    assert_eq!(data.groups[0].items.len(), 1);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn groups_can_be_reordered() {
    let dir = std::env::temp_dir().join(format!("npd-reorder-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("state.json");

    let mut store = Store::open(path.clone());
    let a = store.create_group("a", None).unwrap();
    let b = store.create_group("b", None).unwrap();
    let c = store.create_group("c", None).unwrap();

    store.reorder_groups(&[c.id.clone(), a.id.clone(), b.id.clone()]).unwrap();
    let names: Vec<String> = Store::open(path.clone()).data().groups.iter().map(|g| g.name.clone()).collect();
    assert_eq!(names, vec!["c", "a", "b"]);

    // 只列出部分 id 时，未列出的按原顺序补在后面
    store.reorder_groups(&[b.id.clone()]).unwrap();
    let names: Vec<String> = Store::open(path).data().groups.iter().map(|g| g.name.clone()).collect();
    assert_eq!(names, vec!["b", "c", "a"]);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn group_items_can_be_reordered_and_persisted() {
    let dir = std::env::temp_dir().join(format!("npd-reorder-items-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("state.json");

    let mut store = Store::open(path.clone());
    let group = store.create_group("g", None).unwrap();
    for item in ["C:/a/one.txt", "C:/a/two.txt", "C:/a/three.txt"] {
        store.add_to_group(&group.id, item).unwrap();
    }

    store
        .reorder_group_items(
            &group.id,
            &[
                "c:/a/THREE.txt".to_string(),
                "C:/a/one.txt".to_string(),
                "C:/a/two.txt".to_string(),
            ],
        )
        .unwrap();
    let reopened = Store::open(path.clone());
    assert_eq!(
        reopened.data().groups[0].items,
        vec!["C:/a/three.txt", "C:/a/one.txt", "C:/a/two.txt"]
    );

    // 未列出的条目保持相对顺序补在后面
    let mut reopened = reopened;
    reopened
        .reorder_group_items(&group.id, &["C:/a/one.txt".to_string()])
        .unwrap();
    assert_eq!(
        reopened.data().groups[0].items,
        vec!["C:/a/one.txt", "C:/a/three.txt", "C:/a/two.txt"]
    );

    assert!(reopened
        .reorder_group_items("missing", &["C:/a/one.txt".to_string()])
        .is_err());
    std::fs::remove_dir_all(&dir).unwrap();
}
