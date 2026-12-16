#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

#ifdef _WIN32
#include <process.h>
#else
#include <unistd.h>
#endif

#include "sakura/Archive.h"
#include "sakura/Catalog.h"
#include "sakura/History.h"
#include "sakura/Install.h"
#include "sakura/Loader.h"
#include "sakura/Updates.h"
#include "sakura_core.h"

namespace fs = std::filesystem;

static long processId() {
#ifdef _WIN32
  return static_cast<long>(_getpid());
#else
  return static_cast<long>(getpid());
#endif
}

static int passed = 0;
static int failed = 0;

static void check(bool ok, const std::string& name, const std::string& detail = "") {
  if (ok) {
    ++passed;
    std::cout << "ok   " << name << "\n";
  } else {
    ++failed;
    std::cout << "FAIL " << name;
    if (!detail.empty()) std::cout << ": " << detail;
    std::cout << "\n";
  }
}

static void append16(std::string& out, uint16_t value) {
  out += char(value & 0xFF);
  out += char((value >> 8) & 0xFF);
}

static void append32(std::string& out, uint32_t value) {
  out += char(value & 0xFF);
  out += char((value >> 8) & 0xFF);
  out += char((value >> 16) & 0xFF);
  out += char((value >> 24) & 0xFF);
}

// A small ZIP writer: stored entries only, which is enough for the archive check.
static void writeZip(const fs::path& file, const std::vector<std::string>& names) {
  struct Entry {
    std::string name;
    uint32_t offset;
    uint32_t size;
  };
  std::string data;
  std::vector<Entry> entries;
  for (const std::string& name : names) {
    Entry entry{name, static_cast<uint32_t>(data.size()), 2};
    data += "PK\x03\x04";
    append16(data, 20);  // version needed
    append16(data, 0);   // flags
    append16(data, 0);   // method: stored
    append16(data, 0);   // time
    append16(data, 0);   // date
    append32(data, 0);   // crc, not read by the check
    append32(data, entry.size);
    append32(data, entry.size);
    append16(data, static_cast<uint16_t>(name.size()));
    append16(data, 0);   // extra length
    data += name;
    data += "{}";
    entries.push_back(entry);
  }
  const uint32_t cdStart = static_cast<uint32_t>(data.size());
  for (const Entry& entry : entries) {
    data += "PK\x01\x02";
    append16(data, 20);  // made by
    append16(data, 20);  // needed
    append16(data, 0);   // flags
    append16(data, 0);   // method
    append16(data, 0);   // time
    append16(data, 0);   // date
    append32(data, 0);   // crc
    append32(data, entry.size);
    append32(data, entry.size);
    append16(data, static_cast<uint16_t>(entry.name.size()));
    append16(data, 0);   // extra
    append16(data, 0);   // comment
    append16(data, 0);   // disk
    append16(data, 0);   // internal attributes
    append32(data, 0);   // external attributes
    append32(data, entry.offset);
    data += entry.name;
  }
  const uint32_t cdSize = static_cast<uint32_t>(data.size()) - cdStart;
  data += "PK\x05\x06";
  append16(data, 0);  // this disk
  append16(data, 0);  // disk with the index
  append16(data, static_cast<uint16_t>(entries.size()));
  append16(data, static_cast<uint16_t>(entries.size()));
  append32(data, cdSize);
  append32(data, cdStart);
  append16(data, 0);  // comment length
  std::ofstream out(file, std::ios::binary);
  out.write(data.data(), static_cast<std::streamsize>(data.size()));
}

static void writeText(const fs::path& file, const std::string& text) {
  std::ofstream out(file, std::ios::binary);
  out.write(text.data(), static_cast<std::streamsize>(text.size()));
}

static bool contains(const std::string& text, const std::string& part) {
  return text.find(part) != std::string::npos;
}

static const char* kCatalogJson = R"({
  "packs": [
    {"id": "abc123456789", "name": "Pink Pack", "description": "Soft pink UI",
     "resolution": "32x", "category": "UI", "uploader": "Hana",
     "fileSize": 2048, "downloads": 17, "hasJavaFile": true,
     "updatedAt": "2026-12-01T10:00:00.000Z"},
    {"id": "bed987654321", "name": "A \"quoted\" pack", "description": "Rain",
     "resolution": "", "category": "Sky", "uploader": "Aoi",
     "fileSize": 0, "downloads": 0, "hasJavaFile": false,
     "updatedAt": null}
  ]
})";

int main() {
  fs::path root = fs::temp_directory_path() / ("sakura-core-test-" + std::to_string(processId()));
  std::error_code ec;
  fs::remove_all(root, ec);
  fs::create_directories(root);

  // ---- catalog ----
  {
    std::vector<sakura::Pack> packs;
    std::string problem;
    bool ok = sakura::parseCatalog(kCatalogJson, packs, problem);
    check(ok && packs.size() == 2 && packs[0].name == "Pink Pack" && packs[0].id == "abc123456789"
              && packs[0].fileSize == 2048 && packs[0].hasJavaFile && packs[0].updatedAt.size() > 10
              && packs[1].name == "A \"quoted\" pack" && !packs[1].hasJavaFile && packs[1].updatedAt.empty(),
          "catalog list parses names, sizes and the update time", problem);

    std::string oneJson = R"({"pack": {"id": "id42", "name": "One", "fileSize": 10, "updatedAt": "2026-01-02T03:04:05Z"}})";
    std::vector<sakura::Pack> one;
    std::string oneProblem;
    bool oneOk = sakura::parseCatalog(oneJson, one, oneProblem);
    check(oneOk && one.size() == 1 && one[0].id == "id42" && one[0].updatedAt == "2026-01-02T03:04:05Z",
          "catalog by-id answer parses one pack", oneProblem);

    std::vector<sakura::Pack> bad;
    std::string badProblem;
    bool badOk = sakura::parseCatalog("{not json", bad, badProblem);
    check(!badOk && contains(badProblem, "not JSON"),
          "a catalog answer that is not JSON gives a problem", badProblem);
  }

  // ---- archive check ----
  {
    fs::path good = root / "good.mcpack";
    writeZip(good, {"manifest.json", "textures/terrain.png"});
    std::string problem = sakura::archiveProblem(good.u8string());
    check(problem.empty(), "a Bedrock pack with manifest.json passes the archive check", problem);

    fs::path nested = root / "nested.mcpack";
    writeZip(nested, {"my pack/manifest.json"});
    std::string nestedProblem = sakura::archiveProblem(nested.u8string());
    check(contains(nestedProblem, "has no manifest.json at the top level"),
          "manifest.json inside a folder is refused", nestedProblem);

    fs::path noMeta = root / "nometa.mcpack";
    writeZip(noMeta, {"textures/terrain.png"});
    std::string noMetaProblem = sakura::archiveProblem(noMeta.u8string());
    check(contains(noMetaProblem, "not a Bedrock pack"), "an archive with no manifest.json is refused",
          noMetaProblem);

    fs::path plain = root / "plain.mcpack";
    writeText(plain, "this is not a zip file at all, just some text");
    std::string plainProblem = sakura::archiveProblem(plain.u8string());
    check(contains(plainProblem, "cannot be read as a ZIP"), "a file that is not a ZIP is refused",
          plainProblem);

    fs::path empty = root / "empty.mcpack";
    writeText(empty, "");
    std::string emptyProblem = sakura::archiveProblem(empty.u8string());
    check(contains(emptyProblem, "cannot be read as a ZIP"), "an empty file is refused", emptyProblem);
  }

  // ---- file name ----
  {
    std::string name = sakura::packFileName("Pink Updates!! 32x", "abcdef123456");
    check(contains(name, "-123456.mcpack") && !contains(name, "!!") && name.find("..") == std::string::npos
              && name.find('/') == std::string::npos,
          "the pack file name is safe and ends with the pack id", name);
    std::string fallback = sakura::packFileName("", "abcdef123456");
    check(fallback == "sakura-pack-123456.mcpack", "an empty pack name still gives a file name", fallback);
  }

  // ---- install ----
  {
    fs::path folder = root / "packs";
    fs::path download = root / "download.mcpack";
    writeZip(download, {"manifest.json"});
    sakura::InstallOutcome result = sakura::installFile(download.u8string(), folder.u8string(), "Pink Pack", "abcdef123456");
    check(result.ok && fs::exists(fs::u8path(result.installedPath)) && !fs::exists(download)
              && fs::u8path(result.installedPath).filename() == "pink pack-123456.mcpack",
          "install puts the pack in the folder under a safe name and removes the download",
          result.problem + " " + result.installedPath);

    fs::path badFolder = root / "badpacks";
    fs::path badDownload = root / "bad.mcpack";
    writeZip(badDownload, {"textures/terrain.png"});
    sakura::InstallOutcome bad = sakura::installFile(badDownload.u8string(), badFolder.u8string(), "Bad", "bad1");
    bool folderEmpty = !fs::exists(badFolder) || fs::is_empty(badFolder);
    check(!bad.ok && contains(bad.problem, "not a Bedrock pack") && folderEmpty && !fs::exists(badDownload),
          "install refuses a file that is not a Bedrock pack and leaves nothing behind", bad.problem);
  }

  // ---- history ----
  {
    fs::path home = root / "home";
    fs::path historyFile = home / "installed.txt";
    sakura::Install first{"2026-12-10T10:00:00Z", "bedrock", "/packs/old-111111.mcpack", "Old Pack", "111111abc", "https://sakura.xyz", ""};
    sakura::Install second{"2026-12-12T10:00:00Z", "bedrock", "/packs/new-222222.mcpack", "New Pack", "222222abc", "https://sakura.xyz", ""};
    std::string problem;
    bool ok = sakura::appendInstall(historyFile.u8string(), first, problem)
        && sakura::appendInstall(historyFile.u8string(), second, problem);
    std::vector<sakura::Install> entries = sakura::readHistory(historyFile.u8string());
    check(ok && entries.size() == 2 && entries[0].packName == "New Pack" && entries[1].packName == "Old Pack",
          "history adds two lines and reads the newest first", problem);

    sakura::Install moved{"2026-12-16T12:00:00Z", "bedrock", "/packs/old-333333.mcpack", "Old Pack", "111111abc", "https://sakura.xyz", ""};
    bool replaced = sakura::replaceInstall(historyFile.u8string(), entries[1].raw, moved, problem);
    std::vector<sakura::Install> after = sakura::readHistory(historyFile.u8string());
    check(replaced && after.size() == 2 && after[0].file == "/packs/old-333333.mcpack"
              && after[0].time == "2026-12-16T12:00:00Z" && after[1].packName == "New Pack"
              && !fs::exists(fs::u8path(historyFile.u8string() + ".tmp")),
          "replace keeps one line for the pack, points it at the new file and leaves no temp file",
          problem);

    // A directory in place of the history file makes the move fail; the old
    // file must be untouched and the temp file removed.
    fs::path blocked = root / "blocked";
    fs::create_directories(blocked);
    std::string blockedProblem;
    bool blockedOk = sakura::replaceInstall(blocked.u8string(), entries[0].raw, moved, blockedProblem);
    check(!blockedOk && !blockedProblem.empty() && fs::is_directory(blocked)
              && !fs::exists(fs::u8path(blocked.u8string() + ".tmp")),
          "a failed history rewrite leaves the old file and removes the temp file", blockedProblem);
  }

  // ---- remove the old file after an update ----
  {
    fs::path oldFile = root / "old.mcpack";
    fs::path newFile = root / "new.mcpack";
    writeText(oldFile, "old");
    writeText(newFile, "new");
    std::string note = sakura::removeOld(oldFile.u8string(), newFile.u8string());
    check(!fs::exists(oldFile) && fs::exists(newFile) && contains(note, "Removed the old file"),
          "an update removes the old file and keeps the new one", note);
    std::string same = sakura::removeOld(newFile.u8string(), newFile.u8string());
    check(fs::exists(newFile) && same.empty(), "the new file is never removed", same);
  }

  // ---- update state ----
  {
    check(sakura::updateState("2026-12-01T10:00:00Z", "abc", "2026-12-05T10:00:00.000Z", true) == 1,
          "an install older than the catalog is a newer file");
    check(sakura::updateState("2026-12-09T10:00:00Z", "abc", "2026-12-05T10:00:00.000Z", true) == 0,
          "an install newer than the catalog is current");
    check(sakura::updateState("2026-12-09T10:00:00Z", "abc", "", false) == 2,
          "a pack the catalog has no record of is not listed");
    check(sakura::updateState("2026-12-09T10:00:00Z", "", "", false) == 2,
          "an old history line without a pack id is not listed");
    check(sakura::updateState("2026-12-09T10:00:00Z", "abc", "", true) == 3,
          "a catalog row without a date is unknown");
  }

  // ---- version loader ----
  {
    fs::path appData = root / "AppData";
    fs::path localAppData = root / "LocalAppData";
    fs::create_directories(appData / "Minecraft Bedrock/Users/Shared/games/com.mojang/resource_packs");
    fs::create_directories(appData / "Minecraft Bedrock/Users/abc123/games/com.mojang/resource_packs");
    fs::create_directories(localAppData / "Packages/Microsoft.MinecraftUWP_8wekyb3d8bbwe/LocalState/games/com.mojang/resource_packs");

    std::vector<sakura::VersionTarget> targets = sakura::detectTargets(appData.u8string(), localAppData.u8string());
    bool sharedFirst = targets.size() >= 3 && targets[0].key == "launcher-shared" && targets[0].version == "launcher"
        && targets[0].exists && targets[0].profile == "Shared";
    bool profile = targets.size() >= 3 && targets[1].key == "launcher-abc123" && targets[1].exists;
    bool store = targets.size() >= 3 && targets[2].key == "store" && targets[2].exists
        && targets[2].version == "store";
    bool noPreview = true;
    for (const sakura::VersionTarget& target : targets) {
      if (target.key == "preview") noPreview = false;
    }
    check(sharedFirst && profile && store && noPreview,
          "the loader finds the launcher profiles (Shared first), the Store version and no missing Preview");

    fs::path emptyApp = root / "NoBedrock";
    fs::create_directories(emptyApp);
    std::vector<sakura::VersionTarget> none = sakura::detectTargets(emptyApp.u8string(), emptyApp.u8string());
    check(none.size() == 1 && none[0].key == "launcher-shared" && !none[0].exists,
          "a PC with no Bedrock folder still gets the default launcher folder");
  }

  // ---- C interface used by the .NET window ----
  {
    char* json = sakura_parse_catalog(kCatalogJson);
    std::string text = json != nullptr ? json : "";
    bool ok = json != nullptr && contains(text, "\"name\":\"Pink Pack\"")
        && contains(text, "\"name\":\"A \\\"quoted\\\" pack\"")
        && contains(text, "\"fileSize\":2048") && contains(text, "\"hasJavaFile\":true");
    if (json != nullptr) sakura_free(json);
    check(ok, "the C interface hands the catalog back as JSON with quotes kept", text);

    fs::path folder = root / "capi-packs";
    fs::path download = root / "capi.mcpack";
    writeZip(download, {"manifest.json"});
    char* installed = sakura_install(download.u8string().c_str(), folder.u8string().c_str(), "C API Pack", "cafe123456");
    std::string result = installed != nullptr ? installed : "";
    bool installOk = installed != nullptr && contains(result, "\"ok\":true")
        && contains(result, "c api pack-123456.mcpack");
    if (installed != nullptr) sakura_free(installed);
    check(installOk, "the C interface installs a pack and names the file", result);

    char* targets = sakura_detect_targets();
    std::string targetText = targets != nullptr ? targets : "";
    if (targets != nullptr) sakura_free(targets);
    check(contains(targetText, "\"targets\":["), "the C interface lists the Bedrock folders", targetText);
  }

  fs::remove_all(root, ec);
  std::cout << "\n" << passed << " passed, " << failed << " failed.\n";
  return failed == 0 ? 0 : 1;
}
