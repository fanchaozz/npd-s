//! `.properties` 格式化：只重排行结构，不改动键值内容。

/// 归一成 `key=value`；注释行与续行（行尾未转义 `\`）保持原样。
pub fn format_properties(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut continuation = false;
    let mut pending_blank = false;

    for raw in text.lines() {
        if continuation {
            out.push_str(raw.trim_end());
            out.push('\n');
            continuation = ends_with_escape(raw);
            continue;
        }

        let body = raw.trim();
        if body.is_empty() {
            pending_blank = !out.is_empty();
            continue;
        }
        if pending_blank {
            out.push('\n');
            pending_blank = false;
        }

        if body.starts_with('#') || body.starts_with('!') {
            out.push_str(raw.trim_end());
            out.push('\n');
            continue;
        }

        let (key, value) = split_property(body);
        out.push_str(key);
        if let Some(value) = value {
            out.push('=');
            out.push_str(value);
        }
        out.push('\n');
        continuation = ends_with_escape(body);
    }

    out
}

/// 按 properties 规范切分：第一个未转义的 `=`、`:` 或空白分为键与值。
fn split_property(body: &str) -> (&str, Option<&str>) {
    let mut escaped = false;
    for (index, ch) in body.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match ch {
            '\\' => escaped = true,
            '=' | ':' => return (body[..index].trim_end(), Some(body[index + 1..].trim_start())),
            c if c.is_whitespace() => {
                let mut rest = index;
                while let Some(c) = body[rest..].chars().next() {
                    if !c.is_whitespace() {
                        break;
                    }
                    rest += c.len_utf8();
                }
                let value = body[rest..].strip_prefix(['=', ':']).unwrap_or(&body[rest..]);
                return (body[..index].trim_end(), Some(value.trim_start()));
            }
            _ => {}
        }
    }
    (body.trim_end(), None)
}

fn ends_with_escape(line: &str) -> bool {
    line.chars().rev().take_while(|c| *c == '\\').count() % 2 == 1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalises_keys_and_keeps_comments_and_continuations() {
        let text = "# 端口\n  server.port :   8080   \n\n\nname    KDEmpty\npath=C:\\\\tmp\\\\a=b\nlist=a,\\\n  b,c\n";
        let out = format_properties(text);
        assert_eq!(
            out,
            "# 端口\nserver.port=8080\n\nname=KDEmpty\npath=C:\\\\tmp\\\\a=b\nlist=a,\\\n  b,c\n"
        );
    }

    #[test]
    fn escaped_separator_stays_in_the_key() {
        let out = format_properties("a\\=b=c\n");
        assert_eq!(out, "a\\=b=c\n");
    }
}
