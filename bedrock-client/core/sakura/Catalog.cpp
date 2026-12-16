#include "Catalog.h"

#include <cmath>

#include "Json.h"

namespace sakura {
namespace {

Pack packFrom(const Json& row) {
  Pack pack;
  pack.id = row.string("id");
  if (pack.id.empty()) pack.id = row.string("_id");
  pack.name = row.string("name");
  pack.description = row.string("description");
  pack.resolution = row.string("resolution");
  pack.category = row.string("category");
  pack.uploader = row.string("uploader");
  pack.updatedAt = row.string("updatedAt");
  pack.fileSize = static_cast<long long>(std::llround(row.numeric("fileSize")));
  pack.downloads = static_cast<long long>(std::llround(row.numeric("downloads")));
  pack.hasJavaFile = row.flag("hasJavaFile");
  return pack;
}

}  // namespace

bool parseCatalog(const std::string& json, std::vector<Pack>& out, std::string& problem) {
  Json root;
  if (!parseJson(json, root, problem)) {
    problem = "The catalog answer is not JSON: " + problem;
    return false;
  }
  if (root.kind != Json::Kind::Object) {
    problem = "The catalog answer is not a JSON object.";
    return false;
  }
  out.clear();
  const Json* list = root.find("packs");
  if (list != nullptr && list->kind == Json::Kind::Array) {
    for (const Json& row : list->items) {
      if (row.kind == Json::Kind::Object) out.push_back(packFrom(row));
    }
    return true;
  }
  const Json* one = root.find("pack");
  if (one != nullptr && one->kind == Json::Kind::Object) {
    out.push_back(packFrom(*one));
    return true;
  }
  problem = "The catalog answer has no pack list.";
  return false;
}

}  // namespace sakura
