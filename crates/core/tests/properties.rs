//! Deterministic randomized properties for the core invariants.
//! No external fuzzing dependency: the generators use a fixed-seed xorshift RNG,
//! so any counterexample is reproducible.

use std::path::Path;

use npd_core::{deeplink, files, format, highlight, Store};
use serde_json::{Map, Number, Value};

struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Rng(seed | 1)
    }

    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn below(&mut self, upper: usize) -> usize {
        (self.next() % upper as u64) as usize
    }

    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }
}

const POOL: &[char] = &[
    'a', 'Z', '0', '9', ' ', '\t', '\n', '\r', '"', '\\', '\'', '<', '>', '&', '{', '}', '[', ']',
    '(', ')', ',', ':', ';', '=', '/', '*', '-', '#', '!', '.', '中', '文', '测', '试', 'é', 'ß',
    '😀', '𝄞', '\u{200b}',
];

fn random_text(rng: &mut Rng, max_len: usize) -> String {
    let len = rng.below(max_len + 1);
    (0..len).map(|_| POOL[rng.below(POOL.len())]).collect()
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

// ---------------------------------------------------------------- JSON

fn gen_json(rng: &mut Rng, depth: usize) -> Value {
    let kind = if depth == 0 { rng.below(4) } else { rng.below(6) };
    match kind {
        0 => Value::Null,
        1 => Value::Bool(rng.below(2) == 0),
        2 => {
            if rng.below(2) == 0 {
                Value::Number(Number::from(rng.next() as i64 % 1_000_000 - 500_000))
            } else {
                Value::Number(Number::from_f64((rng.next() % 10000) as f64 / 100.0).unwrap())
            }
        }
        3 => Value::String(random_text(rng, 8)),
        4 => Value::Array((0..rng.below(4)).map(|_| gen_json(rng, depth - 1)).collect()),
        _ => {
            let mut map = Map::new();
            for _ in 0..rng.below(4) {
                map.insert(random_text(rng, 5), gen_json(rng, depth - 1));
            }
            Value::Object(map)
        }
    }
}

/// Inserts random whitespace between JSON tokens (structural characters) outside strings.
fn sprinkle_json_ws(rng: &mut Rng, json: &str) -> String {
    let mut out = String::new();
    let mut in_string = false;
    let mut escaped = false;
    for ch in json.chars() {
        if in_string {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        if ch == '"' {
            in_string = true;
            out.push(ch);
            continue;
        }
        if matches!(ch, '{' | '}' | '[' | ']' | ',' | ':') {
            if rng.chance(25) {
                out.push_str([" ", "\n", "\t", "  \n"][rng.below(4)]);
            }
            out.push(ch);
            if rng.chance(25) {
                out.push_str([" ", "\n", "\t", "  \n"][rng.below(4)]);
            }
        } else {
            out.push(ch);
        }
    }
    if rng.chance(50) {
        out.push('\n');
    }
    out
}

/// Removes insignificant whitespace outside strings.
fn strip_json_ws(text: &str) -> String {
    let mut out = String::new();
    let mut in_string = false;
    let mut escaped = false;
    for ch in text.chars() {
        if in_string {
            out.push(ch);
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }
        if ch == '"' {
            in_string = true;
            out.push(ch);
        } else if !ch.is_whitespace() {
            out.push(ch);
        }
    }
    out
}

#[test]
fn json_format_preserves_tokens_and_is_idempotent() {
    let mut rng = Rng::new(0x51_1a_c0de);
    for _ in 0..300 {
        let value = gen_json(&mut rng, 3);
        let compact = serde_json::to_string(&value).unwrap();
        let input = sprinkle_json_ws(&mut rng, &compact);
        let once = format::format("a.json", &input, None).expect("generated JSON should parse");
        assert_eq!(
            strip_json_ws(&once),
            strip_json_ws(&input),
            "formatter must only rewrite whitespace for {input:?}"
        );
        let parsed: Value = serde_json::from_str(&once).unwrap();
        assert_eq!(parsed, value);
        let twice = format::format("a.json", &once, None).unwrap();
        assert_eq!(once, twice, "JSON formatting must be idempotent");
    }
}

#[test]
fn json_formatter_rejects_garbage_without_panicking() {
    let mut rng = Rng::new(0x600d_600d);
    for _ in 0..300 {
        let text = random_text(&mut rng, 120);
        let _ = format::format("a.json", &text, None);
    }
}

// ---------------------------------------------------------------- XML

fn escape_xml(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn gen_xml(rng: &mut Rng, depth: usize, out: &mut String) {
    let name = format!("n{}", rng.below(5));
    if depth == 0 || rng.below(4) == 0 {
        match rng.below(3) {
            0 => out.push_str(&format!("<{name}/>")),
            1 => {
                let mut text = String::new();
                for _ in 0..rng.below(5) {
                    text.push(['a', 'Z', ' ', '中', 'é', '\t', '\n'][rng.below(7)]);
                }
                out.push_str(&format!("<{name}>{}</{name}>", escape_xml(&text)));
            }
            _ => out.push_str(&format!("<!-- note --><{name} a=\"1 > 2\" b='x'/>")),
        }
        return;
    }
    out.push_str(&format!("<{name}>"));
    for _ in 0..rng.below(4) {
        if rng.chance(25) {
            out.push_str("text");
        } else {
            gen_xml(rng, depth - 1, out);
        }
    }
    out.push_str(&format!("</{name}>"));
}

#[test]
fn xml_format_is_idempotent_on_generated_documents() {
    let mut rng = Rng::new(0x78_1a_51);
    for _ in 0..300 {
        let mut doc = String::new();
        gen_xml(&mut rng, 3, &mut doc);
        let once = match format::format("a.xml", &doc, None) {
            Ok(text) => text,
            Err(error) => panic!("generated XML rejected: {error}\n{doc}"),
        };
        let twice = format::format("a.xml", &once, None)
            .unwrap_or_else(|error| panic!("formatted XML rejected: {error}\n{once}"));
        assert_eq!(once, twice, "XML formatting must be idempotent for {doc:?}");
    }
}

#[test]
fn xml_formatter_rejects_garbage_without_panicking() {
    let mut rng = Rng::new(0xbad0_11);
    for _ in 0..200 {
        let text = random_text(&mut rng, 100);
        let _ = format::format("a.xml", &text, None);
    }
}

// ---------------------------------------------------------------- SQL

fn gen_sql(rng: &mut Rng) -> String {
    const WORDS: &[&str] = &[
        "SELECT", "FROM", "WHERE", "AND", "OR", "GROUP", "ORDER", "BY", "HAVING", "LEFT", "OUTER",
        "JOIN", "INNER", "ON", "SET", "VALUES", "INSERT", "INTO", "UPDATE", "DELETE", "WITH",
        "t_a", "b", "id", "count", "CASE", "WHEN", "THEN", "END", "IN", "NOT", "NULL",
    ];
    let mut out = String::new();
    let mut depth = 0usize;
    let count = 3 + rng.below(22);
    for index in 0..count {
        if index > 0 {
            out.push_str([" ", "\n", "\t", "  ", "\n\n"][rng.below(5)]);
        }
        match rng.below(12) {
            0 => out.push_str(WORDS[rng.below(WORDS.len())]),
            1 => out.push_str(&format!("col{}", rng.below(100))),
            2 => out.push_str(&format!("{}", rng.below(10000))),
            3 => out.push_str("'it''s'"),
            4 => out.push_str("'中文'"),
            5 => out.push_str("\"quoted id\""),
            6 => out.push_str("/* block\ncomment */"),
            7 => out.push_str("-- line comment\n"),
            8 => {
                out.push('(');
                depth += 1;
            }
            9 if depth > 0 => {
                out.push(')');
                depth -= 1;
            }
            10 => out.push_str([",", ".", ";", "=", "<>", ">=", "+", "-", "*", "::"][rng.below(10)]),
            _ => out.push_str(&format!("fn{}()", rng.below(10))),
        }
    }
    while depth > 0 {
        out.push(')');
        depth -= 1;
    }
    out
}

#[test]
fn sql_format_is_idempotent_on_generated_queries() {
    let mut rng = Rng::new(0x5a_01);
    for _ in 0..200 {
        let sql = gen_sql(&mut rng);
        let once = format::format("q.sql", &sql, None)
            .unwrap_or_else(|error| panic!("generated SQL rejected: {error}\n{sql}"));
        let twice = format::format("q.sql", &once, None)
            .unwrap_or_else(|error| panic!("formatted SQL rejected: {error}\n{once}"));
        assert_eq!(once, twice, "SQL formatting must be idempotent for {sql:?}");
    }
}

#[test]
fn sql_formatter_rejects_garbage_without_panicking() {
    let mut rng = Rng::new(0x5a_02);
    for _ in 0..300 {
        let text = random_text(&mut rng, 120);
        let _ = format::format("q.sql", &text, None);
    }
}

// ---------------------------------------------------------------- properties

fn gen_properties(rng: &mut Rng) -> String {
    const LINES: &[&str] = &[
        "",
        "   ",
        "# comment",
        "  # indented comment",
        "! bang comment",
        "key=value",
        "key = value  ",
        " key : value ",
        "key    value",
        "a\\=b=c",
        "path=C:\\\\tmp\\\\a=b",
        "empty=",
        "solo",
        "list=a,\\",
        "  b,c",
        "中文=值",
        "  continued = x  ",
    ];
    let count = 1 + rng.below(12);
    let mut out = String::new();
    for _ in 0..count {
        out.push_str(LINES[rng.below(LINES.len())]);
        out.push('\n');
    }
    out
}

#[test]
fn properties_format_is_idempotent_and_preserves_comments() {
    let mut rng = Rng::new(0x9_109);
    for _ in 0..300 {
        let input = gen_properties(&mut rng);
        let once = format::format("a.properties", &input, None).unwrap();
        let twice = format::format("a.properties", &once, None).unwrap();
        assert_eq!(once, twice, "properties formatting must be idempotent for {input:?}");
        for line in input.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with('#') || trimmed.starts_with('!') {
                assert!(
                    once.lines().any(|out| out == line.trim_end()),
                    "comment {line:?} was not preserved verbatim in {once:?}"
                );
            }
        }
    }
}

// ---------------------------------------------------------------- YAML

fn gen_yaml(rng: &mut Rng) -> String {
    let unit = ["  ", "    "][rng.below(2)];
    let deeper = format!("{unit}{unit}");
    let mut out = String::new();
    if rng.chance(30) {
        out.push_str("# yaml comment\n");
    }
    out.push_str("root:\n");
    for index in 0..1 + rng.below(4) {
        match rng.below(5) {
            0 => out.push_str(&format!("{unit}k{index}: value{index}\n")),
            1 => out.push_str(&format!("{unit}num{index}: {}\n", rng.below(100))),
            2 => {
                out.push_str(&format!("{unit}list{index}:\n"));
                for item in 0..1 + rng.below(3) {
                    out.push_str(&format!("{deeper}- item{item}\n"));
                }
            }
            3 => out.push_str(&format!("{unit}flag{index}: true\n")),
            _ => out.push_str(&format!("{unit}name{index}: @project.version@\n")),
        }
    }
    out
}

#[test]
fn yaml_format_is_idempotent_on_generated_documents() {
    let mut rng = Rng::new(0x7a_11);
    for _ in 0..100 {
        let input = gen_yaml(&mut rng);
        let once = format::format("app.yml", &input, None)
            .unwrap_or_else(|error| panic!("generated YAML rejected: {error}\n{input}"));
        let twice = format::format("app.yml", &once, None)
            .unwrap_or_else(|error| panic!("formatted YAML rejected: {error}\n{once}"));
        assert_eq!(once, twice, "YAML formatting must be idempotent for {input:?}");
    }
}

// ---------------------------------------------------------------- highlight invariants

fn highlight_paths() -> &'static [&'static str] {
    &[
        "a.json",
        "a.html",
        "a.java",
        "a.js",
        "a.xml",
        "a.py",
        "a.yaml",
        "a.sql",
        "a.properties",
        "a.jsp",
        "a.md",
        "a.log",
        "untitled",
    ]
}

#[test]
fn highlight_spans_respect_utf16_bounds_and_order() {
    let mut rng = Rng::new(0x41_9b_c0de);
    for _ in 0..80 {
        let text = random_text(&mut rng, 160);
        let utf16 = utf16_len(&text);
        for path in highlight_paths() {
            let h = highlight::highlight(path, &text, None);
            assert_eq!(h.spans.len() % 3, 0, "{path}: spans must be triples");
            let mut boundaries: Vec<usize> = Vec::new();
            let mut unit = 0usize;
            for ch in text.chars() {
                boundaries.push(unit);
                unit += ch.len_utf16();
            }
            boundaries.push(unit);
            let mut previous_start = 0;
            for triple in h.spans.chunks(3) {
                let (start, end) = (triple[0] as usize, triple[1] as usize);
                assert!(start < end, "{path}: empty span {triple:?}");
                assert!(end <= utf16, "{path}: span past UTF-16 end {triple:?} > {utf16}");
                assert!(start >= previous_start, "{path}: spans not sorted: {start} < {previous_start}");
                assert!(
                    boundaries.binary_search(&start).is_ok() && boundaries.binary_search(&end).is_ok(),
                    "{path}: span endpoints not on UTF-16 char boundaries: {triple:?}"
                );
                previous_start = start;
                assert!(
                    (triple[2] as usize) < h.captures.len(),
                    "{path}: capture id out of range {triple:?}"
                );
            }
            let again = highlight::highlight(path, &text, None);
            assert_eq!(h.spans, again.spans, "{path}: highlighting not deterministic");
            assert_eq!(h.captures, again.captures, "{path}: captures not deterministic");
        }
    }
}

#[test]
fn ascii_highlight_offsets_are_valid_and_stable() {
    let mut rng = Rng::new(0xa5_c11);
    for _ in 0..50 {
        let text: String = (0..rng.below(120))
            .map(|_| {
                let pool = b"abcXYZ09 {}[]()<>=/\\\"'#;:.,_-+\n\t";
                pool[rng.below(pool.len())] as char
            })
            .collect();
        for path in highlight_paths() {
            let h = highlight::highlight(path, &text, None);
            for triple in h.spans.chunks(3) {
                assert!(triple[1] as usize <= text.len(), "{path}: span past ASCII end");
            }
        }
    }
}

// ---------------------------------------------------------------- deeplink

fn percent_encode(input: &str) -> String {
    let mut out = String::new();
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            b'/' | b'\\' | b':' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[test]
fn deeplink_roundtrips_generated_links() {
    let cwd = Path::new(r"D:\work\repo");
    let mut rng = Rng::new(0xde_e91);
    for _ in 0..200 {
        let name = format!("file{}.{}", rng.below(1000), ["txt", "md", "中文"][rng.below(3)]);
        let path = format!("D:/work/repo/src/{name}");
        let line = rng.below(5000);
        let col = rng.below(200);
        let encoded = percent_encode(&path);
        let link = format!("npds://file/{encoded}:{line}:{col}");
        let target = deeplink::parse_deep_link(&link, cwd)
            .unwrap_or_else(|| panic!("failed to parse generated link {link}"));
        assert!(
            target.path.replace('\\', "/").ends_with(&format!("src/{name}")),
            "unexpected path {:?} for {name}",
            target.path
        );
        assert_eq!(target.line, Some(line as u32));
        assert_eq!(target.col, Some(col as u32));
    }
}

#[test]
fn deeplink_parser_never_panics_on_garbage() {
    let cwd = Path::new(r"D:\work\repo");
    let mut rng = Rng::new(0xde_e92);
    for _ in 0..1000 {
        let text = random_text(&mut rng, 60);
        let _ = deeplink::parse_deep_link(&text, cwd);
        let _ = deeplink::parse_target(&text, cwd);
        let prefixed = format!("npds://{}", random_text(&mut rng, 30));
        let _ = deeplink::parse_deep_link(&prefixed, cwd);
    }
}

// ---------------------------------------------------------------- files

#[test]
fn file_text_roundtrips_through_encodings_and_eols() {
    let dir = std::env::temp_dir().join(format!("npds-prop-files-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let mut rng = Rng::new(0xf11e);
    for iteration in 0..40 {
        let lines = 2 + rng.below(5);
        let mut parts: Vec<String> = Vec::new();
        for line in 0..lines {
            let piece = ["中文测试 abc 123", "  indent 中", "emoji 😀 𝄞", "tab\t中"][rng.below(4)];
            parts.push(if line == 0 { format!("中文{piece}") } else { piece.to_string() });
        }
        let text = parts.join("\n");
        for (encoding, eol) in [("utf-8", "lf"), ("utf-8", "crlf"), ("utf-8-bom", "lf"), ("gb18030", "crlf")] {
            let path = dir.join(format!("f{iteration}-{encoding}-{eol}.txt"));
            files::save(&path, &text, 0, encoding, eol, true).unwrap();
            let doc = files::read(&path).unwrap();
            assert_eq!(doc.text, text, "{encoding}/{eol}");
            assert_eq!(doc.encoding, encoding, "{encoding}/{eol}");
            assert_eq!(doc.eol, eol, "{encoding}/{eol}");
            files::save(&path, &doc.text, 0, &doc.encoding, &doc.eol, true).unwrap();
            assert_eq!(files::read(&path).unwrap().text, text);
        }
    }
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn binary_files_are_rejected() {
    let dir = std::env::temp_dir().join(format!("npds-prop-bin-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("blob.dat");
    std::fs::write(&path, b"abc\0def").unwrap();
    assert!(files::read(&path).is_err());
    std::fs::remove_dir_all(&dir).ok();
}

// ---------------------------------------------------------------- store

#[test]
fn store_invariants_hold_under_random_operations() {
    let dir = std::env::temp_dir().join(format!("npds-prop-store-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let state_path = dir.join("state.json");
    let mut store = Store::open(state_path.clone());
    let mut rng = Rng::new(0x570_2e);

    for _ in 0..120 {
        match rng.below(7) {
            0 => {
                let path = format!("C:/data/File{}.txt", rng.below(12));
                store.record_open(&path).unwrap();
            }
            1 => {
                let path = format!("c:/data/file{}.txt", rng.below(12));
                let _ = store.record_open(&path);
            }
            2 => {
                if let Some(entry) = store.data().recents.get(rng.below(store.data().recents.len().max(1))) {
                    let path = entry.path.clone();
                    let _ = store.set_pinned(&path, rng.chance(50));
                }
            }
            3 => {
                if let Some(entry) = store.data().recents.get(rng.below(store.data().recents.len().max(1))) {
                    let path = entry.path.clone();
                    store.forget_recent(&path).unwrap();
                }
            }
            4 => {
                store
                    .create_group(&format!("g{}", rng.below(5)), Some(&format!("C:/data/File{}.txt", rng.below(12))))
                    .unwrap();
            }
            5 => {
                let ids: Vec<String> = store.data().groups.iter().map(|g| g.id.clone()).collect();
                if !ids.is_empty() {
                    if rng.chance(30) {
                        store.delete_group(&ids[rng.below(ids.len())]).unwrap();
                    } else {
                        let mut shuffled = ids.clone();
                        for index in (1..shuffled.len()).rev() {
                            shuffled.swap(index, rng.below(index + 1));
                        }
                        let before: std::collections::BTreeSet<String> = ids.iter().cloned().collect();
                        store.reorder_groups(&shuffled[..1]).unwrap();
                        let after: std::collections::BTreeSet<String> =
                            store.data().groups.iter().map(|g| g.id.clone()).collect();
                        assert_eq!(before, after, "reorder must keep every group");
                    }
                }
            }
            _ => {
                if let Some(group) = store.data().groups.first() {
                    let id = group.id.clone();
                    let path = format!("C:/data/File{}.txt", rng.below(12));
                    store.add_to_group(&id, &path).unwrap();
                    let _ = store.remove_from_group(&id, &path);
                }
            }
        }

        let data = store.data();
        assert!(data.recents.len() <= 60, "recents must stay capped");
        for pair in data.recents.windows(2) {
            assert!(pair[0].pinned >= pair[1].pinned, "pinned entries must come first");
            if pair[0].pinned == pair[1].pinned {
                assert!(pair[0].opened_at >= pair[1].opened_at, "recents must stay sorted by time");
            }
            assert!(
                !pair[0].path.eq_ignore_ascii_case(&pair[1].path),
                "recents must stay deduplicated case-insensitively"
            );
        }
        for group in &data.groups {
            let unique: std::collections::BTreeSet<String> =
                group.items.iter().map(|p| p.to_ascii_lowercase()).collect();
            assert_eq!(unique.len(), group.items.len(), "group items must stay unique");
        }
    }

    let reloaded = Store::open(state_path);
    assert_eq!(reloaded.data().recents.len(), store.data().recents.len());
    assert_eq!(reloaded.data().groups.len(), store.data().groups.len());
    std::fs::remove_dir_all(&dir).ok();
}
