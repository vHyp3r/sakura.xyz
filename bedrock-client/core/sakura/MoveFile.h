#pragma once

#include <filesystem>
#include <string>
#include <system_error>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#endif

namespace sakura {

// Moves from onto to and replaces to when it already exists. A rename on POSIX
// already replaces; on Windows MoveFileExW does it. Returns false with a reason
// when the move fails.
inline bool moveReplace(const std::filesystem::path& from, const std::filesystem::path& to,
                        std::string& problem) {
#ifdef _WIN32
  if (MoveFileExW(from.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) == 0) {
    problem = "the new file could not replace the old one";
    return false;
  }
  return true;
#else
  std::error_code ec;
  std::filesystem::rename(from, to, ec);
  if (ec) {
    problem = ec.message();
    return false;
  }
  return true;
#endif
}

}  // namespace sakura
