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
fn xml_is_rebuilt_and_html_is_reindented() {
    let xml = "<configuration>\n<datasource><property name=\"a\"/></datasource>\n<!-- c -->\n</configuration>\n";
    let out = format::format("a.xml", xml, None).unwrap();
    assert_eq!(
        out,
        "<configuration>\n  <datasource>\n    <property name=\"a\"/>\n  </datasource>\n  <!-- c -->\n</configuration>\n",
    );

    let html = "<html>\n<head>\n<title>t</title>\n</head>\n<body>\n<p>x</p>\n</body>\n</html>\n";
    let out = format::format("a.html", html, None).unwrap();
    assert_eq!(
        out,
        "<html>\n  <head>\n    <title>t</title>\n  </head>\n  <body>\n    <p>x</p>\n  </body>\n</html>\n",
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

const TT_XML: &str = r#"<ttroot><transcode>{{TOKEN}}</transcode><ttsession><userid>4863</userid><username>JKQJJY</username><clientip>58.216.146.170</clientip><unit>615</unit><areaId>746</areaId></ttsession><inxml><ymmc>sl_xq</ymmc><sqlX>sql2</sqlX><tabzttj>-1</tabzttj><sorder>null</sorder><sort>null</sort><checkid/><ymxmmcttj/><excelviewname>null</excelviewname><startrow>1</startrow><endrow>15</endrow><sfgd>null</sfgd><ids>null</ids></inxml></ttroot>"#;

#[test]
fn generic_xml_fragment_is_detected_by_content() {
    assert_eq!(highlight::resolve_id("untitled", None, TT_XML), "xml");
    let h = highlight::highlight("untitled", TT_XML, None);
    assert_eq!(h.language, "xml");
    assert!(!h.spans.is_empty());
}

#[test]
fn single_line_xml_is_broken_into_indented_lines() {
    let out = format::format("untitled", TT_XML, None).unwrap();
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines[0], "<ttroot>");
    assert_eq!(lines[1], "  <transcode>{{TOKEN}}</transcode>");
    assert_eq!(lines[2], "  <ttsession>");
    assert_eq!(lines[3], "    <userid>4863</userid>");
    assert!(lines.contains(&"    <checkid/>"), "{out}");
    assert!(lines.contains(&"  </inxml>"));
    assert_eq!(lines[lines.len() - 1], "</ttroot>");

    let again = format::format("untitled", &out, None).unwrap();
    assert_eq!(out, again, "xml formatting should be idempotent");
}

#[test]
fn xml_structure_errors_are_reported() {
    let err = format::format("a.xml", "<a><b></a>", None).unwrap_err();
    assert!(err.contains("不匹配"), "{err}");

    let err = format::format("a.xml", "<a><b>", None).unwrap_err();
    assert!(err.contains("没有闭合"), "{err}");
}

#[test]
fn xml_keeps_attributes_and_comments() {
    let src = "<a x=\"1 > 2\"><!-- c --><b>t</b></a>";
    let out = format::format("a.xml", src, None).unwrap();
    assert_eq!(out, "<a x=\"1 > 2\">\n  <!-- c -->\n  <b>t</b>\n</a>\n");
}

#[test]
fn sql_breaks_clauses_and_keeps_literals() {
    let src = "select a.id,b.name from t_a a left outer join t_b b on a.id=b.aid and b.flag=1 \
               where a.code in ('x''y','z') group by a.id,b.name order by 1 desc;";
    let out = format::format("q.sql", src, None).unwrap();
    assert_eq!(
        out,
        "select a.id,\n  b.name\nfrom t_a a\nleft outer join t_b b on a.id = b.aid\n  and b.flag = 1\n\
         where a.code in ('x''y', 'z')\ngroup by a.id, b.name\norder by 1 desc;\n"
    );
}

#[test]
fn sql_is_idempotent() {
    let src = "SELECT 1 FROM dual WHERE a=1 AND b<>2;";
    let once = format::format("q.sql", src, None).unwrap();
    let twice = format::format("q.sql", &once, None).unwrap();
    assert_eq!(once, twice);
}

#[test]
fn sql_keeps_multi_line_paren_content_expanded() {
    let src = "CREATE TABLE t (\n  id int,\n  name varchar(20)\n);\n";
    let out = format::format("q.sql", src, None).unwrap();
    assert_eq!(out, "CREATE TABLE t (\n  id int,\n  name varchar(20)\n);\n");
}

#[test]
fn sql_structure_errors_are_reported() {
    let err = format::format("q.sql", "SELECT 1) FROM t", None).unwrap_err();
    assert!(err.contains("括号不匹配"), "{err}");

    let err = format::format("q.sql", "SELECT 'abc FROM t", None).unwrap_err();
    assert!(err.contains("引号没有闭合"), "{err}");
}

#[test]
fn properties_are_normalised() {
    let src = "# 端口\nserver.port :  8080  \n\n\nname  KDEmpty\n";
    let out = format::format("a.properties", src, None).unwrap();
    assert_eq!(out, "# 端口\nserver.port=8080\n\nname=KDEmpty\n");
}

#[test]
fn properties_keep_comment_indentation() {
    let src = "  # keep indent  \n\t! bang  \nkey : value\n";
    let out = format::format("a.properties", src, None).unwrap();
    assert_eq!(out, "  # keep indent\n\t! bang\nkey=value\n");
}

#[test]
fn yaml_is_reindented_without_touching_block_scalars() {
    let src = "# 项目\nkingdon:\n    name: KDEmpty\n    ports:\n        - 8080\n    script: |\n        echo hi\n          echo there\n";
    let out = format::format("app.yml", src, None).unwrap();
    assert_eq!(
        out,
        "# 项目\nkingdon:\n  name: KDEmpty\n  ports:\n    - 8080\n  script: |\n        echo hi\n          echo there\n"
    );
}

#[test]
fn yaml_placeholders_do_not_block_formatting() {
    let src = "kingdon:\n    version: @project.version@\n    name: KDEmpty\n";
    let out = format::format("app.yml", src, None).unwrap();
    assert_eq!(out, "kingdon:\n  version: @project.version@\n  name: KDEmpty\n");
}

#[test]
fn yaml_syntax_errors_are_reported() {
    let err = format::format("app.yml", "a:\n  b: 1\n   c: 2\n", None).unwrap_err();
    assert!(err.contains("语法有误"), "{err}");
}
