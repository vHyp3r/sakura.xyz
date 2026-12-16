#pragma once

#include <string>
#include <utility>
#include <vector>

namespace sakura {

// A small JSON value, enough for the catalog answer. The client has no
// third-party libraries, so it reads JSON itself.
struct Json {
  enum class Kind { Null, Bool, Number, String, Array, Object };
  Kind kind = Kind::Null;
  bool boolean = false;
  double number = 0;
  std::string text;
  std::vector<Json> items;
  std::vector<std::pair<std::string, Json>> fields;

  const Json* find(const std::string& key) const;
  std::string string(const std::string& key, const std::string& fallback = "") const;
  double numeric(const std::string& key, double fallback = 0) const;
  bool flag(const std::string& key, bool fallback = false) const;
};

// Reads one JSON value. On failure, problem says what was wrong.
bool parseJson(const std::string& input, Json& out, std::string& problem);

// Quotes text as a JSON string, so the C layer can hand text back to .NET.
std::string jsonQuote(const std::string& text);

}  // namespace sakura
