#pragma once

#include <string>
#include <vector>

namespace sakura {

// One texture pack from the sakura.xyz catalog.
struct Pack {
  std::string id;
  std::string name;
  std::string description;
  std::string resolution;
  std::string category;
  std::string uploader;
  std::string updatedAt;
  long long fileSize = 0;
  long long downloads = 0;
  bool hasJavaFile = false;
};

// Reads the catalog's list answer ({"packs": [...]}) or its by-id answer
// ({"pack": {...}}). On failure, problem says why.
bool parseCatalog(const std::string& json, std::vector<Pack>& out, std::string& problem);

}  // namespace sakura
