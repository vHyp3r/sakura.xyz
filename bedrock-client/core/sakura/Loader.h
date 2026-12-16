#pragma once

#include <string>
#include <vector>

namespace sakura {

// One Windows Bedrock version on this PC and the folder it reads packs from.
// version is "launcher", "store" or "preview"; profile is "Shared", a user id,
// or "" when the game keeps one folder for all users.
struct VersionTarget {
  std::string key;
  std::string label;
  std::string version;
  std::string profile;
  std::string folder;
  bool exists = false;
};

// The loader for each Bedrock version on Windows. It reads the folders the game
// itself uses. It never opens, starts or changes the game.
// The env values are passed in so the tests can use a fake folder tree.
std::vector<VersionTarget> detectTargets(const std::string& appData,
                                         const std::string& localAppData);
std::vector<VersionTarget> detectTargets();

}  // namespace sakura
