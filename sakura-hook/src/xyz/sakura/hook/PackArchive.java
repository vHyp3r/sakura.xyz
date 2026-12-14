package xyz.sakura.hook;

import java.io.IOException;
import java.nio.file.Path;
import java.util.Enumeration;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Reads a downloaded archive and says whether the chosen game can load it as a
 * pack. Java Edition reads {@code pack.mcmeta}, Bedrock reads {@code manifest.json},
 * both at the top level of the archive. A file that fails this check would show
 * nothing in the game, so the client must not move it over a working pack.
 */
final class PackArchive {
  private PackArchive() {
  }

  /** The reason this archive is not a pack for the target, or null when it is. */
  static String problem(Path archive, Targets target) {
    String wanted = target.isJava() ? "pack.mcmeta" : "manifest.json";
    String edition = target.isJava() ? "Java Edition" : "Bedrock";
    try (ZipFile zip = new ZipFile(archive.toFile())) {
      if (!hasTopLevel(zip, wanted)) {
        return "The download is not a " + edition + " pack: it has no " + wanted
            + " at the top level. The file was not installed.";
      }
      return null;
    } catch (IOException error) {
      return "The download cannot be read as a ZIP: " + error.getMessage()
          + ". The file was not installed.";
    }
  }

  /**
   * Looks at the entries at the root only. The game reads the metadata there, so
   * a pack that keeps it inside a folder does not load either.
   */
  private static boolean hasTopLevel(ZipFile zip, String name) {
    Enumeration<? extends ZipEntry> entries = zip.entries();
    while (entries.hasMoreElements()) {
      if (name.equalsIgnoreCase(entries.nextElement().getName())) return true;
    }
    return false;
  }
}
