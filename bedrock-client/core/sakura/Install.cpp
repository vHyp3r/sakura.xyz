#include "Install.h"

#include <filesystem>
#include <fstream>
#include <system_error>
#include <vector>

#include "Archive.h"
#include "MoveFile.h"

namespace sakura {
namespace {

namespace fs = std::filesystem;

bool allowedChar(char c) {
  if (c >= 'a' && c <= 'z') return true;
  if (c >= '0' && c <= '9') return true;
  return c == '.' || c == '_' || c == ' ' || c == '-';
}

std::string trimEnds(const std::string& text) {
  auto cut = [](char c) { return c == ' ' || c == '.' || c == '-'; };
  size_t a = 0;
  size_t b = text.size();
  while (a < b && cut(text[a])) ++a;
  while (b > a && cut(text[b - 1])) --b;
  return text.substr(a, b - a);
}

void removeQuietly(const fs::path& path) {
  std::error_code ignore;
  fs::remove(path, ignore);
}

}  // namespace

std::string packFileName(const std::string& packName, const std::string& packId) {
  std::string clean;
  for (char raw : packName) {
    char c = raw;
    if (c >= 'A' && c <= 'Z') c = char(c - 'A' + 'a');
    if (!allowedChar(c)) c = '-';
    // Two dashes in a row say nothing, so keep one.
    if (c == '-' && !clean.empty() && clean.back() == '-') continue;
    clean += c;
  }
  clean = trimEnds(clean);
  if (clean.size() > 48) clean = trimEnds(clean.substr(0, 48));
  if (clean.empty()) clean = "sakura-pack";
  std::string suffix = packId.size() > 6 ? packId.substr(packId.size() - 6) : packId;
  return clean + "-" + suffix + ".mcpack";
}

InstallOutcome installFile(const std::string& downloadPath, const std::string& folderUtf8,
                           const std::string& packName, const std::string& packId) {
  InstallOutcome outcome;
  fs::path download = fs::u8path(downloadPath);
  const std::string problem = archiveProblem(downloadPath);
  if (!problem.empty()) {
    removeQuietly(download);
    outcome.problem = problem;
    return outcome;
  }

  fs::path folder = fs::u8path(folderUtf8);
  std::error_code ec;
  fs::create_directories(folder, ec);
  if (ec || !fs::is_directory(folder, ec)) {
    removeQuietly(download);
    outcome.problem = "Could not create the pack folder: " + folderUtf8 + ". " + ec.message();
    return outcome;
  }

  const std::string fileName = packFileName(packName, packId);
  fs::path destination = folder / fs::u8path(fileName);
  fs::path temp = folder / fs::u8path(".sakura-native-" + fileName + ".part");

  std::vector<char> buffer(64 * 1024);
  {
    std::ifstream in(download, std::ios::binary);
    std::ofstream out(temp, std::ios::binary | std::ios::trunc);
    if (!in || !out) {
      removeQuietly(temp);
      removeQuietly(download);
      outcome.problem = "Could not write the pack file: " + destination.u8string();
      return outcome;
    }
    while (true) {
      in.read(buffer.data(), static_cast<std::streamsize>(buffer.size()));
      const std::streamsize got = in.gcount();
      if (got <= 0) break;
      out.write(buffer.data(), got);
      if (!out) break;
    }
    out.flush();
    if (!in.eof() || !out) {
      out.close();
      removeQuietly(temp);
      removeQuietly(download);
      outcome.problem = "Could not write the pack file: " + destination.u8string()
          + ". The file was not installed.";
      return outcome;
    }
  }

  std::string why;
  if (!moveReplace(temp, destination, why)) {
    removeQuietly(temp);
    removeQuietly(download);
    outcome.problem = "Could not put the pack in place: " + destination.u8string() + " (" + why + ").";
    return outcome;
  }
  removeQuietly(download);
  outcome.ok = true;
  outcome.installedPath = destination.u8string();
  return outcome;
}

std::string removeOld(const std::string& oldPath, const std::string& newPath) {
  if (oldPath.empty()) return "";
  fs::path oldFile = fs::u8path(oldPath);
  std::error_code ec;
  if (!fs::exists(oldFile, ec)) return "";
  if (!newPath.empty()) {
    fs::path newFile = fs::u8path(newPath);
    if (fs::exists(newFile, ec)) {
      std::error_code compare;
      bool same = fs::equivalent(oldFile, newFile, compare);
      if (!compare && same) return "";
    }
  }
  fs::remove(oldFile, ec);
  if (ec) {
    return "Could not remove the old file: " + oldPath
        + ". Remove it by hand, or the game may load the same pack twice.";
  }
  return "Removed the old file: " + oldPath;
}

}  // namespace sakura
