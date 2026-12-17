use std::path::Path;

use serde::Serialize;

/// 协议名：`npds://file/<path>[:<line>[:<col>]]`。
pub const SCHEME: &str = "npds";

/// 一个待打开的条目：来自命令行文件参数或 `npds://` 深链。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OpenTarget {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub col: Option<u32>,
}

/// 从命令行参数里挑出要打开的东西：普通参数按文件路径处理（必须真实存在），
/// `npds://` 开头的按深链解析（文件不存在也保留，让界面报出具体路径）。
pub fn targets_from_args<I, S>(args: I, cwd: &Path) -> Vec<OpenTarget>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .filter_map(|arg| parse_target(arg.as_ref(), cwd))
        .collect()
}

pub fn parse_target(arg: &str, cwd: &Path) -> Option<OpenTarget> {
    let raw = arg.trim().trim_matches('"');
    if raw.is_empty() || raw.starts_with('-') {
        return None;
    }
    if is_deep_link(raw) {
        return parse_deep_link(raw, cwd);
    }
    let path = resolve_path(raw, cwd);
    if Path::new(&path).is_file() {
        Some(OpenTarget { path, line: None, col: None })
    } else {
        None
    }
}

pub fn is_deep_link(raw: &str) -> bool {
    let trimmed = raw.trim().trim_matches('"');
    let prefix = format!("{}:", SCHEME);
    trimmed.len() > prefix.len()
        && trimmed.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}

/// 解析 `npds://file/<path>[:<line>[:<col>]]`。也接受省略 host 的 `npds:///<path>`、
/// `npds://<drive>:/...`，以及 URL 里的 `%XX` 转义、`/` 与 `\` 混写。
pub fn parse_deep_link(raw: &str, cwd: &Path) -> Option<OpenTarget> {
    if !is_deep_link(raw) {
        return None;
    }
    let trimmed = raw.trim().trim_matches('"');
    let mut rest = &trimmed[SCHEME.len() + 1..];
    if let Some(stripped) = rest.strip_prefix("//") {
        rest = stripped;
    }

    let host_end = rest.find(['/', '\\']).unwrap_or(rest.len());
    let host = &rest[..host_end];
    let body = if host.is_empty() || host.eq_ignore_ascii_case("file") {
        &rest[host_end..]
    } else if is_drive(host) {
        rest
    } else {
        return None;
    };

    let decoded = percent_decode(body);
    let mut path_part = decoded.as_str();
    // `npds://file/` 后面那个紧跟的分隔符属于 URL 结构，不是路径的一部分
    if let Some(stripped) = path_part.strip_prefix(['/', '\\']) {
        path_part = stripped;
    }
    while let Some(stripped) = path_part.strip_prefix('/') {
        if is_drive_prefix(stripped) {
            path_part = stripped;
        } else {
            break;
        }
    }
    if path_part.trim_matches(['/', '\\']).is_empty() {
        return None;
    }

    let (path_raw, line, col) = split_line_col(path_part);
    if path_raw.is_empty() || (!is_drive_prefix(path_raw) && path_raw.starts_with(':')) {
        return None;
    }
    Some(OpenTarget { path: resolve_path(path_raw, cwd), line, col })
}

fn resolve_path(raw: &str, cwd: &Path) -> String {
    #[cfg(windows)]
    let cleaned = raw.replace('/', "\\");
    #[cfg(not(windows))]
    let cleaned = raw.to_string();
    let candidate = Path::new(&cleaned);
    if candidate.is_absolute() {
        cleaned
    } else {
        cwd.join(candidate).to_string_lossy().to_string()
    }
}

fn is_drive(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

fn is_drive_prefix(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

/// 从右侧拆出 `:line`（再往前一层是 `:col`）；盘符 `C:` 后面没有数字，不受影响。
fn split_line_col(path: &str) -> (&str, Option<u32>, Option<u32>) {
    let Some((head, first)) = split_trailing_number(path) else {
        return (path, None, None);
    };
    if let Some((head2, second)) = split_trailing_number(head) {
        (head2, Some(second), Some(first))
    } else {
        (head, Some(first), None)
    }
}

fn split_trailing_number(text: &str) -> Option<(&str, u32)> {
    let bytes = text.as_bytes();
    let mut start = bytes.len();
    while start > 0 && bytes[start - 1].is_ascii_digit() {
        start -= 1;
    }
    if start == bytes.len() || start == 0 || bytes[start - 1] != b':' {
        return None;
    }
    let digits = &text[start..];
    let value = digits.parse::<u32>().ok()?;
    let head = &text[..start - 1];
    if head.is_empty() || is_drive(head) {
        return None;
    }
    Some((head, value))
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_value(bytes[index + 1]), hex_value(bytes[index + 2])) {
                out.push(hi * 16 + lo);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cwd() -> &'static Path {
        Path::new(r"D:\work\repo")
    }

    #[test]
    fn parses_file_link_with_line() {
        let target = parse_deep_link("npds://file/D:/work/repo/src/main.rs:42", cwd()).unwrap();
        #[cfg(windows)]
        assert_eq!(target.path, r"D:\work\repo\src\main.rs");
        #[cfg(not(windows))]
        assert_eq!(target.path, "D:/work/repo/src/main.rs");
        assert_eq!(target.line, Some(42));
        assert_eq!(target.col, None);
    }

    #[test]
    fn parses_backslashes_and_col() {
        let target = parse_deep_link(r"npds://file/D:\work\repo\a.go:7:3", cwd()).unwrap();
        #[cfg(windows)]
        assert_eq!(target.path, r"D:\work\repo\a.go");
        assert_eq!(target.line, Some(7));
        assert_eq!(target.col, Some(3));
    }

    #[test]
    fn parses_percent_encoded_path() {
        let target = parse_deep_link("npds://file/D:/my%20docs/%E6%96%87%E6%A1%A3.md:12", cwd()).unwrap();
        #[cfg(windows)]
        assert_eq!(target.path, r"D:\my docs\文档.md");
        assert_eq!(target.line, Some(12));
    }

    #[test]
    fn relative_path_joins_cwd() {
        let target = parse_deep_link("npds://file/src/lib.rs:9", cwd()).unwrap();
        assert_eq!(Path::new(&target.path), cwd().join("src").join("lib.rs"));
        assert_eq!(target.line, Some(9));
    }

    #[test]
    fn drive_colon_is_not_a_line_number() {
        let target = parse_deep_link("npds://file/D:/a/b.txt", cwd()).unwrap();
        assert_eq!(target.line, None);
        assert_eq!(target.col, None);
        assert!(target.path.ends_with("b.txt"));
    }

    #[test]
    fn accepts_missing_host_and_scheme_case() {
        let a = parse_deep_link("NPDS://file/D:/x.md:3", cwd()).unwrap();
        let b = parse_deep_link("npds:///D:/x.md:3", cwd()).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.line, Some(3));
    }

    #[test]
    fn rejects_unknown_host() {
        assert!(parse_deep_link("npds://search/foo:1", cwd()).is_none());
        assert!(parse_deep_link("npds://file/", cwd()).is_none());
        assert!(parse_deep_link("npds://file/:12", cwd()).is_none());
    }

    #[test]
    fn line_zero_and_negative_digits() {
        let target = parse_deep_link("npds://file/D:/x.md:0", cwd()).unwrap();
        assert_eq!(target.line, Some(0));
        // 负数不是行号，往后留给文件名
        let raw = parse_deep_link("npds://file/D:/x.md:-1", cwd()).unwrap();
        assert_eq!(raw.line, None);
    }

    #[test]
    fn args_mix_files_and_links() {
        let dir = std::env::temp_dir().join("npds-deeplink-test");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("real.txt");
        std::fs::write(&file, b"x").unwrap();
        let arg = format!("npds://file/{}:5", file.to_string_lossy().replace('\\', "/"));
        let targets = targets_from_args(
            vec![
                "--flag".to_string(),
                "missing.txt".to_string(),
                file.to_string_lossy().to_string(),
                arg,
                "npds://file/not-there.txt:1".to_string(),
            ],
            Path::new(&dir),
        );
        std::fs::remove_file(&file).ok();

        assert_eq!(targets.len(), 3, "{targets:?}");
        assert_eq!(targets[0].path, file.to_string_lossy());
        assert_eq!(targets[0].line, None);
        assert_eq!(targets[1].line, Some(5));
        assert!(targets[1].path.ends_with("real.txt"));
        assert_eq!(targets[2].line, Some(1));
        assert!(targets[2].path.ends_with("not-there.txt"));
    }
}
