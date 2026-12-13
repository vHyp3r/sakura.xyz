package xyz.sakura.hook;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Properties;

/** Settings and install history kept in {@code ~/.sakura-hook}. */
public final class Config {
  public static final String DEFAULT_API = "https://sakura.xyz";
  private static final String FILE_NAME = "config.properties";

  private final Path home;
  private final Path file;
  private final Properties properties;

  private Config(Path home, Path file, Properties properties) {
    this.home = home;
    this.file = file;
    this.properties = properties;
  }

  public static Path home() {
    String override = System.getenv("SAKURA_HOOK_HOME");
    if (override != null && !override.isBlank()) return Paths.get(override);
    return Paths.get(System.getProperty("user.home", "."), ".sakura-hook");
  }

  public static Config load() {
    Path home = home();
    Path file = home.resolve(FILE_NAME);
    Properties properties = new Properties();
    if (Files.isRegularFile(file)) {
      try (InputStream in = Files.newInputStream(file)) {
        properties.load(in);
      } catch (IOException error) {
        System.err.println("Cannot read " + file + ": " + error.getMessage());
      }
    }
    return new Config(home, file, properties);
  }

  public Path directory() {
    return home;
  }

  public String apiBase() {
    String value = properties.getProperty("api.base", DEFAULT_API);
    return value.isBlank() ? DEFAULT_API : value.trim().replaceAll("/+$", "");
  }

  public void setApiBase(String base) {
    properties.setProperty("api.base", base == null || base.isBlank() ? DEFAULT_API : base.trim());
  }

  public Targets target() {
    try {
      return Targets.fromKey(properties.getProperty("install.target", Targets.JAVA.key));
    } catch (RuntimeException error) {
      return Targets.JAVA;
    }
  }

  public void setTarget(Targets target) {
    properties.setProperty("install.target", target.key);
  }

  /** A folder chosen by the user, or null to use the game's own folder. */
  public Path savedDir(Targets target) {
    String value = properties.getProperty("install.dir." + target.key, "");
    return value.isBlank() ? null : Paths.get(value);
  }

  public void setSavedDir(Targets target, Path dir) {
    properties.setProperty("install.dir." + target.key, dir.toString());
  }

  public Path resolveDir(Targets target) {
    Path saved = savedDir(target);
    return saved != null ? saved : target.defaultDir();
  }

  public Path pluginsDir() {
    return home.resolve("plugins");
  }

  public void save() {
    try {
      Files.createDirectories(home);
      try (OutputStream out = Files.newOutputStream(file)) {
        properties.store(out, "Sakura.hook settings");
      }
    } catch (IOException error) {
      System.err.println("Cannot save " + file + ": " + error.getMessage());
    }
  }

  /** One line per successful install, so the hub can show what it put where. */
  public void recordInstall(Pack pack, Targets target, Path installed, String source) {
    try {
      Files.createDirectories(home);
      Files.writeString(Installs.file(home), installLine(pack, target, installed, source),
          StandardOpenOption.CREATE, StandardOpenOption.APPEND);
    } catch (IOException error) {
      System.err.println("Cannot write the install history: " + error.getMessage());
    }
  }

  /**
   * Moves one history line to the file that replaced it. The old line is dropped
   * so the Installed view does not show one pack twice, with the stale row stuck
   * on "newer file" after the update.
   */
  public void recordUpdate(Installs.Entry previous, Pack pack, Path installed, String source) {
    Path history = Installs.file(home);
    List<String> kept = new ArrayList<>();
    try {
      if (Files.isRegularFile(history)) {
        boolean dropped = false;
        for (String existing : Files.readAllLines(history)) {
          if (!dropped && existing.equals(previous.raw)) {
            dropped = true;
            continue;
          }
          kept.add(existing);
        }
      }
      kept.add(installLine(pack, previous.target, installed, source).stripTrailing());
      Files.createDirectories(home);
      // The last line keeps its separator, so a later install appends on a new line.
      writeAtomically(history, String.join(System.lineSeparator(), kept) + System.lineSeparator());
    } catch (IOException error) {
      System.err.println("Cannot write the install history: " + error.getMessage());
    }
  }

  /**
   * Writes the complete list to a temp file next to the history and moves it into
   * place. A crash while the temp file is being written leaves the old history
   * untouched, so the client never loses the install list to a half-written file.
   */
  private static void writeAtomically(Path file, String text) throws IOException {
    Path folder = file.toAbsolutePath().getParent();
    Path temp = Files.createTempFile(folder, file.getFileName().toString() + ".", ".tmp");
    try {
      keepMode(file, temp);
      Files.writeString(temp, text);
      try {
        Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
      } catch (AtomicMoveNotSupportedException error) {
        // Without atomic moves the move still swaps in a complete file, not a partial one.
        Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING);
      }
    } finally {
      // Runs after a failed write or move; a successful move took the file away.
      Files.deleteIfExists(temp);
    }
  }

  /** A temp file is private, so the new history keeps the mode of the old one. */
  private static void keepMode(Path old, Path temp) {
    try {
      if (Files.isRegularFile(old)) {
        Files.setPosixFilePermissions(temp, Files.getPosixFilePermissions(old));
      } else {
        Files.setPosixFilePermissions(temp, PosixFilePermissions.fromString("rw-r--r--"));
      }
    } catch (UnsupportedOperationException | IOException error) {
      // A system without POSIX modes keeps the default of the temp file.
      temp.toFile().setReadable(true, false);
    }
  }

  private static String installLine(Pack pack, Targets target, Path installed, String source) {
    return Instant.now() + "  " + target.key + "  " + installed + "  " + pack.name
        + "  " + pack.id + "  " + source + System.lineSeparator();
  }

  /** Used when the settings file cannot be read, so the client still starts. */
  static Config empty() {
    return new Config(home(), home().resolve(FILE_NAME), new Properties());
  }
}
