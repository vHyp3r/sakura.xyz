#include "Json.h"

#include <cstdio>
#include <cstdlib>

namespace sakura {
namespace {

void appendUtf8(std::string& out, unsigned code) {
  if (code < 0x80) {
    out += char(code);
  } else if (code < 0x800) {
    out += char(0xC0 | (code >> 6));
    out += char(0x80 | (code & 0x3F));
  } else if (code < 0x10000) {
    out += char(0xE0 | (code >> 12));
    out += char(0x80 | ((code >> 6) & 0x3F));
    out += char(0x80 | (code & 0x3F));
  } else {
    out += char(0xF0 | (code >> 18));
    out += char(0x80 | ((code >> 12) & 0x3F));
    out += char(0x80 | ((code >> 6) & 0x3F));
    out += char(0x80 | (code & 0x3F));
  }
}

struct Reader {
  const std::string& s;
  size_t i = 0;
  int depth = 0;
  std::string& problem;

  bool fail(const std::string& why) {
    problem = why + " at byte " + std::to_string(i);
    return false;
  }

  void skip() {
    while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) ++i;
  }

  bool literal(const char* word) {
    size_t n = 0;
    while (word[n] != '\0') ++n;
    if (s.compare(i, n, word) != 0) return fail("an unexpected word");
    i += n;
    return true;
  }

  bool hex4(unsigned& out) {
    if (i + 4 > s.size()) return fail("a \\u escape is cut off");
    unsigned value = 0;
    for (int k = 0; k < 4; ++k) {
      char c = s[i++];
      value <<= 4;
      if (c >= '0' && c <= '9') {
        value |= unsigned(c - '0');
      } else if (c >= 'a' && c <= 'f') {
        value |= unsigned(c - 'a' + 10);
      } else if (c >= 'A' && c <= 'F') {
        value |= unsigned(c - 'A' + 10);
      } else {
        return fail("a \\u escape holds a character that is not hex");
      }
    }
    out = value;
    return true;
  }

  bool text(std::string& out) {
    if (i >= s.size() || s[i] != '"') return fail("a string is missing its opening quote");
    ++i;
    while (i < s.size()) {
      unsigned char c = static_cast<unsigned char>(s[i++]);
      if (c == '"') return true;
      if (c < 0x20) return fail("a string holds a control character");
      if (c != '\\') {
        out += char(c);
        continue;
      }
      if (i >= s.size()) return fail("a string ends after a backslash");
      char e = s[i++];
      switch (e) {
        case '"': out += '"'; break;
        case '\\': out += '\\'; break;
        case '/': out += '/'; break;
        case 'b': out += '\b'; break;
        case 'f': out += '\f'; break;
        case 'n': out += '\n'; break;
        case 'r': out += '\r'; break;
        case 't': out += '\t'; break;
        case 'u': {
          unsigned code = 0;
          if (!hex4(code)) return false;
          if (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.size() && s[i] == '\\' && s[i + 1] == 'u') {
            i += 2;
            unsigned low = 0;
            if (!hex4(low)) return false;
            if (low >= 0xDC00 && low <= 0xDFFF) {
              code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
            } else {
              appendUtf8(out, code);
              code = low;
            }
          }
          appendUtf8(out, code);
          break;
        }
        default: return fail("a string has an unknown escape");
      }
    }
    return fail("a string has no closing quote");
  }

  bool number(Json& out) {
    size_t start = i;
    while (i < s.size()) {
      char c = s[i];
      bool part = (c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E';
      if (!part) break;
      ++i;
    }
    if (i == start) return fail("an unexpected character");
    std::string token = s.substr(start, i - start);
    char* end = nullptr;
    double value = std::strtod(token.c_str(), &end);
    if (end == token.c_str() || *end != '\0') {
      i = start;
      return fail("a number has the wrong shape");
    }
    out.kind = Json::Kind::Number;
    out.number = value;
    return true;
  }

  bool array(Json& out) {
    out.kind = Json::Kind::Array;
    ++i;
    skip();
    if (i < s.size() && s[i] == ']') {
      ++i;
      return true;
    }
    while (true) {
      Json item;
      if (!value(item)) return false;
      out.items.push_back(std::move(item));
      skip();
      if (i < s.size() && s[i] == ',') {
        ++i;
        continue;
      }
      if (i < s.size() && s[i] == ']') {
        ++i;
        return true;
      }
      return fail("an array is not closed");
    }
  }

  bool object(Json& out) {
    out.kind = Json::Kind::Object;
    ++i;
    skip();
    if (i < s.size() && s[i] == '}') {
      ++i;
      return true;
    }
    while (true) {
      skip();
      std::string key;
      if (!text(key)) return false;
      skip();
      if (i >= s.size() || s[i] != ':') return fail("a field name has no colon");
      ++i;
      Json item;
      if (!value(item)) return false;
      out.fields.emplace_back(std::move(key), std::move(item));
      skip();
      if (i < s.size() && s[i] == ',') {
        ++i;
        continue;
      }
      if (i < s.size() && s[i] == '}') {
        ++i;
        return true;
      }
      return fail("an object is not closed");
    }
  }

  bool value(Json& out) {
    skip();
    if (i >= s.size()) return fail("the JSON ends early");
    if (++depth > 64) return fail("the JSON is nested too deep");
    bool ok = false;
    char c = s[i];
    if (c == '{') {
      ok = object(out);
    } else if (c == '[') {
      ok = array(out);
    } else if (c == '"') {
      out.kind = Json::Kind::String;
      ok = text(out.text);
    } else if (c == 't') {
      ok = literal("true");
      out.kind = Json::Kind::Bool;
      out.boolean = true;
    } else if (c == 'f') {
      ok = literal("false");
      out.kind = Json::Kind::Bool;
      out.boolean = false;
    } else if (c == 'n') {
      ok = literal("null");
      out.kind = Json::Kind::Null;
    } else {
      ok = number(out);
    }
    --depth;
    return ok;
  }
};

}  // namespace

const Json* Json::find(const std::string& key) const {
  for (const auto& field : fields) {
    if (field.first == key) return &field.second;
  }
  return nullptr;
}

std::string Json::string(const std::string& key, const std::string& fallback) const {
  const Json* value = find(key);
  return value != nullptr && value->kind == Kind::String ? value->text : fallback;
}

double Json::numeric(const std::string& key, double fallback) const {
  const Json* value = find(key);
  return value != nullptr && value->kind == Kind::Number ? value->number : fallback;
}

bool Json::flag(const std::string& key, bool fallback) const {
  const Json* value = find(key);
  return value != nullptr && value->kind == Kind::Bool ? value->boolean : fallback;
}

bool parseJson(const std::string& input, Json& out, std::string& problem) {
  Reader reader{input, 0, 0, problem};
  if (input.size() >= 3 && static_cast<unsigned char>(input[0]) == 0xEF
      && static_cast<unsigned char>(input[1]) == 0xBB
      && static_cast<unsigned char>(input[2]) == 0xBF) {
    reader.i = 3;
  }
  Json value;
  if (!reader.value(value)) return false;
  reader.skip();
  if (reader.i != input.size()) return reader.fail("text follows the JSON value");
  out = std::move(value);
  return true;
}

std::string jsonQuote(const std::string& text) {
  std::string out = "\"";
  for (unsigned char c : text) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof buf, "\\u%04x", unsigned(c));
          out += buf;
        } else {
          out += char(c);
        }
    }
  }
  out += "\"";
  return out;
}

}  // namespace sakura
