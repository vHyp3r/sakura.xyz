#ifdef _MSC_VER
#ifndef _CRT_SECURE_NO_WARNINGS
#define _CRT_SECURE_NO_WARNINGS
#endif
#endif

#include "Loader.h"

#include <algorithm>
#include <cstdlib>
#include <filesystem>

namespace sakura {
namespace {

namespace fs = std::filesystem;

}  // namespace

std::vector<VersionTarget> detectTargets(const std::string& appData,
                                         const std::string& localAppData) {
  std::vector<VersionTarget> out;
  auto add = [&out](const std::string& key, const std::string& label, const std::string& version,
                    const std::string& profile, const fs::path& folder) {
    VersionTarget target;
    target.key = key;
    target.label = label;
    target.version = version;
    target.profile = profile;
    target.folder = folder.u8string();
    std::error_code ec;
    target.exists = fs::is_directory(folder, ec);
    out.push_back(std::move(target));
  };

  if (!appData.empty()) {
    // The Bedrock launcher keeps one folder per user profile. Shared is the one
    // the game uses when no profile is signed in.
    fs::path users = fs::u8path(appData) / "Minecraft Bedrock" / "Users";
    std::error_code ec;
    std::vector<std::string> profiles;
    if (fs::is_directory(users, ec)) {
      for (const auto& item : fs::directory_iterator(users, ec)) {
        if (item.is_directory(ec)) profiles.push_back(item.path().filename().u8string());
      }
    }
    std::sort(profiles.begin(), profiles.end());
    std::stable_partition(profiles.begin(), profiles.end(),
        [](const std::string& name) { return name == "Shared"; });
    if (profiles.empty()) profiles.push_back("Shared");
    for (const std::string& profile : profiles) {
      fs::path folder = users / fs::u8path(profile) / "games" / "com.mojang" / "resource_packs";
      bool shared = profile == "Shared";
      add(shared ? "launcher-shared" : "launcher-" + profile,
          shared ? "Bedrock Launcher (Shared)" : "Bedrock Launcher (profile " + profile + ")",
          "launcher", profile, folder);
    }
  }

  if (!localAppData.empty()) {
    fs::path local = fs::u8path(localAppData);
    struct Package {
      const char* key;
      const char* label;
      const char* id;
    };
    const Package packages[] = {
        {"store", "Minecraft for Windows (Store)", "Microsoft.MinecraftUWP_8wekyb3d8bbwe"},
        {"preview", "Minecraft Preview", "Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe"},
    };
    std::error_code ec;
    for (const Package& package : packages) {
      fs::path state = local / "Packages" / package.id / "LocalState";
      if (!fs::is_directory(state, ec)) continue;
      add(package.key, package.label, package.key, "",
          state / "games" / "com.mojang" / "resource_packs");
    }
  }
  return out;
}

std::vector<VersionTarget> detectTargets() {
  // Windows stores the folder names in the user's code page, so read them wide
  // and convert to UTF-8. A user name outside ASCII (for example a name with an
  // accent) then still finds the right folder.
#ifdef _WIN32
  const wchar_t* appDataWide = _wgetenv(L"APPDATA");
  const wchar_t* localWide = _wgetenv(L"LOCALAPPDATA");
  std::string appData = appDataWide != nullptr && *appDataWide != 0
      ? fs::path(appDataWide).u8string() : "";
  std::string localAppData = localWide != nullptr && *localWide != 0
      ? fs::path(localWide).u8string() : "";
  return detectTargets(appData, localAppData);
#else
  const char* appData = std::getenv("APPDATA");
  const char* localAppData = std::getenv("LOCALAPPDATA");
  return detectTargets(appData != nullptr ? appData : "", localAppData != nullptr ? localAppData : "");
#endif
}

}  // namespace sakura
