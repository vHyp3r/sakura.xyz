package xyz.sakura.hook;

import java.awt.Desktop;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

/**
 * The install history in {@code ~/.sakura-hook/installed.txt}. Each line is
 * written by {@link Config#recordInstall}: time, target, file, pack name, pack
 * id and the catalog that served it, separated by two spaces.
 */
public final class Installs {
  private static final DateTimeFormatter SHOWN =
      DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneId.systemDefault());

  private Installs() {
  }

  /** One recorded install. */
  public static final class Entry {
    public final Instant time;
    public final Targets target;
    public final Path file;
    public final String packName;
    public final String packId;
    public final String source;
    /** The line this entry came from, so an update can replace it in place. */
    public final String raw;

    Entry(Instant time, Targets target, Path file, String packName, String packId, String source,
        String raw) {
      this.time = time;
      this.target = target;
      this.file = file;
      this.packName = packName;
      this.packId = packId;
      this.source = source;
      this.raw = raw;
    }

    public Path folder() {
      Path parent = file.getParent();
      return parent != null ? parent : file.toAbsolutePath().getParent();
    }

    public String when() {
      return SHOWN.format(time);
    }

    public boolean folderExists() {
      Path folder = folder();
      return folder != null && Files.isDirectory(folder);
    }
  }

  public static Path file(Path home) {
    return home.resolve("installed.txt");
  }

  /** Newest first. A missing file is an empty history, not an error. */
  public static List<Entry> read(Path home) {
    List<Entry> entries = new ArrayList<>();
    Path file = file(home);
    if (!Files.isRegularFile(file)) return entries;
    try (Stream<String> lines = Files.lines(file)) {
      lines.map(String::trim)
          .filter((line) -> !line.isEmpty())
          .forEach((line) -> {
            Entry entry = parse(line);
            if (entry != null) entries.add(entry);
          });
    } catch (IOException error) {
      System.err.println("Cannot read " + file + ": " + error.getMessage());
    }
    entries.sort(Comparator.comparing((Entry entry) -> entry.time).reversed());
    return entries;
  }

  /**
   * Reads one line. A pack name may hold spaces, so the name is everything
   * between the file and the last two fields.
   */
  static Entry parse(String line) {
    String[] parts = line.split("\\s{2,}");
    if (parts.length < 5) return null;
    Instant time;
    try {
      time = Instant.parse(parts[0].trim());
    } catch (RuntimeException error) {
      return null;
    }
    Targets target;
    try {
      target = Targets.fromKey(parts[1]);
    } catch (RuntimeException error) {
      return null;
    }
    Path file;
    try {
      file = Path.of(parts[2].trim());
    } catch (RuntimeException error) {
      return null;
    }
    String packId = "";
    String source = "";
    int nameEnd = parts.length;
    if (parts.length >= 6) {
      packId = parts[parts.length - 2].trim();
      source = parts[parts.length - 1].trim();
      nameEnd = parts.length - 2;
    }
    StringBuilder name = new StringBuilder();
    for (int i = 3; i < nameEnd; i++) {
      if (name.length() > 0) name.append("  ");
      name.append(parts[i]);
    }
    return new Entry(time, target, file, name.toString().trim(), packId, source, line);
  }

  /** Opens a folder in the file manager. Returns null on success, or a message. */
  public static String open(Path folder) {
    if (folder == null) return "This record has no folder.";
    if (!Files.isDirectory(folder)) return "Folder not found: " + folder;
    try {
      if (!Desktop.isDesktopSupported()
          || !Desktop.getDesktop().isSupported(Desktop.Action.OPEN)) {
        return "No file manager is available here. Open the folder yourself: " + folder;
      }
      Desktop.getDesktop().open(folder.toFile());
      return null;
    } catch (IOException | RuntimeException error) {
      return "Cannot open the folder: " + error.getMessage();
    }
  }
}
