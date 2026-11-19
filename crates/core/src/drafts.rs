use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn safe_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 64
        || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("草稿 id 非法".to_string());
    }
    Ok(())
}

#[derive(Serialize, Deserialize, Clone)]
struct DraftMeta {
    id: String,
    name: String,
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    doc_type: Option<String>,
    updated_at: u64,
}

#[derive(Serialize)]
pub struct Draft {
    pub id: String,
    pub name: String,
    pub language: Option<String>,
    pub doc_type: Option<String>,
    pub updated_at: u64,
    pub text: String,
}

/// Unsaved new-file content, kept as one file per draft so a large buffer does not
/// rewrite the whole index on every keystroke.
pub struct DraftStore {
    dir: PathBuf,
}

impl DraftStore {
    pub fn new(dir: PathBuf) -> Self {
        DraftStore { dir }
    }

    fn index_path(&self) -> PathBuf {
        self.dir.join("index.json")
    }

    fn body_path(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.txt"))
    }

    fn read_index(&self) -> Vec<DraftMeta> {
        fs::read_to_string(self.index_path())
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    fn write_index(&self, metas: &[DraftMeta]) -> Result<(), String> {
        fs::create_dir_all(&self.dir).map_err(|e| format!("无法创建草稿目录：{e}"))?;
        let body = serde_json::to_string_pretty(metas).map_err(|e| e.to_string())?;
        let tmp = self.index_path().with_extension("json.tmp");
        fs::write(&tmp, body).map_err(|e| format!("写入草稿索引失败：{e}"))?;
        fs::rename(&tmp, self.index_path()).map_err(|e| format!("替换草稿索引失败：{e}"))
    }

    /// Newest first; drafts whose body file vanished are dropped.
    pub fn list(&self) -> Vec<Draft> {
        let mut drafts: Vec<Draft> = self
            .read_index()
            .into_iter()
            .filter_map(|meta| {
                let text = fs::read_to_string(self.body_path(&meta.id)).ok()?;
                Some(Draft {
                    id: meta.id,
                    name: meta.name,
                    language: meta.language,
                    doc_type: meta.doc_type,
                    updated_at: meta.updated_at,
                    text,
                })
            })
            .collect();
        drafts.sort_by_key(|d| std::cmp::Reverse(d.updated_at));
        drafts
    }

    pub fn save(
        &self,
        id: &str,
        name: &str,
        text: &str,
        language: Option<&str>,
        doc_type: Option<&str>,
    ) -> Result<(), String> {
        safe_id(id)?;
        fs::create_dir_all(&self.dir).map_err(|e| format!("无法创建草稿目录：{e}"))?;
        fs::write(self.body_path(id), text).map_err(|e| format!("写入草稿失败：{e}"))?;

        let mut metas = self.read_index();
        let meta = DraftMeta {
            id: id.to_string(),
            name: name.to_string(),
            language: language.map(|l| l.to_string()),
            doc_type: doc_type.map(|t| t.to_string()),
            updated_at: now_ms(),
        };
        match metas.iter_mut().find(|m| m.id == id) {
            Some(existing) => *existing = meta,
            None => metas.push(meta),
        }
        self.write_index(&metas)
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        safe_id(id)?;
        let _ = fs::remove_file(self.body_path(id));
        let metas: Vec<DraftMeta> = self.read_index().into_iter().filter(|m| m.id != id).collect();
        self.write_index(&metas)
    }
}

/// Keeps `path`'s parent directory usable for tests without exposing the store type.
pub fn default_dir(config_dir: &Path) -> PathBuf {
    config_dir.join("drafts")
}
