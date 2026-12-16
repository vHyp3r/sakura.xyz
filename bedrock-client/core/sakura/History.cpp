#include "History.h"

#include <algorithm>
#include <filesystem>
#include <fstream>

#include "MoveFile.h"

namespace sakura {
namespace {

namespace fs = std::filesystem;

bool isSpace(char c) {
  return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\v' || c == '\f';
}

std::string trim(const std::string& text) {
  size_t a = 0;
  size_t b = text.size();
  while (a < b && isSpace(text[a])) ++a;
  while (b > a && isSpace(text[b - 1])) --b;
  return text.substr(a, b - a);
}

// Splits a line on runs of two or more whitespace characters, the way the Java
// client writes each field apart. A single space stays inside the field, so a
// pack name like "Pink Update" stays whole.
std::vector<std::string> splitFields(const std::string& line) {
  std::vector<std::string> parts;
  size_t start = 0;
  size_t i = 0;
  const size_t n = line.size();
  while (i < n) {
    if (!isSpace(line[i])) {
      ++i;
      continue;
    }
    size_t runStart = i;
    while (i < n && isSpace(line[i])) ++i;
    if (i - runStart >= 2) {
      parts.push_back(line.substr(start, runStart - start));
      start = i;
    }
  }
  parts.push_back(line.substr(start));
  return parts;
}

bool looksLikeTime(const std::string& text) {
  if (text.size() < 19) return false;
  return text[4] == '-' && text[7] == '-' && text[10] == 'T' && text[13] == ':' && text[16] == ':';
}

bool isTarget(const std::string& text) {
  return text == "bedrock" || text == "java" || text == "android" || text == "ios";
}

}  // namespace

std::string installLine(const Install& entry) {
  return entry.time + "  " + entry.target + "  " + entry.file + "  " + entry.packName + "  "
      + entry.packId + "  " + entry.source;
}

bool parseInstallLine(const std::string& line, Install& out) {
  std::vector<std::string> parts = splitFields(trim(line));
  if (parts.size() < 5) return false;
  Install entry;
  entry.raw = line;
  entry.time = trim(parts[0]);
  if (!looksLikeTime(entry.time)) return false;
  entry.target = trim(parts[1]);
  if (!isTarget(entry.target)) return false;
  entry.file = trim(parts[2]);
  if (entry.file.empty()) return false;
  size_t nameEnd = parts.size();
  if (parts.size() >= 6) {
    entry.packId = trim(parts[parts.size() - 2]);
    entry.source = trim(parts[parts.size() - 1]);
    nameEnd = parts.size() - 2;
  }
  std::string name;
  for (size_t k = 3; k < nameEnd; ++k) {
    if (!name.empty()) name += "  ";
    name += parts[k];
  }
  entry.packName = trim(name);
  out = entry;
  return true;
}

std::vector<Install> readHistory(const std::string& fileUtf8) {
  std::vector<Install> entries;
  std::ifstream in(fs::u8path(fileUtf8), std::ios::binary);
  if (!in) return entries;
  std::string line;
  while (std::getline(in, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    Install entry;
    if (parseInstallLine(line, entry)) entries.push_back(entry);
  }
  std::stable_sort(entries.begin(), entries.end(),
      [](const Install& a, const Install& b) { return a.time > b.time; });
  return entries;
}

bool appendInstall(const std::string& fileUtf8, const Install& entry, std::string& problem) {
  fs::path file = fs::u8path(fileUtf8);
  std::error_code ec;
  if (file.has_parent_path()) fs::create_directories(file.parent_path(), ec);
  std::ofstream out(file, std::ios::binary | std::ios::app);
  if (!out) {
    problem = "Cannot write the install history: " + fileUtf8;
    return false;
  }
  out << installLine(entry) << "\n";
  out.flush();
  if (!out) {
    problem = "Cannot write the install history: " + fileUtf8;
    return false;
  }
  return true;
}

bool replaceInstall(const std::string& fileUtf8, const std::string& oldRaw, const Install& entry,
                    std::string& problem) {
  fs::path file = fs::u8path(fileUtf8);
  std::vector<std::string> kept;
  {
    std::ifstream in(file, std::ios::binary);
    std::string line;
    bool dropped = false;
    while (in && std::getline(in, line)) {
      if (!line.empty() && line.back() == '\r') line.pop_back();
      if (!dropped && line == oldRaw) {
        dropped = true;
        continue;
      }
      kept.push_back(line);
    }
  }
  kept.push_back(installLine(entry));

  std::string text;
  for (const std::string& line : kept) {
    text += line;
    text += "\n";
  }

  fs::path folder = file.has_parent_path() ? file.parent_path() : fs::path(".");
  std::error_code ec;
  fs::create_directories(folder, ec);
  if (ec) {
    problem = "Cannot write the install history: " + folder.u8string() + " (" + ec.message() + ")";
    return false;
  }
  fs::path temp = folder / fs::u8path(file.filename().u8string() + ".tmp");
  {
    std::ofstream out(temp, std::ios::binary | std::ios::trunc);
    if (!out) {
      problem = "Cannot write the install history: " + temp.u8string();
      return false;
    }
    out.write(text.data(), static_cast<std::streamsize>(text.size()));
    out.flush();
    if (!out) {
      std::error_code ignore;
      fs::remove(temp, ignore);
      problem = "Cannot write the install history: the temp file could not be written.";
      return false;
    }
  }
  std::string why;
  if (!moveReplace(temp, file, why)) {
    std::error_code ignore;
    fs::remove(temp, ignore);
    problem = "Cannot write the install history: " + why;
    return false;
  }
  return true;
}

}  // namespace sakura
