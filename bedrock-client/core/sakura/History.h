#pragma once

#include <string>
#include <vector>

namespace sakura {

// One line of installed.txt: time, target, file, pack name, pack id and the
// catalog that served it, separated by two spaces. The format is the one the
// Java client writes, so both clients read one history.
struct Install {
  std::string time;
  std::string target;
  std::string file;
  std::string packName;
  std::string packId;
  std::string source;
  std::string raw;  // the exact line it came from, so an update can replace it
};

// Newest first. A missing file is an empty history, not an error.
std::vector<Install> readHistory(const std::string& fileUtf8);

// Adds one line. Returns false with a reason when the file cannot be written.
bool appendInstall(const std::string& fileUtf8, const Install& entry, std::string& problem);

// Drops the line equal to oldRaw and adds the new entry. The whole list goes to
// a temp file beside the history and is moved into place, so a failure leaves
// the old history exactly as it was.
bool replaceInstall(const std::string& fileUtf8, const std::string& oldRaw, const Install& entry,
                    std::string& problem);

std::string installLine(const Install& entry);
bool parseInstallLine(const std::string& line, Install& out);

}  // namespace sakura
