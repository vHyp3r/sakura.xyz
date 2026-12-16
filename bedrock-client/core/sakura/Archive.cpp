#include "Archive.h"

#include <algorithm>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <vector>

namespace sakura {
namespace {

uint16_t u16(const unsigned char* p) {
  return static_cast<uint16_t>(p[0] | (p[1] << 8));
}

uint32_t u32(const unsigned char* p) {
  return static_cast<uint32_t>(p[0]) | (static_cast<uint32_t>(p[1]) << 8)
      | (static_cast<uint32_t>(p[2]) << 16) | (static_cast<uint32_t>(p[3]) << 24);
}

bool equalsIgnoreCase(const std::string& a, const char* b) {
  size_t n = 0;
  while (b[n] != '\0') ++n;
  if (a.size() != n) return false;
  for (size_t k = 0; k < n; ++k) {
    char x = a[k];
    char y = b[k];
    if (x >= 'A' && x <= 'Z') x = char(x - 'A' + 'a');
    if (y >= 'A' && y <= 'Z') y = char(y - 'A' + 'a');
    if (x != y) return false;
  }
  return true;
}

std::string notZip(const std::string& why) {
  return "The download cannot be read as a ZIP: " + why + ". The file was not installed.";
}

const char* const kNoManifest =
    "The download is not a Bedrock pack: it has no manifest.json at the top level."
    " The file was not installed.";

}  // namespace

std::string archiveProblem(const std::string& pathUtf8) {
  namespace fs = std::filesystem;
  std::error_code ec;
  fs::path path = fs::u8path(pathUtf8);
  const std::uintmax_t size = fs::file_size(path, ec);
  if (ec) return notZip("the file cannot be read");
  if (size < 22) return notZip("the file is too short to hold a ZIP index");

  std::ifstream in(path, std::ios::binary);
  if (!in) return notZip("the file cannot be opened");

  // The end-of-central-directory record sits in the last 65557 bytes, because
  // the ZIP comment can be up to 65535 bytes long.
  const long long sizeNum = static_cast<long long>(size);
  const long long tailLen = std::min<long long>(sizeNum, 65557);
  std::vector<unsigned char> tail(static_cast<size_t>(tailLen));
  in.seekg(static_cast<std::streamoff>(sizeNum - tailLen));
  if (!in.read(reinterpret_cast<char*>(tail.data()), static_cast<std::streamsize>(tail.size()))) {
    return notZip("the ZIP index cannot be read");
  }

  long long eocd = -1;
  for (long long pos = tailLen - 22; pos >= 0; --pos) {
    if (u32(&tail[static_cast<size_t>(pos)]) == 0x06054b50u) {
      const uint16_t comment = u16(&tail[static_cast<size_t>(pos) + 20]);
      if (pos + 22 + comment == tailLen) {
        eocd = pos;
        break;
      }
    }
  }
  if (eocd < 0) return notZip("there is no ZIP index at the end of the file");

  const unsigned char* record = &tail[static_cast<size_t>(eocd)];
  const uint16_t entries = u16(record + 10);
  const uint32_t cdSize = u32(record + 12);
  const uint32_t cdOffset = u32(record + 16);
  if (entries == 0xFFFFu || cdOffset == 0xFFFFFFFFu) {
    return notZip("the ZIP is too large to check here");
  }
  if (static_cast<unsigned long long>(cdOffset) + cdSize
      > static_cast<unsigned long long>(sizeNum)) {
    return notZip("the ZIP index points past the end of the file");
  }

  in.seekg(static_cast<std::streamoff>(cdOffset));
  std::vector<unsigned char> head(46);
  for (unsigned int k = 0; k < entries; ++k) {
    if (!in.read(reinterpret_cast<char*>(head.data()), 46)) {
      return notZip("the ZIP index is cut off");
    }
    if (u32(head.data()) != 0x02014b50u) return notZip("the ZIP index is damaged");
    const uint16_t nameLen = u16(&head[28]);
    const uint16_t extraLen = u16(&head[30]);
    const uint16_t commentLen = u16(&head[32]);
    std::string name(static_cast<size_t>(nameLen), '\0');
    if (nameLen > 0 && !in.read(name.data(), static_cast<std::streamsize>(nameLen))) {
      return notZip("a ZIP entry name is cut off");
    }
    // Only the top level counts: "pack/manifest.json" is inside a folder, where
    // the game does not read it either.
    if (equalsIgnoreCase(name, "manifest.json")) return "";
    in.seekg(static_cast<std::streamoff>(extraLen) + commentLen, std::ios::cur);
  }
  return kNoManifest;
}

}  // namespace sakura
