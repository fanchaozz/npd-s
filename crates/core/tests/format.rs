use npd_core::{format, highlight};

#[test]
fn json_is_pretty_printed_without_touching_literals() {
    let src = r#"{"a":1,"b":[1.50,2e3,"x\"y"],"c":{"d":null},"中文":"值"}"#;
    let out = format::format("a.json", src, None).unwrap();
    assert_eq!(
        out,
        "{\n  \"a\": 1,\n  \"b\": [\n    1.50,\n    2e3,\n    \"x\\\"y\"\n  ],\n  \"c\": {\n    \"d\": null\n  },\n  \"中文\": \"值\"\n}\n"
    );
}

#[test]
fn json_formatting_is_idempotent() {
    let src = r#"{"a":[1,2,{"b":true}]}"#;
    let once = format::format("a.json", src, None).unwrap();
    let twice = format::format("a.json", &once, None).unwrap();
    assert_eq!(once, twice);
}

#[test]
fn invalid_json_reports_an_error() {
    let err = format::format("a.json", "{\"a\":}", None).unwrap_err();
    assert!(err.contains("JSON"), "{err}");
}

#[test]
fn empty_json_collections_stay_compact() {
    let out = format::format("a.json", r#"{"a":{},"b":[]}"#, None).unwrap();
    assert!(out.contains("\"a\": {}"), "{out}");
    assert!(out.contains("\"b\": []"), "{out}");
}

#[test]
fn xml_and_html_tags_are_reindented() {
    let xml = "<configuration>\n<datasource><property name=\"a\"/></datasource>\n<!-- c -->\n</configuration>\n";
    let out = format::format("a.xml", xml, None).unwrap();
    assert_eq!(
        out,
        "<configuration>\n  <datasource><property name=\"a\"/></datasource>\n  <!-- c -->\n</configuration>\n"
    );

    let html = "<html>\n<head>\n<title>t</title>\n</head>\n<body>\n<p>x</p>\n</body>\n</html>\n";
    let out = format::format("a.html", html, None).unwrap();
    assert_eq!(
        out,
        "<html>\n  <head>\n    <title>t</title>\n  </head>\n  <body>\n    <p>x</p>\n  </body>\n</html>\n"
    );
}

#[test]
fn text_lines_are_left_alone() {
    let html = "<div>\n  保留   原样 文本\n</div>\n";
    let out = format::format("a.html", html, None).unwrap();
    assert!(out.contains("\n  保留   原样 文本\n"), "{out}");
}

#[test]
fn unsupported_language_reports_an_error() {
    let err = format::format("a.java", "class A {}", None).unwrap_err();
    assert!(err.contains("不支持"), "{err}");
}

#[test]
fn auto_detection_picks_a_language_from_content() {
    let json = "{\"a\": [1, 2], \"b\": {\"c\": true}}";
    assert_eq!(highlight::resolve_id("untitled", None, json), "json");
    assert!(!highlight::highlight("untitled", json, None).spans.is_empty());

    let xml = "<?xml version=\"1.0\"?><root><a/></root>";
    assert_eq!(highlight::resolve_id("untitled", None, xml), "xml");

    let html = "<!DOCTYPE html><html><body><p>x</p></body></html>";
    assert_eq!(highlight::resolve_id("untitled", None, html), "html");

    let java = "package a.b;\npublic class A {}\n";
    assert_eq!(highlight::resolve_id("untitled", None, java), "java");

    assert_eq!(highlight::resolve_id("untitled", None, "随便一段说明文字"), "");
}
