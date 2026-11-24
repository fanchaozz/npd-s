//! SQL 格式化：按 token 重排换行与缩进，不改动字面量、注释与标识符内容。

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Word,
    Quoted,
    Number,
    LineComment,
    BlockComment,
    Punct,
}

#[derive(Debug, Clone)]
struct Tok {
    kind: Kind,
    text: String,
    row: usize,
}

/// 顶层子句关键字：出现时另起一行。
const CLAUSES: [&str; 25] = [
    "SELECT", "FROM", "WHERE", "GROUP", "ORDER", "HAVING", "LIMIT", "OFFSET", "JOIN", "LEFT",
    "RIGHT", "INNER", "OUTER", "FULL", "CROSS", "UNION", "EXCEPT", "INTERSECT", "INSERT",
    "UPDATE", "DELETE", "SET", "VALUES", "WITH", "RETURNING",
];

/// 条件连接词：断行后缩进一级。
const CONNECTORS: [&str; 2] = ["AND", "OR"];

/// `(` 前留空格的 SQL 关键字：`IN (...)`、`VALUES (...)`、`TABLE t (...)`。
const KEYWORDS_BEFORE_PAREN: [&str; 12] = [
    "IN", "VALUES", "EXISTS", "TABLE", "VIEW", "INDEX", "CHECK", "USING", "BETWEEN", "LIKE",
    "AS", "OVER",
];

/// 跟在后面时 `JOIN` 不再单独断行。
const JOIN_QUALIFIERS: [&str; 7] = ["LEFT", "RIGHT", "INNER", "OUTER", "FULL", "CROSS", "NATURAL"];

pub fn format_sql(text: &str) -> Result<String, String> {
    let toks = lex(text)?;
    if toks.is_empty() {
        return Err("没有可格式化的 SQL 内容".to_string());
    }
    let expanded = match_parens(&toks)?;

    let mut out = String::with_capacity(text.len() + text.len() / 4);
    let mut line = String::new();
    let mut indent = 0usize;
    let mut depth = 0usize;
    let mut clause = String::new();
    let mut parens: Vec<bool> = Vec::new();
    let mut previous_word = String::new();
    let mut before_previous_word = String::new();

    for (index, tok) in toks.iter().enumerate() {
        match tok.kind {
            Kind::LineComment | Kind::BlockComment => {
                if tok.text.contains('\n') {
                    flush(&mut out, &mut line);
                    out.push_str(&" ".repeat(indent));
                    out.push_str(&tok.text);
                    out.push('\n');
                } else {
                    push(&mut line, indent, &tok.text);
                    if tok.kind == Kind::LineComment {
                        flush(&mut out, &mut line);
                        indent = 0;
                    }
                }
            }
            Kind::Punct => match tok.text.as_str() {
                "(" => {
                    let after_keyword = KEYWORDS_BEFORE_PAREN.contains(&previous_word.as_str())
                        || matches!(
                            before_previous_word.as_str(),
                            "TABLE" | "INTO" | "VIEW" | "INDEX"
                        );
                    let after_list = line.ends_with(',') || line.ends_with(')');
                    if !line.trim().is_empty() && (after_keyword || after_list) {
                        line.push(' ');
                    }
                    push_no_space(&mut line, indent, "(");
                    depth += 1;
                    parens.push(expanded[index]);
                    if expanded[index] {
                        flush(&mut out, &mut line);
                        indent = depth * 2;
                    }
                }
                ")" => {
                    let was_expanded = parens.pop().unwrap_or(false);
                    depth = depth.saturating_sub(1);
                    if was_expanded {
                        flush(&mut out, &mut line);
                        indent = depth * 2;
                    }
                    trim_end(&mut line);
                    push_no_space(&mut line, indent, ")");
                }
                "," => {
                    trim_end(&mut line);
                    push_no_space(&mut line, indent, ",");
                    let break_line = (depth == 0 && clause == "SELECT")
                        || (depth > 0 && parens.last().copied().unwrap_or(false));
                    if break_line {
                        flush(&mut out, &mut line);
                        indent = if depth == 0 { 2 } else { depth * 2 };
                    }
                }
                ";" => {
                    trim_end(&mut line);
                    push_no_space(&mut line, indent, ";");
                    flush(&mut out, &mut line);
                    out.push('\n');
                    indent = 0;
                    clause.clear();
                }
                "." | "::" => {
                    trim_end(&mut line);
                    push_no_space(&mut line, indent, &tok.text);
                }
                _ => push(&mut line, indent, &tok.text),
            },
            _ => {
                let upper = tok.text.to_ascii_uppercase();
                let qualified = line.trim_end().ends_with('.');
                // `SET` 只在 UPDATE 语句内当子句用，避免把 `CREATE ... SET` 拆行。
                // `LEFT OUTER JOIN` 只由首词断行，后两个词跟在同一行。
                let continued_join = (upper == "JOIN" || JOIN_QUALIFIERS.contains(&upper.as_str()))
                    && JOIN_QUALIFIERS.contains(&previous_word.as_str());
                let is_clause = tok.kind == Kind::Word
                    && depth == 0
                    && !qualified
                    && !continued_join
                    && CLAUSES.contains(&upper.as_str())
                    && !(upper == "SET" && clause.is_empty());
                let is_connector = tok.kind == Kind::Word
                    && depth == 0
                    && !qualified
                    && CONNECTORS.contains(&upper.as_str())
                    && !line.trim().is_empty();

                if is_clause {
                    flush(&mut out, &mut line);
                    indent = 0;
                    clause = upper.clone();
                } else if is_connector {
                    flush(&mut out, &mut line);
                    indent = 2;
                }
                push(&mut line, indent, &tok.text);
                if tok.kind == Kind::Word {
                    before_previous_word = std::mem::replace(&mut previous_word, upper);
                }
            }
        }
    }
    flush(&mut out, &mut line);
    Ok(normalise(&out))
}

fn flush(out: &mut String, line: &mut String) {
    let trimmed = line.trim_end();
    if !trimmed.is_empty() {
        out.push_str(trimmed);
        out.push('\n');
    }
    line.clear();
}

fn trim_end(line: &mut String) {
    let len = line.trim_end().len();
    line.truncate(len);
}

fn push(line: &mut String, indent: usize, text: &str) {
    if line.is_empty() {
        line.push_str(&" ".repeat(indent));
    } else if !line.ends_with('(') && !line.ends_with('.') {
        line.push(' ');
    }
    line.push_str(text);
}

fn push_no_space(line: &mut String, indent: usize, text: &str) {
    if line.is_empty() {
        line.push_str(&" ".repeat(indent));
    }
    line.push_str(text);
}

/// 收尾：去掉行尾空白，最多保留一个空行，结尾一个换行。
fn normalise(out: &str) -> String {
    let mut result = String::with_capacity(out.len());
    let mut blanks = 0usize;
    for line in out.lines() {
        let line = line.trim_end();
        if line.is_empty() {
            blanks += 1;
            if blanks > 1 {
                continue;
            }
        } else {
            blanks = 0;
        }
        result.push_str(line);
        result.push('\n');
    }
    while result.ends_with("\n\n") {
        result.pop();
    }
    result
}

fn lex(text: &str) -> Result<Vec<Tok>, String> {
    let bytes = text.as_bytes();
    let mut toks = Vec::new();
    let mut i = 0usize;
    let mut row = 0usize;

    while i < bytes.len() {
        let byte = bytes[i];
        if byte.is_ascii_whitespace() {
            if byte == b'\n' {
                row += 1;
            }
            i += 1;
            continue;
        }

        let start = i;
        let start_row = row;

        if byte == b'-' && bytes.get(i + 1) == Some(&b'-') {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            toks.push(Tok {
                kind: Kind::LineComment,
                text: text[start..i].trim_end().to_string(),
                row: start_row,
            });
            continue;
        }

        if byte == b'/' && bytes.get(i + 1) == Some(&b'*') {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            if i + 1 >= bytes.len() {
                return Err("块注释没有闭合".to_string());
            }
            i += 2;
            let raw = &text[start..i];
            row += raw.bytes().filter(|b| *b == b'\n').count();
            toks.push(Tok {
                kind: Kind::BlockComment,
                text: raw.to_string(),
                row: start_row,
            });
            continue;
        }

        if matches!(byte, b'\'' | b'"' | b'`') {
            let quote = byte;
            i += 1;
            let mut closed = false;
            while i < bytes.len() {
                if bytes[i] == b'\\' && quote == b'\'' && i + 1 < bytes.len() {
                    i += 2;
                    continue;
                }
                if bytes[i] == quote {
                    if bytes.get(i + 1) == Some(&quote) {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    closed = true;
                    break;
                }
                i += 1;
            }
            if !closed {
                let what = if quote == b'\'' { "字符串" } else { "标识符" };
                return Err(format!("{what}引号没有闭合"));
            }
            let raw = &text[start..i];
            row += raw.bytes().filter(|b| *b == b'\n').count();
            toks.push(Tok {
                kind: Kind::Quoted,
                text: raw.to_string(),
                row: start_row,
            });
            continue;
        }

        if byte.is_ascii_digit() {
            while i < bytes.len()
                && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'.' || bytes[i] == b'_')
            {
                i += 1;
            }
            if i < bytes.len()
                && matches!(bytes[i], b'+' | b'-')
                && matches!(text[start..i].as_bytes().last(), Some(b'e') | Some(b'E'))
                && bytes.get(i + 1).is_some_and(u8::is_ascii_digit)
            {
                i += 1;
                while i < bytes.len() && bytes[i].is_ascii_digit() {
                    i += 1;
                }
            }
            toks.push(Tok {
                kind: Kind::Number,
                text: text[start..i].to_string(),
                row: start_row,
            });
            continue;
        }

        if byte.is_ascii_alphabetic() || byte == b'_' || byte == b'$' || byte >= 0x80 {
            while i < bytes.len() {
                let current = bytes[i];
                if current.is_ascii_alphanumeric()
                    || current == b'_'
                    || current == b'$'
                    || current >= 0x80
                {
                    i += 1;
                } else {
                    break;
                }
            }
            toks.push(Tok {
                kind: Kind::Word,
                text: text[start..i].to_string(),
                row: start_row,
            });
            continue;
        }

        let mut op = text[i..].chars().next().unwrap_or('?').to_string();
        for candidate in ["->>", "::", "<>", "!=", ">=", "<=", "||", "->", "=>"] {
            if text[i..].starts_with(candidate) {
                op = candidate.to_string();
                break;
            }
        }
        i += op.len();
        toks.push(Tok {
            kind: Kind::Punct,
            text: op,
            row: start_row,
        });
    }
    Ok(toks)
}

/// 标记括号对：源码里跨行书写的括号内容，格式化后保持展开。
fn match_parens(toks: &[Tok]) -> Result<Vec<bool>, String> {
    let mut expanded = vec![false; toks.len()];
    let mut stack: Vec<usize> = Vec::new();

    for (index, tok) in toks.iter().enumerate() {
        if tok.kind != Kind::Punct {
            continue;
        }
        match tok.text.as_str() {
            "(" => stack.push(index),
            ")" => {
                let Some(open) = stack.pop() else {
                    return Err("括号不匹配：多余的 `)`".to_string());
                };
                let spans = tok.row > toks[open].row;
                expanded[open] = spans;
                expanded[index] = spans;
            }
            _ => {}
        }
    }

    if !stack.is_empty() {
        return Err("括号不匹配：缺少 `)`".to_string());
    }
    Ok(expanded)
}
