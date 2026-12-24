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
    let needle_lower = (!query.case_sensitive && needle.is_ascii()).then(|| needle.to_ascii_lowercase());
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

            let remaining = MAX_HITS - hits_total;
            let Some(mut hits) = scan_file(
                &path,
                needle,
                needle_lower.as_deref(),
                remaining + 1,
            ) else {
                continue;
            };
            scanned += 1;
            if hits.is_empty() {
                continue;
            }
            let over_limit = hits.len() > remaining;
            if over_limit {
                hits.truncate(remaining);
                truncated = true;
            }
            hits_total += hits.len();
            if !hits.is_empty() {
                files.push(FileHits {
                    name: entry.file_name().to_string_lossy().to_string(),
                    path: path.to_string_lossy().to_string(),
                    hits,
                });
            }
            if over_limit {
                break;
            }
        }
        if truncated {
            break;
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
fn scan_file(path: &Path, needle: &str, needle_lower: Option<&str>, limit: usize) -> Option<Vec<SearchHit>> {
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
        let line_no = index as u32 + 1;
        let mut from = 0usize;
        if let Some(pattern) = needle_lower {
            let lower_line = line.to_ascii_lowercase();
            while let Some(at) = lower_line[from..].find(pattern).map(|rel| from + rel) {
                hits.push(make_hit(line, at, needle_chars, line_no));
                from = at + pattern.len();
                if hits.len() >= limit {
                    return Some(hits);
                }
            }
        } else {
            while let Some(at) = line[from..].find(needle).map(|rel| from + rel) {
                hits.push(make_hit(line, at, needle_chars, line_no));
                from = at + needle.len();
                if hits.len() >= limit {
                    return Some(hits);
                }
            }
        }
    }
    Some(hits)
}

/// `start` / `len` / `column` 都以 UTF-16 码元计数，与前端字符串切片一致。
fn make_hit(line: &str, at: usize, len: usize, line_no: u32) -> SearchHit {
    let trimmed = line.len() - line.trim_start().len();
    let lead = trimmed.min(at);
    let column = line[..at].encode_utf16().count() as u32 + 1;

    let body: Vec<char> = line[lead..].chars().collect();
    let hit_start = line[lead..at].chars().count();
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

    fn next_random(state: &mut u64) -> u64 {
        let mut x = *state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        *state = x;
        x
    }

    #[test]
    fn hit_offsets_slice_back_to_the_match_for_generated_unicode_lines() {
        const POOL: &[char] = &['a', 'B', 'z', ' ', '\t', '中', '文', '测', 'é', 'ß', '😀', '𝄞'];
        let mut seed = 0x5e_a2c4u64;
        for _ in 0..2000 {
            let line_len = (next_random(&mut seed) % 90) as usize;
            let line: String = (0..line_len)
                .map(|_| POOL[(next_random(&mut seed) as usize) % POOL.len()])
                .collect();
            let needle_len = 1 + (next_random(&mut seed) % 4) as usize;
            let needle: String = (0..needle_len)
                .map(|_| POOL[(next_random(&mut seed) as usize) % POOL.len()])
                .collect();
            let needle_chars = needle.chars().count();
            let mut from = 0usize;
            while let Some(rel) = line[from..].find(&needle) {
                let at = from + rel;
                let hit = make_hit(&line, at, needle_chars, 9);
                assert_eq!(
                    slice_utf16(&hit.preview, hit.start as usize, hit.len as usize),
                    needle,
                    "line={line:?} at={at}"
                );
                assert_eq!(hit.column, line[..at].encode_utf16().count() as u32 + 1);
                assert_eq!(hit.line, 9);
                from = at + needle.len();
            }
        }
    }

    #[test]
    fn hit_offsets_are_safe_when_the_match_starts_in_indentation() {
        let line = "    needle at indent";
        let hit = make_hit(line, 4, 6, 1);
        assert_eq!(
            slice_utf16(&hit.preview, hit.start as usize, hit.len as usize),
            "needle"
        );
        assert_eq!(hit.column, 5);
        // Direct call with a whitespace-leading match must not panic either.
        let hit = make_hit(line, 0, 1, 1);
        assert_eq!(slice_utf16(&hit.preview, hit.start as usize, hit.len as usize), " ");
    }

    #[test]
    fn case_insensitive_scan_aligns_with_lowercased_lines() {
        let root = temp_tree(
            "fold",
            &[(
                "mixed.txt",
                "Alpha BETA alpha\n中文AbC中文 abc\nno match here\n",
            )],
        );
        let path = root.join("mixed.txt");
        let needle = "abc";
        let lower = needle.to_ascii_lowercase();
        let hits = scan_file(&path, needle, Some(&lower), 100).unwrap();
        assert_eq!(hits.len(), 2);
        let columns: Vec<u32> = hits.iter().map(|hit| hit.column).collect();
        assert_eq!(columns, vec![3, 9], "{hits:?}");
        for hit in &hits {
            assert_eq!(
                slice_utf16(&hit.preview, hit.start as usize, hit.len as usize).to_ascii_lowercase(),
                needle
            );
        }
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn exactly_max_hits_is_not_marked_truncated() {
        let body: String = std::iter::repeat("needle\n").take(MAX_HITS).collect();
        let root = temp_tree("limit-exact", &[("a.txt", &body)]);
        let outcome = search_files(&Query {
            root: root.to_str().unwrap(),
            needle: "needle",
            case_sensitive: true,
        })
        .unwrap();
        assert!(!outcome.truncated, "exactly {MAX_HITS} hits should not be truncated");
        assert_eq!(outcome.files[0].hits.len(), MAX_HITS);

        let body: String = std::iter::repeat("needle\n").take(MAX_HITS + 1).collect();
        std::fs::write(root.join("b.txt"), body).unwrap();
        let outcome = search_files(&Query {
            root: root.to_str().unwrap(),
            needle: "needle",
            case_sensitive: true,
        })
        .unwrap();
        assert!(outcome.truncated, "{MAX_HITS}+1 hits must be marked truncated");
        let total: usize = outcome.files.iter().map(|file| file.hits.len()).sum();
        assert_eq!(total, MAX_HITS);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
