///|
/// Signed errors and path costs stay in Int64 with the public limits below.
const MAX_STAMP : Int64 = 9000000000000000000L

///|
const MAX_WINDOW : Int64 = 86400000000000L

///|
const MAX_ROWS : Int32 = 50000

///|
const MAX_EDGES : Int32 = 500000

///|
#derive(Debug)
pub suberror AuditError {
  Invalid(String)
}

///|
/// A timestamp and its 1-based source line. The timestamp is never rounded.
#derive(Debug, Eq)
pub struct Stamp {
  line : Int32
  ns : Int64
}

///|
fn decimal_ns(s : StringView, digits : Int32, signed : Bool) -> Int64? {
  let mut n = 0L
  let mut dot = false
  let mut after = 0
  let mut count = 0
  let mut first = true
  let mut negative = false
  for c in s {
    if first && (c == '+' || (signed && c == '-')) {
      negative = c == '-'
    } else if !dot && c == '.' {
      dot = true
    } else if c >= '0' && c <= '9' {
      if dot {
        after += 1
        if after > digits {
          if c != '0' {
            return None
          }
          continue
        }
      }
      let d = (c.to_int() - 48).to_int64()
      if n > (MAX_STAMP - d) / 10L {
        return None
      }
      n = n * 10L + d
      count += 1
    } else {
      return None
    }
    first = false
  }
  if count == 0 {
    return None
  }
  for i = after; i < digits; i = i + 1 {
    if n > MAX_STAMP / 10L {
      return None
    }
    n = n * 10L
  }
  Some(if negative { -n } else { n })
}

///|
fn window_value(s : String, signed : Bool) -> Int64 raise AuditError {
  match decimal_ns(s.trim(), 6, signed) {
    Some(n) if n.abs() <= MAX_WINDOW => n
    _ =>
      raise Invalid(
        if signed {
          "偏移为毫秒数，绝对值不能超过一天，精度不低于纳秒。"
        } else {
          "容差必须是非负毫秒数，不超过一天，最多 6 位有效小数。"
        },
      )
  }
}

///|
/// Parse the first field of each line. Do not sort: a backwards clock is
/// evidence that the acquisition should be examined or split into runs.
pub fn parse_stream(
  text : String,
  unit : String,
  label : String,
) -> Array[Stamp] raise AuditError {
  parse_rows(text, unit, label, false)
}

///|
fn parse_rows(
  text : String,
  unit : String,
  label : String,
  allow_empty : Bool,
) -> Array[Stamp] raise AuditError {
  let places = match unit {
    "ns" => 0
    "us" => 3
    "ms" => 6
    "s" => 9
    _ => raise Invalid("时间单位应为 ns、us、ms 或 s。")
  }
  let stamps : Array[Stamp] = []
  let mut row = 0
  let mut header = false
  let mut prev = -1L
  // Scan physical lines without copying the input. CRLF counts once.
  // Bare CR must also end a row, even after a discarded data column.
  let mut start = 0
  while start < text.length() {
    let mut end = start
    while end < text.length() && text[end] != 10 && text[end] != 13 {
      end += 1
    }
    let raw = text[start:end]
    start = end + 1
    if start < text.length() && text[end] == 13 && text[start] == 10 {
      start += 1
    }
    row += 1
    let line = raw.trim_start(chars="\u{feff}").trim()
    if line.length() == 0 || line.has_prefix("#") {
      continue
    }
    let field = match line.split_once(",") {
      Some((v, _)) => v.trim()
      None => line
    }
    let token = if field.length() >= 2 &&
      field.has_prefix("\"") &&
      field.has_suffix("\"") {
      field[1:field.length() - 1].trim()
    } else {
      field
    }
    if !header &&
      stamps.length() == 0 &&
      (
        token == "timestamp" ||
        token == "time" ||
        token == "t" ||
        token == "stamp"
      ) {
      header = true
      continue
    }
    guard decimal_ns(token, places, false) is Some(ns) else {
      raise Invalid(
        "\{label}第 \{row} 行时间戳无效，请检查首列、非负范围和纳秒精度。",
      )
    }
    if ns < prev {
      raise Invalid("\{label}第 \{row} 行时钟倒退，请分段导入。")
    }
    if stamps.length() >= MAX_ROWS {
      raise Invalid("\{label}超过 50000 条，请分段导入。")
    }
    stamps.push({ line: row, ns, })
    prev = ns
  }
  if stamps.is_empty() && !allow_empty {
    raise Invalid("\{label}没有时间戳。")
  }
  stamps
}
