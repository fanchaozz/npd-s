//! 目录内文本搜索：供「在文件夹中查找」使用，不做索引，每次按需扫描。

use std::collections::VecDeque;
use std::path::Path;

/// 单次搜索返回的命中上限，超出后标记 `truncated`。
pub const MAX_HITS: usize = 500;
/// 超过此大小的文件直接跳过，避免把日志和产物读进内存。
pub const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
/// 目录遍历深度上限。
const MAX_DEPTH: usize = 16;
/// 预览行截断长度（字符数）。
const PREVIEW_CHARS: usize = 200;

const SKIP_DIRS: [&str; 16] = [
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "coverage",
    "__pycache__",
    ".venv",
    "venv",
    ".git",
    ".idea",
    ".gradle",
    ".next",
    ".nuxt",
    ".cache",
    ".svn",
];

const BINARY_EXT: [&str; 16] = [
    "png", "jpg", "jpeg", "gif", "bmp", "ico", "webp", "pdf", "zip", "gz", "tar", "7z", "jar",
    "class", "exe", "dll",
];

#[derive(Debug, Clone, serde::Serialize)]
pub struct SearchHit {
    pub line: u32,
    pub column: u32,
    /// 命中行内容（去掉缩进，过长时围绕命中处截断）。
    pub preview: String,
    /// 命中片段在 `preview` 中的字符偏移与长度。
    pub start: u32,
    pub len: u32,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct FileHits {
    pub path: String,
    pub name: String,
    pub hits: Vec<SearchHit>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct SearchOutcome {
    pub files: Vec<FileHits>,
    pub scanned: usize,
    pub truncated: bool,
}

pub struct Query<'a> {
    pub root: &'a str,
    pub needle: &'a str,
    pub case_sensitive: bool,
}

pub fn search_files(query: &Query) -> Result<SearchOutcome, String> {
    let needle = query.needle.trim();
    if needle.is_empty() {
        return Ok(SearchOutcome {
            files: Vec::new(),
            scanned: 0,
            truncated: false,
        });
    }

    let root = Path::new(query.root);
    if !root.is_dir() {
        return Err(format!("搜索范围不是文件夹：{}", query.root));
    }

    let mut files = Vec::new();
    let mut scanned = 0usize;
    let mut hits_total = 0usize;
    let mut truncated = false;
    let mut queue: VecDeque<(std::path::PathBuf, usize)> = VecDeque::new();
    queue.push_back((root.to_path_buf(), 0));

    while let Some((dir, depth)) = queue.pop_front() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut children: Vec<_> = entries.filter_map(|entry| entry.ok()).collect();
        children.sort_by_key(|entry| entry.file_name());

        for entry in children {
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                let name = entry.file_name().to_string_lossy().to_string();
                if depth + 1 > MAX_DEPTH || name.starts_with('.') || SKIP_DIRS.contains(&name.as_str()) {
                    continue;
                }
                queue.push_back((path, depth + 1));
                continue;
            }

            if hits_total >= MAX_HITS {
                truncated = true;
                return Ok(SearchOutcome {
                    files,
                    scanned,
                    truncated,
                });
            }

            let Some(hits) = scan_file(&path, needle, query.case_sensitive) else {
                continue;
            };
            scanned += 1;
            if hits.is_empty() {
                continue;
            }
            hits_total += hits.len();
            files.push(FileHits {
                name: entry.file_name().to_string_lossy().to_string(),
                path: path.to_string_lossy().to_string(),
                hits,
            });
            if hits_total >= MAX_HITS {
                truncated = true;
                break;
            }
        }
    }

    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(SearchOutcome {
        files,
        scanned,
        truncated,
    })
}

/// 读取并逐行匹配；不可读、二进制或超限的文件返回 `None`。
fn scan_file(path: &Path, needle: &str, case_sensitive: bool) -> Option<Vec<SearchHit>> {
    let lower = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    if BINARY_EXT.contains(&lower.as_str()) {
        return None;
    }

    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return None;
    }

    let bytes = std::fs::read(path).ok()?;
    if bytes[..bytes.len().min(8192)].contains(&0) {
        return None;
    }
    let text = String::from_utf8(bytes).ok()?;

    let needle_chars = needle.chars().count();
    let mut hits = Vec::new();
    for (index, line) in text.lines().enumerate() {
        let mut from = 0usize;
        while let Some(at) = find(line, needle, case_sensitive, from) {
            hits.push(make_hit(line, at, needle_chars, index as u32 + 1));
            from = at + needle.len();
            if hits.len() >= MAX_HITS {
                return Some(hits);
            }
        }
    }
    Some(hits)
}

/// ASCII 比较忽略大小写；非 ASCII 关键字按原样匹配，避免小写化改变字节偏移。
fn find(haystack: &str, needle: &str, case_sensitive: bool, from: usize) -> Option<usize> {
    if case_sensitive || !needle.is_ascii() {
        return haystack[from..].find(needle).map(|at| at + from);
    }
    let hay = haystack.as_bytes();
    let pattern = needle.as_bytes();
    if pattern.len() > hay.len() {
        return None;
    }
    (from..=hay.len() - pattern.len()).find(|&start| {
        hay[start..start + pattern.len()].eq_ignore_ascii_case(pattern)
    })
}

/// `start` / `len` / `column` 都以 UTF-16 码元计数，与前端字符串切片一致。
fn make_hit(line: &str, at: usize, len: usize, line_no: u32) -> SearchHit {
    let lead = line.len() - line.trim_start().len();
    let column = line[..at].encode_utf16().count() as u32 + 1;

    let body: Vec<char> = line[lead.min(line.len())..].chars().collect();
    let hit_start = line[lead.min(line.len())..at.min(line.len())].chars().count();
    let hit_len = line[at..].chars().take(len).count().max(1);

    let (window_start, window_end) = if body.len() <= PREVIEW_CHARS {
        (0, body.len())
    } else {
        let from = hit_start.saturating_sub(PREVIEW_CHARS / 3);
        (from, (from + PREVIEW_CHARS).min(body.len()))
    };

    let mut preview = String::new();
    if window_start > 0 {
        preview.push('…');
    }
    preview.extend(&body[window_start..window_end]);
    if window_end < body.len() {
        preview.push('…');
    }

    let prefix_chars = window_start;
    let lead_ellipsis = usize::from(window_start > 0);
    let before: usize = body[prefix_chars..hit_start]
        .iter()
        .map(|c| c.len_utf16())
        .sum();
    let start = lead_ellipsis + before;
    let length: usize = body[hit_start.min(body.len())..]
        .iter()
        .take(hit_len)
        .map(|c| c.len_utf16())
        .sum();

    SearchHit {
        line: line_no,
        column,
        preview,
        start: start as u32,
        len: length.max(1) as u32,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 按 UTF-16 码元切片，模拟前端 `String.slice`。
    fn slice_utf16(text: &str, start: usize, len: usize) -> String {
        let units: Vec<u16> = text.encode_utf16().collect();
        String::from_utf16_lossy(&units[start..(start + len).min(units.len())])
    }

    fn temp_tree(name: &str, files: &[(&str, &str)]) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("npd-search-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for (rel, body) in files {
            let path = root.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, body).unwrap();
        }
        root
    }

    #[test]
    fn finds_matches_and_reports_positions() {
        let root = temp_tree(
            "basic",
            &[
                ("a.txt", "hello World\nsecond world\n"),
                ("sub/b.txt", "nothing here\n"),
            ],
        );
        let outcome = search_files(&Query {
            root: root.to_str().unwrap(),
            needle: "world",
            case_sensitive: false,
        })
        .unwrap();

        assert_eq!(outcome.files.len(), 1);
        let hits = &outcome.files[0].hits;
        assert_eq!(hits.len(), 2);
        assert_eq!((hits[0].line, hits[0].column), (1, 7));
        assert_eq!(slice_utf16(&hits[0].preview, hits[0].start as usize, hits[0].len as usize), "World");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn multibyte_lines_report_utf16_offsets() {
        let body = "前缀内容需要足够长才能触发窗口截断".repeat(20) + "命中关键字" + &"尾巴".repeat(40);
        let root = temp_tree("mb", &[("cn.txt", &format!("{body}
"))]);
        let outcome = search_files(&Query {
            root: root.to_str().unwrap(),
            needle: "命中关键字",
            case_sensitive: true,
        })
        .unwrap();
        let hit = &outcome.files[0].hits[0];
        assert_eq!(
            slice_utf16(&hit.preview, hit.start as usize, hit.len as usize),
            "命中关键字"
        );
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn skips_heavy_directories_and_binary_files() {
        let root = temp_tree(
            "skip",
            &[
                ("src/a.txt", "needle\n"),
                ("node_modules/x.js", "needle\n"),
                (".git/config", "needle\n"),
            ],
        );
        std::fs::write(root.join("blob.bin"), b"needle\0\0").unwrap();

        let outcome = search_files(&Query {
            root: root.to_str().unwrap(),
            needle: "needle",
            case_sensitive: true,
        })
        .unwrap();

        let paths: Vec<&str> = outcome.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths.len(), 1, "{paths:?}");
        assert!(paths[0].ends_with("a.txt"), "{paths:?}");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn long_lines_are_windowed_around_the_hit() {
        let filler = "x".repeat(400);
        let body = format!("{filler}needle{filler}\n");
        let root = temp_tree("window", &[("long.txt", &body)]);
        let outcome = search_files(&Query {
            root: root.to_str().unwrap(),
            needle: "needle",
            case_sensitive: true,
        })
        .unwrap();
        let hit = &outcome.files[0].hits[0];
        assert!(hit.preview.chars().count() <= PREVIEW_CHARS + 2);
        assert_eq!(slice_utf16(&hit.preview, hit.start as usize, hit.len as usize), "needle");
        std::fs::remove_dir_all(&root).unwrap();
    }
}
