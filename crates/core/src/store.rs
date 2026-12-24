use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

const MAX_RECENTS: usize = 60;

#[derive(Serialize, Deserialize, Clone)]
pub struct RecentEntry {
    pub path: String,
    pub name: String,
    pub opened_at: u64,
    /// 置顶后的条目无关打开时间，恒排在近期列表最前。
    #[serde(default)]
    pub pinned: bool,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Group {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub items: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq, Eq)]
pub struct SessionTab {
    #[serde(default)]
    pub path: Option<String>,
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub doc_type: Option<String>,
    #[serde(default)]
    pub line: Option<usize>,
    #[serde(default)]
    pub col: Option<usize>,
    /// 手动指定的高亮语言；`None` 表示按扩展名自动识别。
    #[serde(default)]
    pub language: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq, Eq)]
pub struct SessionData {
    #[serde(default)]
    pub tabs: Vec<SessionTab>,
    #[serde(default)]
    pub active_index: Option<usize>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Data {
    #[serde(default)]
    pub recents: Vec<RecentEntry>,
    #[serde(default)]
    pub groups: Vec<Group>,
    #[serde(default)]
    pub session: Option<SessionData>,
}

pub struct Store {
    path: PathBuf,
    data: Data,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn file_name_of(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string())
}

/// 置顶优先，组内按最近打开时间倒序。
fn sort_recents(list: &mut [RecentEntry]) {
    list.sort_by(|a, b| b.pinned.cmp(&a.pinned).then(b.opened_at.cmp(&a.opened_at)));
}

impl Store {
    /// Loads state, moving an unreadable file aside instead of failing to start.
    pub fn open(path: PathBuf) -> Store {
        let data = match fs::read_to_string(&path) {
            Ok(raw) => serde_json::from_str(&raw).unwrap_or_else(|_| {
                let _ = fs::rename(&path, path.with_extension("json.broken"));
                Data::default()
            }),
            Err(_) => Data::default(),
        };
        Store { path, data }
    }

    pub fn data(&self) -> &Data {
        &self.data
    }

    fn persist(&self) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("无法创建配置目录：{e}"))?;
        }
        let body = serde_json::to_string_pretty(&self.data).map_err(|e| e.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, body).map_err(|e| format!("写入失败：{e}"))?;
        fs::rename(&tmp, &self.path).map_err(|e| format!("替换失败：{e}"))
    }

    pub fn record_open(&mut self, path: &str) -> Result<(), String> {
        let name = file_name_of(path);
        let pinned = self
            .data
            .recents
            .iter()
            .find(|r| r.path.eq_ignore_ascii_case(path))
            .map(|r| r.pinned)
            .unwrap_or(false);
        self.data.recents.retain(|r| !r.path.eq_ignore_ascii_case(path));
        self.data.recents.insert(
            0,
            RecentEntry {
                path: path.to_string(),
                name,
                opened_at: now_ms(),
                pinned,
            },
        );
        sort_recents(&mut self.data.recents);
        self.data.recents.truncate(MAX_RECENTS);
        self.persist()
    }

    pub fn set_pinned(&mut self, path: &str, pinned: bool) -> Result<(), String> {
        let entry = self
            .data
            .recents
            .iter_mut()
            .find(|r| r.path.eq_ignore_ascii_case(path))
            .ok_or_else(|| "该文件不在近期列表中".to_string())?;
        entry.pinned = pinned;
        sort_recents(&mut self.data.recents);
        self.persist()
    }

    /// 清空近期列表；分组里的条目不受影响。
    pub fn clear_recents(&mut self) -> Result<(), String> {
        if self.data.recents.is_empty() {
            return Ok(());
        }
        self.data.recents.clear();
        self.persist()
    }

    pub fn forget_recent(&mut self, path: &str) -> Result<(), String> {
        self.data.recents.retain(|r| !r.path.eq_ignore_ascii_case(path));
        self.persist()
    }

    pub fn create_group(&mut self, name: &str, path: Option<&str>) -> Result<Group, String> {
        let id = format!("g{}", now_ms());
        let mut group = Group {
            id: id.clone(),
            name: name.trim().to_string(),
            items: Vec::new(),
        };
        if group.name.is_empty() {
            group.name = "未命名分组".to_string();
        }
        if let Some(p) = path {
            group.items.push(p.to_string());
        }
        self.data.groups.push(group.clone());
        self.persist()?;
        Ok(group)
    }

    pub fn rename_group(&mut self, id: &str, name: &str) -> Result<(), String> {
        let group = self
            .data
            .groups
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or_else(|| "分组不存在".to_string())?;
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            group.name = trimmed.to_string();
        }
        self.persist()
    }

    /// 按给定顺序重排分组；未列出的分组保持相对顺序排到末尾。
    pub fn reorder_groups(&mut self, ids: &[String]) -> Result<(), String> {
        let mut remaining = self.data.groups.clone();
        let mut ordered = Vec::with_capacity(remaining.len());
        for id in ids {
            if let Some(index) = remaining.iter().position(|g| &g.id == id) {
                ordered.push(remaining.remove(index));
            }
        }
        ordered.extend(remaining);
        self.data.groups = ordered;
        self.persist()
    }

    pub fn delete_group(&mut self, id: &str) -> Result<(), String> {
        self.data.groups.retain(|g| g.id != id);
        self.persist()
    }

    pub fn add_to_group(&mut self, id: &str, path: &str) -> Result<(), String> {
        let group = self
            .data
            .groups
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or_else(|| "分组不存在".to_string())?;
        if !group.items.iter().any(|p| p.eq_ignore_ascii_case(path)) {
            group.items.push(path.to_string());
        }
        self.persist()
    }

    /// Reorders a group's items to match `items`; any unlisted items keep their
    /// relative order at the end, and item matching is case-insensitive.
    pub fn reorder_group_items(&mut self, id: &str, items: &[String]) -> Result<(), String> {
        let group = self
            .data
            .groups
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or_else(|| "分组不存在".to_string())?;
        let current = group.items.clone();
        let mut remaining = current.clone();
        let mut ordered = Vec::with_capacity(remaining.len());
        for item in items {
            if let Some(index) = remaining.iter().position(|p| p.eq_ignore_ascii_case(item)) {
                ordered.push(remaining.remove(index));
            }
        }
        ordered.extend(remaining);
        if ordered == current {
            return Ok(());
        }
        group.items = ordered;
        self.persist()
    }

    pub fn remove_from_group(&mut self, id: &str, path: &str) -> Result<(), String> {
        let group = self
            .data
            .groups
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or_else(|| "分组不存在".to_string())?;
        group.items.retain(|p| !p.eq_ignore_ascii_case(path));
        self.persist()
    }

    pub fn save_session(&mut self, session: SessionData) -> Result<(), String> {
        if self.data.session.as_ref() == Some(&session) {
            return Ok(());
        }
        self.data.session = Some(session);
        self.persist()
    }

    pub fn get_session(&self) -> Option<SessionData> {
        self.data.session.clone()
    }
}
