#include "sakura_core.h"

#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "sakura/Catalog.h"
#include "sakura/History.h"
#include "sakura/Install.h"
#include "sakura/Json.h"
#include "sakura/Loader.h"
#include "sakura/Updates.h"

namespace {

std::string text(const char* value) {
  return value == nullptr ? std::string() : std::string(value);
}

char* copyOut(const std::string& value) {
  char* out = static_cast<char*>(std::malloc(value.size() + 1));
  if (out == nullptr) return nullptr;
  std::memcpy(out, value.data(), value.size());
  out[value.size()] = '\0';
  return out;
}

std::string okTrue() {
  return "{\"ok\":true}";
}

std::string okFalse(const std::string& problem) {
  return "{\"ok\":false,\"problem\":" + sakura::jsonQuote(problem) + "}";
}

}  // namespace

extern "C" {

char* sakura_parse_catalog(const char* json) {
  std::vector<sakura::Pack> packs;
  std::string problem;
  if (!sakura::parseCatalog(text(json), packs, problem)) {
    return copyOut("{\"problem\":" + sakura::jsonQuote(problem) + "}");
  }
  std::string out = "{\"packs\":[";
  for (size_t i = 0; i < packs.size(); ++i) {
    const sakura::Pack& pack = packs[i];
    if (i > 0) out += ",";
    out += "{\"id\":" + sakura::jsonQuote(pack.id)
        + ",\"name\":" + sakura::jsonQuote(pack.name)
        + ",\"description\":" + sakura::jsonQuote(pack.description)
        + ",\"resolution\":" + sakura::jsonQuote(pack.resolution)
        + ",\"category\":" + sakura::jsonQuote(pack.category)
        + ",\"uploader\":" + sakura::jsonQuote(pack.uploader)
        + ",\"fileSize\":" + std::to_string(pack.fileSize)
        + ",\"downloads\":" + std::to_string(pack.downloads)
        + ",\"hasJavaFile\":" + (pack.hasJavaFile ? "true" : "false")
        + ",\"updatedAt\":" + sakura::jsonQuote(pack.updatedAt) + "}";
  }
  out += "]}";
  return copyOut(out);
}

char* sakura_install(const char* downloadPath, const char* folder, const char* packName,
                     const char* packId) {
  sakura::InstallOutcome result = sakura::installFile(text(downloadPath), text(folder),
                                                      text(packName), text(packId));
  if (!result.ok) return copyOut(okFalse(result.problem));
  return copyOut("{\"ok\":true,\"path\":" + sakura::jsonQuote(result.installedPath) + "}");
}

char* sakura_history_read(const char* historyFile) {
  std::vector<sakura::Install> entries = sakura::readHistory(text(historyFile));
  std::string out = "{\"installs\":[";
  for (size_t i = 0; i < entries.size(); ++i) {
    const sakura::Install& entry = entries[i];
    if (i > 0) out += ",";
    out += "{\"time\":" + sakura::jsonQuote(entry.time)
        + ",\"target\":" + sakura::jsonQuote(entry.target)
        + ",\"file\":" + sakura::jsonQuote(entry.file)
        + ",\"packName\":" + sakura::jsonQuote(entry.packName)
        + ",\"packId\":" + sakura::jsonQuote(entry.packId)
        + ",\"source\":" + sakura::jsonQuote(entry.source)
        + ",\"raw\":" + sakura::jsonQuote(entry.raw) + "}";
  }
  out += "]}";
  return copyOut(out);
}

char* sakura_history_add(const char* historyFile, const char* when, const char* file,
                         const char* packName, const char* packId, const char* source) {
  sakura::Install entry;
  entry.time = text(when);
  entry.target = "bedrock";
  entry.file = text(file);
  entry.packName = text(packName);
  entry.packId = text(packId);
  entry.source = text(source);
  std::string problem;
  if (!sakura::appendInstall(text(historyFile), entry, problem)) return copyOut(okFalse(problem));
  return copyOut(okTrue());
}

char* sakura_history_replace(const char* historyFile, const char* oldRaw, const char* when,
                             const char* file, const char* packName, const char* packId,
                             const char* source) {
  sakura::Install entry;
  entry.time = text(when);
  entry.target = "bedrock";
  entry.file = text(file);
  entry.packName = text(packName);
  entry.packId = text(packId);
  entry.source = text(source);
  std::string problem;
  if (!sakura::replaceInstall(text(historyFile), text(oldRaw), entry, problem)) {
    return copyOut(okFalse(problem));
  }
  return copyOut(okTrue());
}

char* sakura_remove_old(const char* oldPath, const char* newPath) {
  std::string note = sakura::removeOld(text(oldPath), text(newPath));
  return copyOut("{\"note\":" + sakura::jsonQuote(note) + "}");
}

int sakura_update_state(const char* installedTime, const char* packId, const char* updatedAt,
                        int listed) {
  return sakura::updateState(text(installedTime), text(packId), text(updatedAt), listed != 0);
}

char* sakura_detect_targets(void) {
  std::vector<sakura::VersionTarget> targets = sakura::detectTargets();
  std::string out = "{\"targets\":[";
  for (size_t i = 0; i < targets.size(); ++i) {
    const sakura::VersionTarget& target = targets[i];
    if (i > 0) out += ",";
    out += "{\"key\":" + sakura::jsonQuote(target.key)
        + ",\"label\":" + sakura::jsonQuote(target.label)
        + ",\"version\":" + sakura::jsonQuote(target.version)
        + ",\"profile\":" + sakura::jsonQuote(target.profile)
        + ",\"folder\":" + sakura::jsonQuote(target.folder)
        + ",\"exists\":" + (target.exists ? "true" : "false") + "}";
  }
  out += "]}";
  return copyOut(out);
}

void sakura_free(char* text) {
  std::free(text);
}

}  // extern "C"
