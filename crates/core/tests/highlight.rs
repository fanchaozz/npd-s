use npd_core::highlight;

const JSP: &str = r#"<%@ page language="java" contentType="text/html; charset=UTF-8"%>
<%
  String user = (String) request.getAttribute("user");
  boolean admin = user != null;
%>
<html><body>
<% if (admin) { %>
  <div class="row">${user.name}</div>
<% } %>
<%-- 这是 JSP 注释 --%>
</body></html>
"#;

fn capture_names(h: &highlight::Highlight) -> Vec<&str> {
    h.captures.iter().map(|s| s.as_str()).collect()
}

fn assert_in_bounds(h: &highlight::Highlight, len: usize) {
    assert_eq!(h.spans.len() % 3, 0, "spans must be triples");
    for triple in h.spans.chunks(3) {
        let (start, end) = (triple[0] as usize, triple[1] as usize);
        assert!(start < end, "empty span {triple:?}");
        assert!(end <= len, "span past end: {triple:?} > {len}");
    }
}

#[test]
fn jsp_splits_html_and_java() {
    let h = highlight::highlight("demo.jsp", JSP, None);
    assert_eq!(h.language, "jsp");
    assert!(h.skipped.is_none(), "unexpected skip: {:?}", h.skipped);
    assert!(!h.spans.is_empty());
    assert_in_bounds(&h, JSP.len());

    let names = capture_names(&h);
    assert!(names.contains(&"keyword"), "scriptlet keywords missing: {names:?}");
    assert!(names.contains(&"string"), "scriptlet strings missing: {names:?}");
    assert!(names.contains(&"tag"), "html tags missing: {names:?}");
    assert!(names.contains(&"comment"), "jsp comment missing: {names:?}");

    // The masked HTML pass and the per-scriptlet Java pass must both land on the
    // right text, even though the file starts with a Chinese comment.
    let mut keywords = Vec::new();
    for triple in h.spans.chunks(3) {
        if h.captures[triple[2] as usize] == "keyword" {
            keywords.push(slice_utf16(JSP, triple[0], triple[1]));
        }
    }
    assert!(keywords.iter().any(|k| k == "if"), "{keywords:?}");
    assert!(keywords.iter().all(|k| !k.contains('<')), "{keywords:?}");
}

#[test]
fn markdown_merges_block_and_inline() {
    let src = "# 标题\n\n含 **粗体** 与 `code`。\n\n```java\nclass A {}\n```\n";
    let h = highlight::highlight("readme.md", src, None);
    assert_eq!(h.language, "markdown");
    assert_in_bounds(&h, src.len());
    let names = capture_names(&h);
    assert!(names.contains(&"text.strong"), "{names:?}");
    assert!(names.contains(&"text.literal"), "{names:?}");
    assert!(names.contains(&"text.title"), "{names:?}");
}

#[test]
fn markdown_inline_markup_still_highlights_after_plain_text_skip() {
    let src = "[link](https://example.com) and *em* and **strong** and `code` and \\* escape\n\nplain paragraph without markup\n";
    let h = highlight::highlight("readme.md", src, None);
    let pairs = capture_snippets("readme.md", src);
    assert!(pairs.iter().any(|(cap, s)| cap == "text.uri" && s.contains("example.com")), "{pairs:?}");
    assert!(pairs.iter().any(|(cap, _)| cap == "text.emphasis"), "{pairs:?}");
    assert!(pairs.iter().any(|(cap, _)| cap == "text.strong"), "{pairs:?}");
    assert!(pairs.iter().any(|(cap, _)| cap == "text.literal"), "{pairs:?}");
    assert!(pairs.iter().any(|(cap, _)| cap == "string.escape"), "{pairs:?}");
    assert!(!h.spans.is_empty());
}

#[test]
fn every_builtin_language_produces_spans() {
    let cases = [
        ("a.json", "{\"a\": 1, \"b\": [true, null]}\n"),
        ("a.html", "<div class=\"x\"><span>hi</span></div>\n"),
        ("A.java", "class A { int f(String s) { return s.length(); } }\n"),
        ("a.xml", "<root><item id=\"1\">x</item></root>\n"),
        ("a.py", "def f(x: int) -> str:\n    return f\"{x}\"\n"),
        ("a.yaml", "a: 1\nb:\n  - x\n"),
        ("a.properties", "# c\nkey=value\n"),
        ("a.conf", "server {\n  listen 80;\n}\n"),
        ("a.ini", "[sec]\nk=v\n"),
    ];
    for (path, src) in cases {
        let h = highlight::highlight(path, src, None);
        assert_ne!(h.language, "", "{path} not detected");
        assert!(!h.spans.is_empty(), "{path} produced no spans");
        assert!(h.skipped.is_none(), "{path} skipped: {:?}", h.skipped);
        assert_in_bounds(&h, src.len());
    }
}

#[test]
fn unknown_extension_is_skipped() {
    let h = highlight::highlight("notes.txt", "hello world", None);
    assert_eq!(h.skipped.as_deref(), Some("unsupported"));
    assert!(h.spans.is_empty());
}

#[test]
fn oversized_file_is_skipped() {
    let big = "a".repeat(highlight::MAX_HIGHLIGHT_BYTES + 1);
    let h = highlight::highlight("big.json", &big, None);
    assert_eq!(h.skipped.as_deref(), Some("file_too_large"));
    assert!(h.spans.is_empty());
}

#[test]
fn repeated_calls_are_stable() {
    let first = highlight::highlight("demo.jsp", JSP, None);
    let second = highlight::highlight("demo.jsp", JSP, None);
    assert_eq!(first.spans, second.spans);
    assert_eq!(first.captures, second.captures);
}

fn slice_utf16(text: &str, start: u32, end: u32) -> String {
    let mut out = String::new();
    let mut position = 0u32;
    for ch in text.chars() {
        let width = ch.len_utf16() as u32;
        if position >= start && position + width <= end {
            out.push(ch);
        }
        position += width;
    }
    out
}

/// Offsets must be UTF-16 based: a file with Chinese text used to shift every
/// span after the first multi-byte character.
#[test]
fn spans_stay_aligned_across_multibyte_text() {
    let src = "/** 中文注解 */\npublic class Demo {\n    private String 名称 = \"值\";\n    void run() { if (名称 != null) { return; } }\n}\n";
    let h = highlight::highlight("Demo.java", src, None);

    let mut keywords = Vec::new();
    let mut comments = Vec::new();
    let mut strings = Vec::new();
    for triple in h.spans.chunks(3) {
        let capture = h.captures[triple[2] as usize].as_str();
        let text = slice_utf16(src, triple[0], triple[1]);
        match capture {
            "keyword" => keywords.push(text),
            "comment" => comments.push(text),
            "string" => strings.push(text),
            _ => {}
        }
    }

    // `void` is a built-in type in tree-sitter-java, not a keyword.
    for expected in ["public", "class", "private", "if", "return"] {
        assert!(
            keywords.iter().any(|k| k == expected),
            "missing keyword {expected}: {keywords:?}"
        );
    }
    assert!(keywords.iter().all(|k| !k.contains('\n')), "drifted keywords: {keywords:?}");
    assert_eq!(comments, vec!["/** 中文注解 */".to_string()]);
    assert!(strings.iter().any(|s| s == "\"值\""), "string spans: {strings:?}");
}

/// Two patterns can cover the same token (JSON keys are also plain strings); only
/// the more specific capture should survive.
#[test]
fn overlapping_patterns_resolve_to_one_capture() {
    let src = "{\"name\": \"value\", \"n\": 1}";
    let h = highlight::highlight("a.json", src, None);

    let mut keys = Vec::new();
    let mut strings = Vec::new();
    for triple in h.spans.chunks(3) {
        let text = slice_utf16(src, triple[0], triple[1]);
        match h.captures[triple[2] as usize].as_str() {
            "string.special.key" => keys.push(text),
            "string" => strings.push(text),
            _ => {}
        }
    }
    assert_eq!(keys, vec!["\"name\"", "\"n\""]);
    assert_eq!(strings, vec!["\"value\""]);
}

#[test]
fn language_override_wins_over_extension() {
    let src = "{\"a\": 1}";
    let forced = highlight::highlight("notes.txt", src, Some("json"));
    assert_eq!(forced.language, "json");
    assert!(!forced.spans.is_empty(), "override should highlight");

    let plain = highlight::highlight("Demo.java", "public class A {}", Some("plaintext"));
    assert_eq!(plain.language, "plaintext");
    assert!(plain.spans.is_empty());

    let unknown = highlight::highlight("Demo.java", "public class A {}", Some("brainfuck"));
    assert_eq!(unknown.language, "plaintext");
    assert!(unknown.spans.is_empty());
}

#[test]
fn language_picker_lists_specials_and_builtins() {
    let ids: Vec<String> = highlight::languages().into_iter().map(|l| l.id).collect();
    for expected in ["plaintext", "jsp", "markdown", "json", "java", "properties"] {
        assert!(ids.iter().any(|id| id == expected), "missing {expected}: {ids:?}");
    }
}

#[test]
fn sql_is_detected_by_extension_and_by_content() {
    assert_eq!(highlight::resolve_id("query.sql", None, ""), "sql");

    let sql = "SELECT u.id, u.name FROM t_user u WHERE u.age > 18 ORDER BY u.id DESC;";
    assert_eq!(highlight::resolve_id("untitled", None, sql), "sql");
    let result = highlight::highlight("untitled", sql, None);
    assert_eq!(result.language, "sql");
    assert!(!result.spans.is_empty());

    let prose = "Select the file you want from the list";
    assert_ne!(highlight::resolve_id("untitled", None, prose), "sql");
}

#[test]
fn sql_tokens_get_expected_captures() {
    let sql = "-- note\nCREATE TABLE t (\n  id bigint NOT NULL,\n  name varchar(20) DEFAULT 'x'\n);\n";
    let result = highlight::highlight("schema.sql", sql, None);
    let captures: Vec<&str> = result.captures.iter().map(String::as_str).collect();
    assert!(captures.iter().any(|c| c.starts_with("keyword")), "{captures:?}");
    assert!(captures.iter().any(|c| c.starts_with("string")), "{captures:?}");
    assert!(captures.iter().any(|c| c.starts_with("comment")), "{captures:?}");
}

#[test]
fn log_files_get_level_and_timestamp_spans() {
    let text = "2026-11-24 09:46:20.845 [info] Using Cloud Code URL\n\
                2026-11-24 09:52:38.530 [info] WARNING_NOT_A_LEVEL happened\n\
                2026-11-24 09:52:39.001 [error] Connection failed\n\
                2026-11-24 09:52:40.002 [warn] Extension host restarting\n\
                no timestamp here DEBUG trace\n";
    let h = highlight::highlight("app.log", text, None);
    assert_eq!(h.language, "log");

    let mut found: Vec<(String, String)> = Vec::new();
    for i in (0..h.spans.len()).step_by(3) {
        let name = h.captures[h.spans[i + 2] as usize].clone();
        let slice: String = text
            .chars()
            .skip(h.spans[i] as usize)
            .take((h.spans[i + 1] - h.spans[i]) as usize)
            .collect();
        found.push((name, slice));
    }

    assert!(found.iter().any(|(n, t)| n == "log.time" && t == "2026-11-24 09:46:20.845"));
    assert!(found.iter().any(|(n, t)| n == "log.error" && t == "error"));
    assert!(found.iter().any(|(n, t)| n == "log.warn" && t == "warn"));
    assert!(found.iter().any(|(n, t)| n == "log.debug" && t == "DEBUG"));
    // 整词匹配：WARNING 里不应再单独特判出 WARN
    assert!(!found.iter().any(|(_, t)| t == "WARN"));
    let _ = std::fs::metadata(".");
}

#[test]
fn yaml_placeholders_do_not_break_the_rest_of_the_file() {
    let text = "kingdon:\n  version: @project.version@\n  ports:\n    - 8080\n  enabled: true\n";
    let h = highlight::highlight("application.yml", text, None);
    assert_eq!(h.language, "yaml");
    let mut captures: Vec<&str> = Vec::new();
    for i in (0..h.spans.len()).step_by(3) {
        captures.push(h.captures[h.spans[i + 2] as usize].as_str());
    }
    // 占位符之后的数字与布尔值仍然被识别
    assert!(captures.contains(&"number"), "{captures:?}");
    assert!(captures.contains(&"boolean"), "{captures:?}");
}

fn capture_snippets(path: &str, text: &str) -> Vec<(String, String)> {
    let h = highlight::highlight(path, text, None);
    (0..h.spans.len())
        .step_by(3)
        .map(|i| {
            let slice: String = text
                .chars()
                .skip(h.spans[i] as usize)
                .take((h.spans[i + 1] - h.spans[i]) as usize)
                .collect();
            (h.captures[h.spans[i + 2] as usize].clone(), slice)
        })
        .collect()
}

#[test]
fn javascript_files_are_highlighted() {
    let text = "// 注释\nconst answer = 42;\nfunction greet(name) {\n  return `hi ${name}`;\n}\n";
    let h = highlight::highlight("app.js", text, None);
    assert_eq!(h.language, "javascript");

    let pairs = capture_snippets("app.js", text);
    assert!(pairs.iter().any(|(cap, s)| cap == "comment" && s.contains("// 注释")), "{pairs:?}");
    assert!(pairs.iter().any(|(cap, s)| cap == "keyword" && s == "const"), "{pairs:?}");
    assert!(pairs.iter().any(|(cap, s)| cap == "number" && s == "42"), "{pairs:?}");
    assert!(pairs.iter().any(|(cap, s)| cap == "function" && s == "greet"), "{pairs:?}");
}

#[test]
fn jsx_and_module_extensions_resolve_to_javascript() {
    for path in ["a.jsx", "b.mjs", "c.cjs"] {
        assert_eq!(highlight::highlight(path, "const a = 1;\n", None).language, "javascript");
    }
}

#[test]
fn script_blocks_in_html_get_javascript_highlights() {
    let text = "<div id=\"a\">x</div>\n<script type=\"text/javascript\">\nconst items = [1,2];\nitems.forEach(x => console.log(x));\n</script>\n";
    let pairs = capture_snippets("a.html", text);
    assert!(pairs.iter().any(|(cap, s)| cap == "keyword" && s == "const"), "{pairs:?}");
    assert!(pairs.iter().any(|(cap, s)| cap == "function.method" && s == "forEach"), "{pairs:?}");
    assert!(
        pairs.iter().any(|(cap, s)| cap == "variable.builtin" && s == "console"),
        "{pairs:?}"
    );
}

#[test]
fn script_blocks_in_jsp_get_javascript_highlights() {
    let text = "<%@ page %>\n<html><body>\n<% String s = \"x\"; %>\n<script>\nvar total = 1 + 2;\n</script>\n</body></html>\n";
    let pairs = capture_snippets("a.jsp", text);
    assert!(pairs.iter().any(|(cap, s)| cap == "keyword" && s == "var"), "{pairs:?}");
    assert!(pairs.iter().any(|(cap, s)| cap == "variable" && s == "total"), "{pairs:?}");
    // Java 片段仍然按 Java 解析
    assert!(pairs.iter().any(|(cap, s)| cap == "type" && s == "String"), "{pairs:?}");
}

#[test]
fn external_script_tags_are_not_parsed_as_javascript() {
    let pairs = capture_snippets("a.html", "<script src=\"app.js\"></script><p>x</p>\n");
    assert!(!pairs.iter().any(|(cap, _)| cap == "keyword"), "{pairs:?}");
}

#[test]
fn javascript_is_sniffed_from_content() {
    let text = "const cache = new Map();\nfunction load(key) {\n  return cache.get(key) ?? null;\n}\n";
    assert_eq!(highlight::highlight("untitled", text, None).language, "javascript");
    // 单行 `import os` 不该被当成 JS
    assert_ne!(highlight::highlight("untitled", "import os\nx = 1\n", None).language, "javascript");
}
