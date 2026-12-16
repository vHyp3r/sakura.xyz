#pragma once

#include <string>

namespace sakura {

struct InstallOutcome {
  bool ok = false;
  std::string installedPath;
  std::string problem;
};

// The file name holds only characters that every file system accepts.
std::string packFileName(const std::string& packName, const std::string& packId);

// Checks the download is a Bedrock pack, then copies it into the folder under a
// name built from the pack name and id. An update lands on the same name, so it
// replaces the old file. The download file is removed, whether the install
// works or not, because it is only the client's temp file.
InstallOutcome installFile(const std::string& downloadPath, const std::string& folderUtf8,
                           const std::string& packName, const std::string& packId);

// Removes the file an update replaced, now that the new file is in place. It
// never removes the new file. Returns a line for the log, or "" when there was
// no old file.
std::string removeOld(const std::string& oldPath, const std::string& newPath);

}  // namespace sakura
