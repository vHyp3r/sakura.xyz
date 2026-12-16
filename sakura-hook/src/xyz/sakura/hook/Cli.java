package xyz.sakura.hook;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/** The command line side of Sakura.hook, used for scripts and for servers. */
public final class Cli {
  private Cli() {
  }

  static void printHelp() {
    System.out.println("""
        Sakura.hook %s - a pack hub for Minecraft

        Usage:
          java -jar SakuraHook.jar                      open the window
          java -jar SakuraHook.jar --list [search]      list packs from sakura.xyz
          java -jar SakuraHook.jar --install <pack id>  install one pack
          java -jar SakuraHook.jar --installed          list the packs already installed
          java -jar SakuraHook.jar --updates            show which installs have a newer file
          java -jar SakuraHook.jar --update 2           download the newer file for install 2
          java -jar SakuraHook.jar --update all         update every install with a newer file
          java -jar SakuraHook.jar --open 1             open the folder of install 1
          java -jar SakuraHook.jar --paths              show the install folders

        Options:
          --target <%s>
                        where to install (default: java)
          --dir <folder>   use this folder instead of the game folder
          --api <url>      catalog base URL (default: %s)
          --installed      list recorded installs, newest first
          --updates        compare each install with the catalog, newest first
          --update <n|all|id>
                           download the newer file for one install, and record it
                           (n is the number in the --updates list; all means every
                           install that has a newer file)
          --open <n|latest|id>
                           open the folder of an install (n is the list number)
          --force          replace a file that is already installed
          --dry-run        print what an update would download, then stop
          --paths          print every target and its folder
          --version        print the client version
          --help           print this text

        Settings live in %s.
        """.formatted(Main.VERSION, Targets.keys(), Config.DEFAULT_API, Config.home()));
  }

  static int run(String[] args) {
    Config config = Config.load();
    Targets target = config.target();
    String apiBase = config.apiBase();
    String query = null;
    String installId = null;
    Path dir = null;
    boolean list = false;
    boolean force = false;
    boolean dryRun = false;
    boolean showPaths = false;
    boolean changed = false;
    boolean listInstalled = false;
    boolean checkUpdates = false;
    String updateTarget = null;
    String openTarget = null;

    for (int i = 0; i < args.length; i++) {
      String arg = args[i];
      switch (arg) {
        case "-h", "--help" -> {
          printHelp();
          return 0;
        }
        case "-v", "--version" -> {
          System.out.println("Sakura.hook " + Main.VERSION);
          return 0;
        }
        case "--list" -> {
          list = true;
          if (i + 1 < args.length && !args[i + 1].startsWith("-")) query = args[++i];
        }
        case "--install" -> {
          if (i + 1 >= args.length) return usage("--install needs a pack id.");
          installId = args[++i];
        }
        case "--target" -> {
          if (i + 1 >= args.length) return usage("--target needs a name. Use " + Targets.keys() + ".");
          try {
            target = Targets.fromKey(args[++i]);
          } catch (IllegalArgumentException error) {
            return usage(error.getMessage());
          }
          changed = true;
        }
        case "--dir" -> {
          if (i + 1 >= args.length) return usage("--dir needs a folder.");
          dir = Path.of(args[++i]).toAbsolutePath();
        }
        case "--api" -> {
          if (i + 1 >= args.length) return usage("--api needs a base URL.");
          apiBase = args[++i];
          changed = true;
        }
        case "--installed" -> listInstalled = true;
        case "--updates" -> checkUpdates = true;
        case "--update" -> {
          if (i + 1 >= args.length) return usage("--update needs a number, \"all\" or a pack id.");
          updateTarget = args[++i];
        }
        case "--open" -> {
          if (i + 1 >= args.length) return usage("--open needs a number, \"latest\" or a pack id.");
          openTarget = args[++i];
        }
        case "--force" -> force = true;
        case "--dry-run" -> dryRun = true;
        case "--paths" -> showPaths = true;
        case "--gui" -> {
          // Main opens the window when this flag is present.
        }
        default -> {
          return usage("Unknown option: " + arg);
        }
      }
    }

    if (changed) {
      config.setApiBase(apiBase);
      config.setTarget(target);
    }
    if (dir != null) {
      config.setSavedDir(target, dir);
      changed = true;
    }
    if (changed) config.save();

    if (showPaths) {
      printPaths(config);
      return 0;
    }
    if (dryRun && updateTarget == null) {
      return usage("--dry-run goes with --update. Try: --update all --dry-run");
    }
    if (listInstalled) return listInstalled(config);
    if (checkUpdates) return checkUpdates(config, apiBase);
    if (updateTarget != null) return updateInstalled(config, apiBase, updateTarget, dryRun);
    if (openTarget != null) return openInstalled(config, openTarget);
    if (list) return listPacks(apiBase, query);
    if (installId != null) return install(config, apiBase, installId, target, dir != null ? dir : config.resolveDir(target), force);

    printHelp();
    return 2;
  }

  private static int listPacks(String apiBase, String query) {
    try {
      List<Pack> packs = new SakuraApi(apiBase).listPacks(query, 50);
      if (packs.isEmpty()) {
        System.out.println("No packs found.");
        return 0;
      }
      System.out.printf("%-26s %-34s %-8s %-10s %s%n", "ID", "NAME", "RES", "DOWNLOADS", "RATING");
      System.out.println("-".repeat(92));
      for (Pack pack : packs) {
        System.out.printf("%-26s %-34s %-8s %-10d %.1f (%d)%n",
            pack.id,
            shorten(pack.name, 34),
            pack.resolution.isBlank() ? "-" : pack.resolution,
            pack.downloads,
            pack.ratingAverage,
            pack.ratingCount);
      }
      System.out.println();
      System.out.println(packs.size() + " pack(s). Install one with: --install <id>");
      return 0;
    } catch (IOException error) {
      System.err.println("Catalog error: " + error.getMessage());
      return 1;
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
      System.err.println("Interrupted.");
      return 1;
    }
  }

  private static int install(Config config, String apiBase, String id, Targets target, Path dir, boolean force) {
    if (dir == null) {
      System.err.println("Cannot find the install folder for " + target.label + ".");
      System.err.println(target.note());
      System.err.println("Set one with --dir <folder>.");
      return 1;
    }
    if (!Files.isDirectory(dir)) {
      if (target.isJava() || target == Targets.BEDROCK_WINDOWS) {
        try {
          Files.createDirectories(dir);
        } catch (IOException error) {
          System.err.println("Cannot create " + dir + ": " + error.getMessage());
          return 1;
        }
      } else {
        System.err.println("Folder not found on this machine: " + dir);
        System.err.println(target.note());
        return 1;
      }
    }

    SakuraApi api = new SakuraApi(apiBase);
    try {
      Pack pack = api.pack(id);
      System.out.println("Downloading " + pack.name + " ...");
      Path installed = api.download(pack, target, dir, force);
      System.out.println("Installed " + pack.name + " -> " + installed);
      config.recordInstall(pack, target, installed, apiBase);
      Plugins.load(config.pluginsDir()).packInstalled(pack, installed);
      return 0;
    } catch (IOException error) {
      System.err.println("Install failed: " + error.getMessage());
      return 1;
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
      System.err.println("Interrupted.");
      return 1;
    }
  }

  private static int listInstalled(Config config) {
    List<Installs.Entry> entries = Installs.read(config.directory());
    if (entries.isEmpty()) {
      System.out.println("No installs recorded yet. Install a pack with --install <id>.");
      System.out.println("History file: " + Installs.file(config.directory()));
      return 0;
    }
    System.out.printf("%-4s %-17s %-9s %-31s %s%n", "#", "DATE", "TARGET", "PACK", "FOLDER");
    System.out.println("-".repeat(110));
    for (int i = 0; i < entries.size(); i++) {
      Installs.Entry entry = entries.get(i);
      Path folder = entry.folder();
      System.out.printf("%-4d %-17s %-9s %-31s %s%n",
          i + 1,
          entry.when(),
          entry.target.key,
          shorten(entry.packName, 31),
          (folder == null ? "-" : folder) + (entry.folderExists() ? "" : "  (missing)"));
    }
    System.out.println();
    System.out.println(entries.size() + " install(s). Open one with: --open <number>");
    return 0;
  }

  /** One row per install, with the catalog's own answer about it. */
  private static int checkUpdates(Config config, String apiBase) {
    List<Installs.Entry> entries = Installs.read(config.directory());
    if (entries.isEmpty()) {
      System.out.println("No installs recorded yet. Install a pack with --install <id>.");
      return 0;
    }
    List<Updates.Row> rows;
    try {
      rows = Updates.rows(entries, new SakuraApi(apiBase));
    } catch (IOException error) {
      System.err.println("Catalog error: " + error.getMessage());
      return 1;
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
      System.err.println("Interrupted.");
      return 1;
    }

    System.out.printf("%-4s %-31s %-12s %-17s %s%n", "#", "PACK", "STATE", "INSTALLED", "CATALOG");
    System.out.println("-".repeat(104));
    int behind = 0;
    List<Updates.Row> unchecked = new ArrayList<>();
    for (int i = 0; i < rows.size(); i++) {
      Updates.Row row = rows.get(i);
      if (row.isNewer()) behind++;
      if (row.problem != null) unchecked.add(row);
      System.out.printf("%-4d %-31s %-12s %-17s %s%n",
          i + 1,
          shorten(row.install.packName, 31),
          row.state(),
          row.install.when(),
          row.pack == null || row.pack.updatedAt == null ? "-" : row.catalogWhen());
    }
    System.out.println();
    if (behind > 0) {
      System.out.println(behind + " of " + rows.size() + " install(s) have a newer file.");
      System.out.println("Update one with: --update <n>   update all of them with: --update all");
    } else if (unchecked.isEmpty()) {
      System.out.println("All " + rows.size() + " install(s) match the catalog.");
    } else {
      System.out.println((rows.size() - unchecked.size()) + " of " + rows.size() + " install(s) match the catalog.");
    }
    // A pack the catalog could not answer for is unknown, not missing.
    if (!unchecked.isEmpty()) {
      System.out.println("The catalog did not answer for these installs, so their state is unknown:");
      for (Updates.Row row : unchecked) {
        System.out.println("  " + shorten(row.install.packName, 31) + "  " + row.problem);
      }
    }
    return 0;
  }

  /**
   * Downloads the newer file for the installs the check picked. A row the client
   * could not check is never skipped in silence: it is named with its reason.
   */
  private static int updateInstalled(Config config, String apiBase, String key, boolean dryRun) {
    List<Installs.Entry> entries = Installs.read(config.directory());
    if (entries.isEmpty()) {
      System.err.println("No installs recorded yet. Install a pack with --install <id>.");
      return 1;
    }

    SakuraApi api = new SakuraApi(apiBase);
    List<Updates.Row> rows;
    try {
      rows = Updates.rows(entries, api);
    } catch (IOException error) {
      System.err.println("Catalog error: " + error.getMessage());
      return 1;
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
      System.err.println("Interrupted.");
      return 1;
    }

    List<Updates.Row> chosen = new ArrayList<>();
    String value = key.trim();
    boolean every = value.equalsIgnoreCase("all");
    if (every) {
      for (Updates.Row row : rows) {
        if (row.isNewer()) chosen.add(row);
      }
      if (chosen.isEmpty()) {
        System.out.println("All " + rows.size() + " install(s) that the catalog could answer for are up to date.");
        reportUnchecked(rows);
        return 0;
      }
    } else {
      Updates.Row row = pick(rows, value);
      if (row == null) {
        System.err.println("No install matches \"" + key + "\". Run --updates to see the list.");
        return 1;
      }
      if (!row.isNewer()) {
        if (row.problem != null) {
          System.err.println("Cannot update " + row.install.packName + ": " + row.problem);
          return 1;
        }
        if (row.pack == null) {
          System.err.println("The catalog has no record of " + row.install.packName
              + ", so there is no newer file to download.");
          return 1;
        }
        if (row.pack.updatedAt != null) {
          System.out.println("Nothing to update: " + row.install.packName + " already matches the catalog.");
          System.out.println("To install it again, use: --install " + row.install.packId + " --force");
          return 0;
        }
      }
      chosen.add(row);
    }

    // An "all" run says what it will download before it starts, with the size the
    // catalog gives, so the run needs no memory of which packs are behind.
    if (every || dryRun) printPreview(chosen);
    if (dryRun) {
      // The preview is the whole job here, so no file is downloaded and none is
      // removed. The old files stay where they are.
      System.out.println("Nothing was downloaded. Run the same command without --dry-run to do it.");
      if (every && rows.stream().anyMatch((row) -> row.problem != null)) {
        System.out.println();
        reportUnchecked(rows);
      }
      return 0;
    }

    int failed = 0;
    for (Updates.Row row : chosen) {
      String name = row.install.packName;
      System.out.println("Updating " + name + " ...");
      try {
        Updates.Applied applied = Updates.apply(row, api, config);
        System.out.println("Updated " + name + " -> " + applied.file());
        if (applied.oldFileNote() != null) System.out.println(applied.oldFileNote());
      } catch (IOException error) {
        failed++;
        System.err.println("Update failed for " + name + ": " + error.getMessage());
      } catch (InterruptedException error) {
        Thread.currentThread().interrupt();
        System.err.println("Interrupted while updating " + name + ".");
        return 1;
      }
    }

    int done = chosen.size() - failed;
    System.out.println(done + " of " + chosen.size() + " install(s) updated.");
    // Only a run that covered the whole list has another row to explain.
    if (every) reportUnchecked(rows);
    return failed == 0 ? 0 : 1;
  }

  /**
   * Lists the installs an "all" run will update, one row each, with the size the
   * catalog gives and the catalog's own date. The catalog size is the size of the
   * main pack file, which is the file a Bedrock target gets; a Java target gets the
   * pack's own Java file, whose size the catalog does not give, so those rows show
   * a dash instead of a number that would be wrong.
   */
  private static void printPreview(List<Updates.Row> chosen) {
    System.out.println("An update would download these files:");
    System.out.printf("%-4s %-31s %-9s %s%n", "#", "PACK", "SIZE", "CATALOG");
    System.out.println("-".repeat(70));
    long total = 0;
    boolean javaRows = false;
    boolean noSize = false;
    for (int i = 0; i < chosen.size(); i++) {
      Updates.Row row = chosen.get(i);
      String size;
      if (row.install.target.isJava()) {
        // The catalog size belongs to the main pack file, not to the Java file.
        javaRows = true;
        size = null;
      } else if (row.pack.fileSize <= 0) {
        noSize = true;
        size = null;
      } else {
        total += row.pack.fileSize;
        size = Pack.size(row.pack.fileSize);
      }
      System.out.printf("%-4d %-31s %-9s %s%n",
          i + 1,
          shorten(row.install.packName, 31),
          size == null ? "-" : size,
          row.catalogWhen());
    }
    System.out.println();
    if (javaRows) {
      System.out.println(chosen.size() + " install(s). A Java target downloads the pack's own Java"
          + " file, and the catalog gives no size for it, so those rows show -.");
    } else if (noSize) {
      System.out.println(chosen.size() + " install(s). The catalog gives no size for some rows, so"
          + " those show -.");
    } else {
      System.out.println(chosen.size() + " install(s), " + Pack.size(total) + " in total.");
    }
    System.out.println();
  }

  /** A pack the catalog could not answer for is unknown, so say so plainly. */
  private static void reportUnchecked(List<Updates.Row> rows) {
    List<Updates.Row> unchecked = new ArrayList<>();
    for (Updates.Row row : rows) {
      if (row.problem != null) unchecked.add(row);
    }
    if (unchecked.isEmpty()) return;
    System.out.println("These installs were left alone because the catalog did not answer for them:");
    for (Updates.Row row : unchecked) {
      System.out.println("  " + shorten(row.install.packName, 31) + "  " + row.problem);
    }
  }

  /** The row for a number in the --updates list, a pack id prefix or a pack name. */
  private static Updates.Row pick(List<Updates.Row> rows, String key) {
    String value = key.trim();
    if (value.matches("\\d+")) {
      int index = Integer.parseInt(value) - 1;
      return index >= 0 && index < rows.size() ? rows.get(index) : null;
    }
    for (Updates.Row row : rows) {
      if (row.install.packName.equalsIgnoreCase(value)
          || (!row.install.packId.isBlank() && row.install.packId.startsWith(value))) {
        return row;
      }
    }
    return null;
  }

  private static int openInstalled(Config config, String key) {
    List<Installs.Entry> entries = Installs.read(config.directory());
    if (entries.isEmpty()) {
      System.err.println("No installs recorded yet. History file: " + Installs.file(config.directory()));
      return 1;
    }

    Installs.Entry chosen = null;
    String value = key.trim();
    if (value.equalsIgnoreCase("latest")) {
      chosen = entries.get(0);
    } else if (value.matches("\\d+")) {
      int index = Integer.parseInt(value) - 1;
      if (index < 0 || index >= entries.size()) {
        System.err.println("There is no install number " + value + ". The list has " + entries.size() + " row(s).");
        return 1;
      }
      chosen = entries.get(index);
    } else {
      for (Installs.Entry entry : entries) {
        if (entry.packId.startsWith(value) || entry.packName.equalsIgnoreCase(value)) {
          chosen = entry;
          break;
        }
      }
      if (chosen == null) {
        System.err.println("No install matches \"" + key + "\". Run --installed to see the list.");
        return 1;
      }
    }

    Path folder = chosen.folder();
    System.out.println("Pack:   " + chosen.packName);
    System.out.println("Target: " + chosen.target.label);
    System.out.println("Folder: " + folder);
    String problem = Installs.open(folder);
    if (problem != null) {
      System.err.println(problem);
      return 1;
    }
    return 0;
  }

  private static void printPaths(Config config) {
    System.out.println("Sakura.hook " + Main.VERSION + " at " + Instant.now());
    System.out.println("Catalog: " + config.apiBase());
    for (Targets target : Targets.values()) {
      Path dir = config.resolveDir(target);
      String state = dir == null ? "not reachable from this machine"
          : Files.isDirectory(dir) ? "exists" : "missing";
      System.out.printf("  %-8s %-38s %s%n", target.key, dir == null ? "-" : dir, state);
    }
    System.out.println("Plugins: " + config.pluginsDir());
  }

  private static String shorten(String value, int max) {
    return value.length() <= max ? value : value.substring(0, max - 1) + "…";
  }

  private static int usage(String message) {
    System.err.println(message);
    System.err.println("Run with --help for the options.");
    return 2;
  }
}
