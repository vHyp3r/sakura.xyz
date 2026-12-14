package xyz.sakura.hook;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A small JSON reader. The client uses only the JDK, so this replaces a library.
 * Objects become {@link Map}, arrays become {@link List}, numbers become
 * {@link Double}, and strings, booleans and null stay as they are.
 */
final class Json {
  private final String text;
  private int index;

  private Json(String text) {
    this.text = text;
  }

  static Object parse(String text) {
    Json reader = new Json(text == null ? "" : text);
    Object value = reader.readValue();
    reader.skipSpace();
    if (reader.index != reader.text.length()) throw reader.error("extra characters");
    return value;
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> parseObject(String text) {
    Object value = parse(text);
    if (!(value instanceof Map)) throw new IllegalArgumentException("Expected a JSON object.");
    return (Map<String, Object>) value;
  }

  private Object readValue() {
    skipSpace();
    if (index >= text.length()) throw error("unexpected end of input");
    char c = text.charAt(index);
    if (c == '{') return readObject();
    if (c == '[') return readArray();
    if (c == '"') return readString();
    if (text.startsWith("true", index)) {
      index += 4;
      return Boolean.TRUE;
    }
    if (text.startsWith("false", index)) {
      index += 5;
      return Boolean.FALSE;
    }
    if (text.startsWith("null", index)) {
      index += 4;
      return null;
    }
    return readNumber();
  }

  private Map<String, Object> readObject() {
    Map<String, Object> map = new LinkedHashMap<>();
    index++;
    skipSpace();
    if (peek() == '}') {
      index++;
      return map;
    }
    while (true) {
      skipSpace();
      if (peek() != '"') throw error("expected a key");
      String key = readString();
      skipSpace();
      if (peek() != ':') throw error("expected ':'");
      index++;
      map.put(key, readValue());
      skipSpace();
      char next = peek();
      index++;
      if (next == '}') return map;
      if (next != ',') throw error("expected ',' or '}'");
    }
  }

  private List<Object> readArray() {
    List<Object> list = new ArrayList<>();
    index++;
    skipSpace();
    if (peek() == ']') {
      index++;
      return list;
    }
    while (true) {
      list.add(readValue());
      skipSpace();
      char next = peek();
      index++;
      if (next == ']') return list;
      if (next != ',') throw error("expected ',' or ']'");
    }
  }

  private String readString() {
    index++;
    StringBuilder out = new StringBuilder();
    while (true) {
      if (index >= text.length()) throw error("unterminated string");
      char c = text.charAt(index++);
      if (c == '"') return out.toString();
      if (c != '\\') {
        out.append(c);
        continue;
      }
      if (index >= text.length()) throw error("unterminated escape");
      char escape = text.charAt(index++);
      switch (escape) {
        case '"': out.append('"'); break;
        case '\\': out.append('\\'); break;
        case '/': out.append('/'); break;
        case 'b': out.append('\b'); break;
        case 'f': out.append('\f'); break;
        case 'n': out.append('\n'); break;
        case 'r': out.append('\r'); break;
        case 't': out.append('\t'); break;
        case 'u':
          if (index + 4 > text.length()) throw error("short \\u escape");
          out.append((char) Integer.parseInt(text.substring(index, index + 4), 16));
          index += 4;
          break;
        default:
          throw error("unknown escape \\" + escape);
      }
    }
  }

  private Double readNumber() {
    int start = index;
    while (index < text.length() && "-+.eE0123456789".indexOf(text.charAt(index)) >= 0) index++;
    if (start == index) throw error("unexpected character '" + text.charAt(start) + "'");
    try {
      return Double.valueOf(text.substring(start, index));
    } catch (NumberFormatException error) {
      throw error("bad number");
    }
  }

  private char peek() {
    return index < text.length() ? text.charAt(index) : '\0';
  }

  private void skipSpace() {
    while (index < text.length() && Character.isWhitespace(text.charAt(index))) index++;
  }

  private IllegalArgumentException error(String message) {
    return new IllegalArgumentException("Bad JSON at position " + index + ": " + message);
  }
}
