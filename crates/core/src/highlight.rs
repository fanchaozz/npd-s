use std::path::Path;
use std::sync::OnceLock;

use serde::Serialize;
use tree_sitter::{Language, Node, Parser, Query, QueryCursor, StreamingIterator};

/// Files above this size are opened without syntax highlighting.
pub const MAX_HIGHLIGHT_BYTES: usize = 256 * 1024;
/// Hard cap on emitted spans, applied after merging.
pub const MAX_SPANS: usize = 150_000;

pub struct LangSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub extensions: &'static [&'static str],
    language: Language,
    query: Query,
}

#[derive(Serialize)]
pub struct LanguageInfo {
    pub id: String,
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Serialize)]
pub struct Highlight {
    /// Flat triples: start, end, capture id. Offsets count UTF-16 code units so
    /// they can be used directly as editor text positions.
    pub spans: Vec<u32>,
    pub captures: Vec<String>,
    pub language: String,
    pub skipped: Option<String>,
}

fn builtin() -> Vec<LangSpec> {
    fn spec(
        id: &'static str,
        name: &'static str,
        extensions: &'static [&'static str],
        language: Language,
        query: &str,
    ) -> LangSpec {
        let compiled = Query::new(&language, query)
            .unwrap_or_else(|e| panic!("builtin query for {id} failed to compile: {e}"));
        LangSpec {
            id,
            name,
            extensions,
            language,
            query: compiled,
        }
    }

    let xml: Language = tree_sitter_xml::LANGUAGE_XML.into();
    vec![
        spec("json", "JSON", &["json"], tree_sitter_json::LANGUAGE.into(), tree_sitter_json::HIGHLIGHTS_QUERY),
        spec("html", "HTML", &["html", "htm"], tree_sitter_html::LANGUAGE.into(), tree_sitter_html::HIGHLIGHTS_QUERY),
        spec("java", "Java", &["java"], tree_sitter_java::LANGUAGE.into(), tree_sitter_java::HIGHLIGHTS_QUERY),
        spec(
            "javascript",
            "JavaScript",
            &["js", "mjs", "cjs", "jsx"],
            tree_sitter_javascript::LANGUAGE.into(),
            tree_sitter_javascript::HIGHLIGHT_QUERY,
        ),
        spec("xml", "XML", &["xml", "xsl", "xslt", "pom"], xml, tree_sitter_xml::XML_HIGHLIGHT_QUERY),
        spec("python", "Python", &["py", "pyw"], tree_sitter_python::LANGUAGE.into(), tree_sitter_python::HIGHLIGHTS_QUERY),
        spec("yaml", "YAML", &["yaml", "yml"], tree_sitter_yaml::LANGUAGE.into(), tree_sitter_yaml::HIGHLIGHTS_QUERY),
        spec(
            "sql",
            "SQL",
            &["sql", "ddl", "dml"],
            tree_sitter_sequel::LANGUAGE.into(),
            tree_sitter_sequel::HIGHLIGHTS_QUERY,
        ),
        spec(
            "properties",
            "Properties",
            &["properties", "conf", "cfg", "ini", "env"],
            tree_sitter_properties::LANGUAGE.into(),
            tree_sitter_properties::HIGHLIGHTS_QUERY,
        ),
    ]
}

fn registry() -> &'static Vec<LangSpec> {
    static REGISTRY: OnceLock<Vec<LangSpec>> = OnceLock::new();
    REGISTRY.get_or_init(builtin)
}

/// Guesses a language from the text itself, used when the path gives no hint.
fn sniff(text: &str) -> Option<&'static str> {
    let trimmed = text.trim_start_matches('\u{feff}').trim_start();
    if trimmed.is_empty() {
        return None;
    }
    let head: String = trimmed.chars().take(400).collect();
    let lower = head.to_ascii_lowercase();

    if (lower.starts_with('{') || lower.starts_with('['))
        && serde_json::from_str::<serde_json::Value>(trimmed).is_ok()
    {
        return Some("json");
    }
    if lower.starts_with("<%") {
        return Some("jsp");
    }
    if lower.starts_with("<!doctype html") || lower.starts_with("<html") {
        return Some("html");
    }
    // Any other markup document: accept it as XML when the grammar parses it
    // without errors, which covers fragments like `<ttroot>...</ttroot>`.
    if lower.starts_with('<') && trimmed.len() <= 128 * 1024 && parses_as_xml(trimmed) {
        return Some("xml");
    }
    if lower.starts_with("package ") || lower.contains("public class ") || lower.starts_with("import java") {
        return Some("java");
    }
    if lower.starts_with("def ") || lower.starts_with("async def ") || lower.starts_with("from ") {
        return Some("python");
    }
    if looks_like_sql(&lower) {
        return Some("sql");
    }
    if lower.starts_with("# ") || lower.starts_with("## ") {
        return Some("markdown");
    }

    // JavaScript 没有独占的起始关键字，靠多个特征叠加判断，单个 `import ` 之类容易误伤
    let js_signals = [
        "const ", "let ", "var ", "=>", "function ", "console.", "===", "document.",
        "window.", "require(", "module.exports", "export ",
    ];
    if js_signals.iter().filter(|signal| lower.contains(**signal)).count() >= 2 {
        return Some("javascript");
    }

    let first_line = trimmed.lines().next().unwrap_or("").trim();
    let plain_line = !first_line.contains(['{', '}', '<', '>']);
    if plain_line && first_line.contains('=') {
        return Some("properties");
    }
    None
}

const SQL_STARTERS: [&str; 14] = [
    "select ", "select
", "insert into ", "update ", "delete from ", "create table ",
    "create or replace ", "create view ", "create index ", "alter table ", "drop table ",
    "with ", "begin
", "set nocount ",
];

/// Punctuation that prose practically never contains, so an English sentence
/// opening with "Select ..." is not mistaken for a query.
const SQL_SIGNALS: [&str; 12] = [
    ";", "(", ")", "=", ">", "<", "*", "`", " where ", " order by ", " group by ", " values ",
];

fn looks_like_sql(lower: &str) -> bool {
    let first = lower
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("--") && !line.starts_with('#'));

    let Some(line) = first else {
        return false;
    };
    SQL_STARTERS.iter().any(|starter| line.starts_with(starter))
        && SQL_SIGNALS.iter().any(|signal| lower.contains(signal))
}

/// True when the XML grammar parses the text without error or missing nodes.
fn parses_as_xml(text: &str) -> bool {
    let language: Language = tree_sitter_xml::LANGUAGE_XML.into();
    let mut parser = Parser::new();
    if parser.set_language(&language).is_err() {
        return false;
    }
    let Some(tree) = parser.parse(text, None) else {
        return false;
    };

    let mut stack = vec![tree.root_node()];
    while let Some(node) = stack.pop() {
        if node.is_error() || node.is_missing() {
            return false;
        }
        let mut cursor = node.walk();
        for child in node.children(&mut cursor) {
            stack.push(child);
        }
    }
    true
}

enum Resolved {
    Plain,
    Special(&'static str),
    Spec(&'static LangSpec),
    Unsupported,
}

fn resolve(path: &str, language: Option<&str>, text: &str) -> Resolved {
    let by_id = |id: &str| match id {
        "plaintext" => Resolved::Plain,
        "jsp" => Resolved::Special("jsp"),
        "markdown" => Resolved::Special("markdown"),
        "log" => Resolved::Special("log"),
        other => registry()
            .iter()
            .find(|s| s.id == other)
            .map(Resolved::Spec)
            .unwrap_or(Resolved::Plain),
    };

    if let Some(forced) = language.filter(|l| !l.is_empty() && *l != "auto") {
        return by_id(forced);
    }

    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "jsp" => Resolved::Special("jsp"),
        "md" | "markdown" => Resolved::Special("markdown"),
        "log" => Resolved::Special("log"),
        _ => match detect(path) {
            Some(spec) => Resolved::Spec(spec),
            None => match sniff(text) {
                Some(id) => by_id(id),
                None => Resolved::Unsupported,
            },
        },
    }
}

fn detect(path: &str) -> Option<&'static LangSpec> {    let base = Path::new(path).file_name()?.to_str()?.to_ascii_lowercase();
    if base == "dockerfile" || base == "makefile" {
        return None;
    }
    let ext = base.rsplit_once('.').map(|(_, e)| e)?;
    registry()
        .iter()
        .find(|s| s.extensions.iter().any(|e| e.eq_ignore_ascii_case(ext)))
}

struct Names(Vec<String>);

impl Names {
    fn id(&mut self, name: &str) -> u32 {
        if let Some(i) = self.0.iter().position(|n| n == name) {
            return i as u32;
        }
        self.0.push(name.to_string());
        (self.0.len() - 1) as u32
    }
}

/// start, end, capture id, priority. Priority decides which capture wins when two
/// patterns cover the exact same range: more specific captures first, then the
/// pattern declared later in the query, matching common editor behaviour.
type RawSpan = (u32, u32, u32, u64);

fn collect(query: &Query, root: Node, src: &[u8], base: usize, names: &mut Names, out: &mut Vec<RawSpan>) {
    let capture_names = query.capture_names();
    let mut cursor = QueryCursor::new();
    let mut it = cursor.matches(query, root, src);
    while let Some(m) = it.next() {
        for c in m.captures {
            let name = capture_names[c.index as usize];
            let id = names.id(name);
            let depth = name.matches('.').count() as u64;
            out.push((
                (base + c.node.start_byte()) as u32,
                (base + c.node.end_byte()) as u32,
                id,
                (depth << 32) | m.pattern_index as u64,
            ));
        }
    }
}

/// Returns the regions of a JSP file that contain Java, as (start, end, kind).
/// `kind`: 0 = html, 1 = java block, 2 = JSP comment.
fn jsp_segments(src: &[u8]) -> Vec<(usize, usize, u8)> {
    let mut segments = Vec::new();
    let mut i = 0;
    let mut html_start = 0;
    while i + 1 < src.len() {
        if src[i] == b'<' && src[i + 1] == b'%' {
            if html_start < i {
                segments.push((html_start, i, 0));
            }
            let is_comment = src[i..].starts_with(b"<%--");
            let mut j = i + 2;
            let mut end = src.len();
            while j + 1 < src.len() {
                if is_comment {
                    if src[j..].starts_with(b"--%>") {
                        end = j + 4;
                        break;
                    }
                } else if src[j] == b'%' && src[j + 1] == b'>' {
                    end = j + 2;
                    break;
                }
                j += 1;
            }
            segments.push((i, end, if is_comment { 2 } else { 1 }));
            i = end;
            html_start = end;
        } else {
            i += 1;
        }
    }
    if html_start < src.len() {
        segments.push((html_start, src.len(), 0));
    }
    segments
}

static JS_QUERY: OnceLock<Option<Query>> = OnceLock::new();
static HTML_QUERY: OnceLock<Option<Query>> = OnceLock::new();
static JAVA_QUERY: OnceLock<Option<Query>> = OnceLock::new();
struct MarkdownQueries {
    block: Option<Query>,
    inline: Option<Query>,
    injection: Option<Query>,
}
static MARKDOWN_QUERIES: OnceLock<MarkdownQueries> = OnceLock::new();

fn js_query() -> Option<&'static Query> {
    JS_QUERY
        .get_or_init(|| {
            let language: Language = tree_sitter_javascript::LANGUAGE.into();
            Query::new(&language, tree_sitter_javascript::HIGHLIGHT_QUERY).ok()
        })
        .as_ref()
}

fn html_query() -> Option<&'static Query> {
    HTML_QUERY
        .get_or_init(|| {
            let language: Language = tree_sitter_html::LANGUAGE.into();
            Query::new(&language, tree_sitter_html::HIGHLIGHTS_QUERY).ok()
        })
        .as_ref()
}

fn java_query() -> Option<&'static Query> {
    JAVA_QUERY
        .get_or_init(|| {
            let language: Language = tree_sitter_java::LANGUAGE.into();
            Query::new(&language, tree_sitter_java::HIGHLIGHTS_QUERY).ok()
        })
        .as_ref()
}

fn markdown_queries() -> &'static MarkdownQueries {
    MARKDOWN_QUERIES.get_or_init(|| {
        let block: Language = tree_sitter_md::LANGUAGE.into();
        let inline: Language = tree_sitter_md::INLINE_LANGUAGE.into();
        MarkdownQueries {
            block: Query::new(&block, tree_sitter_md::HIGHLIGHT_QUERY_BLOCK).ok(),
            inline: Query::new(&inline, tree_sitter_md::HIGHLIGHT_QUERY_INLINE).ok(),
            injection: Query::new(&block, tree_sitter_md::INJECTION_QUERY_BLOCK).ok(),
        }
    })
}

fn find_ci(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    let first = needle[0].to_ascii_lowercase();
    let mut i = from;
    while i + needle.len() <= haystack.len() {
        if haystack[i].to_ascii_lowercase() == first
            && haystack[i..i + needle.len()].eq_ignore_ascii_case(needle)
        {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// HTML / JSP 里的 `<script>` 正文用 JS 语法二次解析：HTML grammar 把它当纯文本，
/// 不额外处理的话整段脚本没有任何着色。
fn highlight_script_blocks(src: &str, names: &mut Names, out: &mut Vec<RawSpan>) {
    let Some(query) = js_query() else {
        return;
    };
    let language: Language = tree_sitter_javascript::LANGUAGE.into();
    let mut parser = Parser::new();
    if parser.set_language(&language).is_err() {
        return;
    }

    let bytes = src.as_bytes();
    let mut from = 0usize;
    while let Some(open) = find_ci(bytes, b"<script", from) {
        let Some(tag_end_rel) = src[open..].find('>') else {
            break;
        };
        let tag_end = open + tag_end_rel;
        let head = &src[open..tag_end].to_ascii_lowercase();
        // 外链脚本没有正文可解析
        let has_src = head.contains("src=");
        let content_start = tag_end + 1;
        let Some(close_rel) = find_ci(bytes, b"</script", content_start) else {
            break;
        };

        if !has_src && close_rel > content_start {
            let code = &bytes[content_start..close_rel];
            if !code.iter().all(|b| b.is_ascii_whitespace()) {
                if let Some(tree) = parser.parse(code, None) {
                    collect(query, tree.root_node(), code, content_start, names, out);
                }
            }
        }
        from = close_rel + 1;
    }
}

fn highlight_jsp(src: &str, names: &mut Names, out: &mut Vec<RawSpan>) {
    let bytes = src.as_bytes();
    let segments = jsp_segments(bytes);

    // Blank out Java blocks so the HTML parser sees well-formed markup while
    // byte offsets still line up with the original text.
    let mut masked = bytes.to_vec();
    for &(start, end, kind) in &segments {
        if kind != 0 {
            for b in &mut masked[start..end] {
                if *b != b'\n' {
                    *b = b' ';
                }
            }
        }
    }
    let masked = String::from_utf8(masked).expect("masked source stays valid utf-8");

    let html: Language = tree_sitter_html::LANGUAGE.into();
    let mut parser = Parser::new();
    if parser.set_language(&html).is_ok() {
        if let Some(tree) = parser.parse(&masked, None) {
            if let Some(query) = html_query() {
                collect(query, tree.root_node(), masked.as_bytes(), 0, names, out);
            }
        }
    }

    highlight_script_blocks(&masked, names, out);

    let java: Language = tree_sitter_java::LANGUAGE.into();
    let Some(java_query) = java_query() else {
        return;
    };
    let mut java_parser = Parser::new();
    if java_parser.set_language(&java).is_err() {
        return;
    }
    for &(start, end, kind) in &segments {
        match kind {
            2 => {
                let comment = names.id("comment");
                out.push((start as u32, end as u32, comment, 0));
            }
            1 => {
                let open = 2;
                let close = if bytes[start..].starts_with(b"<%--") { 4 } else { 2 };
                let inner_start = start + open;
                let inner_end = end.saturating_sub(close);
                if inner_end <= inner_start {
                    continue;
                }
                let Some(code) = src.get(inner_start..inner_end) else {
                    continue;
                };
                if let Some(tree) = java_parser.parse(code, None) {
                    collect(java_query, tree.root_node(), code.as_bytes(), inner_start, names, out);
                }
            }
            _ => {}
        }
    }
}

/// 日志级别关键字。按“整词”匹配，避免把 `INFORMATION` 当成 INFO。
const LOG_LEVELS: [(&str, &str); 6] = [
    ("ERROR", "log.error"),
    ("FATAL", "log.error"),
    ("WARN", "log.warn"),
    ("INFO", "log.info"),
    ("DEBUG", "log.debug"),
    ("TRACE", "log.trace"),
];

fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// 日志文件不走语法解析：逐行找级别关键字与行首时间戳，给出可着色的 span。
fn highlight_log(src: &str, names: &mut Names, out: &mut Vec<RawSpan>) {
    let mut offset = 0usize;
    for line in src.split_inclusive('\n') {
        let bytes = line.as_bytes();

        // 行首时间戳：`2026-11-24 09:46:20.845`
        let stamp_len = timestamp_len(bytes);
        if stamp_len > 0 {
            let id = names.id("log.time");
            out.push((offset as u32, (offset + stamp_len) as u32, id, 1 << 32));
        }

        // 级别大小写混用（`[INFO]` / `[info]`），统一转大写后按同字节偏移匹配。
        let upper = line.to_ascii_uppercase();
        for (word, capture) in LOG_LEVELS {
            let mut from = 0usize;
            while let Some(found) = upper[from..].find(word) {
                let start = from + found;
                let end = start + word.len();
                let before_ok = start == 0 || !is_word_byte(bytes[start - 1]);
                let after_ok = end >= bytes.len() || !is_word_byte(bytes[end]);
                if before_ok && after_ok {
                    let id = names.id(capture);
                    out.push(((offset + start) as u32, (offset + end) as u32, id, 2 << 32));
                }
                if end >= upper.len() {
                    break;
                }
                from = end;
            }
        }

        offset += line.len();
    }
}

/// 行首形如 `YYYY-MM-DD HH:MM:SS` 时返回时间戳字节长度（含可选的 `.毫秒`）。
fn timestamp_len(bytes: &[u8]) -> usize {
    let digit = |i: usize| bytes.get(i).is_some_and(u8::is_ascii_digit);
    let sep = |i: usize, c: u8| bytes.get(i) == Some(&c);
    let shaped = (0..4).all(digit)
        && sep(4, b'-')
        && digit(5)
        && digit(6)
        && sep(7, b'-')
        && digit(8)
        && digit(9)
        && (sep(10, b' ') || sep(10, b'T'))
        && digit(11)
        && digit(12)
        && sep(13, b':')
        && digit(14)
        && digit(15)
        && sep(16, b':')
        && digit(17)
        && digit(18);
    if !shaped {
        return 0;
    }
    let mut len = 19;
    if sep(19, b'.') || sep(19, b',') {
        len = 20;
        while digit(len) {
            len += 1;
        }
    }
    len
}

fn highlight_markdown(src: &str, names: &mut Names, out: &mut Vec<RawSpan>) {
    let block: Language = tree_sitter_md::LANGUAGE.into();
    let inline: Language = tree_sitter_md::INLINE_LANGUAGE.into();
    let queries = markdown_queries();

    let mut parser = Parser::new();
    if parser.set_language(&block).is_err() {
        return;
    }
    let Some(tree) = parser.parse(src, None) else {
        return;
    };
    if let Some(query) = queries.block.as_ref() {
        collect(query, tree.root_node(), src.as_bytes(), 0, names, out);
    }

    let (Some(injection), Some(inline_query)) = (queries.injection.as_ref(), queries.inline.as_ref()) else {
        return;
    };
    let mut inline_parser = Parser::new();
    if inline_parser.set_language(&inline).is_err() {
        return;
    }

    let capture_names = injection.capture_names();
    let mut cursor = QueryCursor::new();
    let mut it = cursor.matches(injection, tree.root_node(), src.as_bytes());
    while let Some(m) = it.next() {
        for c in m.captures {
            if !capture_names[c.index as usize].starts_with("injection.content") {
                continue;
            }
            let node = c.node;
            let Some(text) = src.get(node.start_byte()..node.end_byte()) else {
                continue;
            };
            // Plain inline content cannot produce any capture from the inline
            // query; skipping it avoids one tree-sitter parse per paragraph/list item.
            if !needs_inline_parse(text) {
                continue;
            }
            if let Some(tree) = inline_parser.parse(text, None) {
                collect(
                    inline_query,
                    tree.root_node(),
                    text.as_bytes(),
                    node.start_byte(),
                    names,
                    out,
                );
            }
        }
    }
}

/// Inline grammar highlights only markup constructs (emphasis, code spans,
/// links, escapes, hard breaks); those need one of these characters or a newline.
fn needs_inline_parse(text: &str) -> bool {
    text.chars().any(|ch| {
        matches!(
            ch,
            '*' | '_' | '`' | '[' | ']' | '(' | ')' | '!' | '<' | '>' | '\\' | '~' | '\n'
        )
    })
}

/// Sorts spans, drops exact duplicates, merges adjacent same-capture runs and
/// clamps the result to `MAX_SPANS`.
fn normalize(mut spans: Vec<RawSpan>) -> (Vec<RawSpan>, Option<String>) {
    spans.retain(|(start, end, _, _)| start < end);
    spans.sort_unstable_by(|a, b| (a.0, a.1).cmp(&(b.0, b.1)).then(b.3.cmp(&a.3)));

    // One style per range: the highest-priority capture wins.
    let mut deduped: Vec<RawSpan> = Vec::with_capacity(spans.len());
    for span in spans {
        match deduped.last() {
            Some(last) if last.0 == span.0 && last.1 == span.1 => {}
            _ => deduped.push(span),
        }
    }

    let mut merged: Vec<RawSpan> = Vec::with_capacity(deduped.len());
    for (start, end, capture, priority) in deduped {
        match merged.last_mut() {
            Some(last) if last.2 == capture && start <= last.1 => {
                last.1 = last.1.max(end);
            }
            _ => merged.push((start, end, capture, priority)),
        }
    }

    let truncated = merged.len() > MAX_SPANS;
    if truncated {
        merged.truncate(MAX_SPANS);
    }
    (merged, truncated.then(|| "too_many_spans".to_string()))
}

/// Tree-sitter reports byte offsets, while editor text positions count UTF-16 code
/// units. Without this mapping any file containing non-ASCII text highlights the
/// wrong tokens after the first multi-byte character.
fn to_utf16_offsets(spans: Vec<RawSpan>, text: &str) -> Vec<RawSpan> {
    if text.is_ascii() {
        return spans;
    }
    let max_end = spans.iter().map(|span| span.1 as usize).max().unwrap_or(0);
    let bytes = max_end.min(text.len());
    let mut map = vec![0u32; bytes + 1];
    let mut utf16 = 0u32;
    for (index, ch) in text.char_indices() {
        if index >= bytes {
            break;
        }
        let width = ch.len_utf8();
        let until = (index + width).min(bytes + 1);
        for slot in &mut map[index..until] {
            *slot = utf16;
        }
        utf16 += ch.len_utf16() as u32;
    }
    map[bytes] = utf16;

    spans
        .into_iter()
        .map(|(start, end, capture, priority)| {
            let from = map[start as usize];
            let to = map[end as usize];
            (from, to, capture, priority)
        })
        .collect()
}

fn flatten(spans: Vec<RawSpan>) -> Vec<u32> {
    let mut flat = Vec::with_capacity(spans.len() * 3);
    for (start, end, capture, _) in spans {
        flat.extend_from_slice(&[start, end, capture]);
    }
    flat
}

fn run_spec(spec: &LangSpec, text: &str, names: &mut Names, spans: &mut Vec<RawSpan>) {
    let mut parser = Parser::new();
    if parser.set_language(&spec.language).is_ok() {
        if let Some(tree) = parser.parse(text, None) {
            collect(&spec.query, tree.root_node(), text.as_bytes(), 0, names, spans);
        }
    }
}

fn empty(language: &str, skipped: Option<&str>) -> Highlight {
    Highlight {
        spans: Vec::new(),
        captures: Vec::new(),
        language: language.to_string(),
        skipped: skipped.map(|s| s.to_string()),
    }
}

/// Languages offered by the editor's language picker, in display order.
pub fn languages() -> Vec<LanguageInfo> {
    let mut list = vec![
        LanguageInfo {
            id: "plaintext".to_string(),
            name: "纯文本".to_string(),
            extensions: Vec::new(),
        },
        LanguageInfo {
            id: "jsp".to_string(),
            name: "JSP".to_string(),
            extensions: vec!["jsp".to_string()],
        },
        LanguageInfo {
            id: "markdown".to_string(),
            name: "Markdown".to_string(),
            extensions: vec!["md".to_string(), "markdown".to_string()],
        },
        LanguageInfo {
            id: "log".to_string(),
            name: "日志".to_string(),
            extensions: vec!["log".to_string()],
        },
    ];
    list.extend(registry().iter().map(|spec| LanguageInfo {
        id: spec.id.to_string(),
        name: spec.name.to_string(),
        extensions: spec.extensions.iter().map(|e| e.to_string()).collect(),
    }));
    list
}

/// `language` overrides extension detection when it names a known language.
pub fn highlight(path: &str, text: &str, language: Option<&str>) -> Highlight {
    if text.len() > MAX_HIGHLIGHT_BYTES {
        return empty("", Some("file_too_large"));
    }

    let mut names = Names(Vec::new());
    let mut spans: Vec<RawSpan> = Vec::new();

    let id = match resolve(path, language, text) {
        Resolved::Plain => return empty("plaintext", None),
        Resolved::Unsupported => return empty("", Some("unsupported")),
        Resolved::Special("jsp") => {
            highlight_jsp(text, &mut names, &mut spans);
            "jsp"
        }
        Resolved::Special("markdown") => {
            highlight_markdown(text, &mut names, &mut spans);
            "markdown"
        }
        Resolved::Special("log") => {
            highlight_log(text, &mut names, &mut spans);
            "log"
        }
        Resolved::Special(_) => return empty("plaintext", None),
        Resolved::Spec(spec) => {
            // Maven/Spring 的 `@project.version@` 在 YAML 里是非法 token（`@` 是保留字符），
            // 一个占位符就会让整段解析失败、后续行全部失去高亮。按等长空格屏蔽后再解析，
            // 字节偏移不变，着色仍落在原文上。
            if spec.id == "yaml" && text.contains('@') {
                let masked = text.replace('@', " ");
                run_spec(spec, &masked, &mut names, &mut spans);
            } else {
                run_spec(spec, text, &mut names, &mut spans);
            }
            if spec.id == "html" && find_ci(text.as_bytes(), b"<script", 0).is_some() {
                highlight_script_blocks(text, &mut names, &mut spans);
            }
            spec.id
        }
    };

    let (spans, truncated) = normalize(spans);
    if names.0.is_empty() && spans.is_empty() {
        return Highlight {
            spans: Vec::new(),
            captures: Vec::new(),
            language: id.to_string(),
            skipped: Some("no_spans".to_string()),
        };
    }

    Highlight {
        spans: flatten(to_utf16_offsets(spans, text)),
        captures: names.0,
        language: id.to_string(),
        skipped: truncated,
    }
}

/// Resolved tree-sitter language for a path/language pair, if one applies.
pub fn language_for(path: &str, language: Option<&str>, text: &str) -> Option<(Language, &'static str)> {
    match resolve(path, language, text) {
        Resolved::Spec(spec) => Some((spec.language.clone(), spec.id)),
        _ => None,
    }
}

/// Language id that auto detection settles on, for display purposes.
pub fn resolve_id(path: &str, language: Option<&str>, text: &str) -> &'static str {
    match resolve(path, language, text) {
        Resolved::Plain => "plaintext",
        Resolved::Special(id) => id,
        Resolved::Spec(spec) => spec.id,
        Resolved::Unsupported => "",
    }
}
