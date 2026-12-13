package xyz.sakura.hook;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** The places a texture pack can be installed, and where each game keeps them. */
public enum Targets {
  JAVA("java", "Minecraft: Java Edition", ".zip"),
  BEDROCK_WINDOWS("bedrock", "Minecraft: Bedrock (Windows)", ".mcpack"),
  BEDROCK_ANDROID("android", "Minecraft: Bedrock (Android)", ".mcpack"),
  BEDROCK_IOS("ios", "Minecraft: Bedrock (iOS)", ".mcpack");

  public final String key;
  public final String label;
  public final String extension;

  Targets(String key, String label, String extension) {
    this.key = key;
    this.label = label;
    this.extension = extension;
  }

  public boolean isJava() {
    return this == JAVA;
  }

  public static Targets fromKey(String key) {
    if (key == null) return JAVA;
    String clean = key.trim().toLowerCase(Locale.ROOT);
    for (Targets target : values()) {
      if (target.key.equals(clean) || target.name().equalsIgnoreCase(clean)) return target;
    }
    throw new IllegalArgumentException("Unknown target '" + key + "'. Use java, bedrock, android or ios.");
  }

  public static String keys() {
    StringBuilder out = new StringBuilder();
    for (Targets target : values()) {
      if (out.length() > 0) out.append(", ");
      out.append(target.key);
    }
    return out.toString();
  }

  /** The folder the game reads packs from on a desktop, or null when it is not reachable. */
  public Path defaultDir() {
    String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
    Path home = Paths.get(System.getProperty("user.home", "."));
    switch (this) {
      case JAVA:
        if (os.contains("win")) {
          String appData = System.getenv("APPDATA");
          if (appData != null && !appData.isBlank()) {
            return Paths.get(appData, ".minecraft", "resourcepacks");
          }
        }
        if (os.contains("mac")) {
          return home.resolve("Library/Application Support/minecraft/resourcepacks");
        }
        return home.resolve(".minecraft/resourcepacks");
      case BEDROCK_WINDOWS:
        return windowsBedrock();
      case BEDROCK_ANDROID:
        return Paths.get("/storage/emulated/0/Android/data/com.mojang.minecraftpe/files/games/com.mojang/resource_packs");
      case BEDROCK_IOS:
        return null;
      default:
        return null;
    }
  }

  private static Path windowsBedrock() {
    String appData = System.getenv("APPDATA");
    List<Path> candidates = new ArrayList<>();
    if (appData != null && !appData.isBlank()) {
      Path appDataPath = Paths.get(appData);
      candidates.add(appDataPath.resolve("Minecraft Bedrock/Users/Shared/games/com.mojang/resource_packs"));
      candidates.add(appDataPath.getParent() == null
          ? null
          : appDataPath.getParent().resolve("Local/Packages/Microsoft.MinecraftUWP_8wekyb3d8bbwe/LocalState/games/com.mojang/resource_packs"));
    }
    for (Path candidate : candidates) {
      if (candidate != null && Files.isDirectory(candidate)) return candidate;
    }
    return candidates.isEmpty() ? null : candidates.get(0);
  }

  /** A short note telling the user where the pack goes when this machine cannot write it. */
  public String note() {
    switch (this) {
      case BEDROCK_ANDROID:
        return "Android is a separate device. Use the site on the phone, or copy the .mcpack to "
            + "/storage/emulated/0/Android/data/com.mojang.minecraftpe/files/games/com.mojang/resource_packs.";
      case BEDROCK_IOS:
        return "iOS keeps files inside the app sandbox. Open the .mcpack on the phone (Files app, Share, "
            + "Copy to Minecraft) or use the site in the mobile shell.";
      case JAVA:
        return "Java reads .zip resource packs from this folder.";
      case BEDROCK_WINDOWS:
        return "Bedrock reads .mcpack files from this folder.";
      default:
        return "";
    }
  }
}
