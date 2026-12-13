package xyz.sakura.hook;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Compares the install history with the catalog. An install is out of date when
 * the catalog says the pack changed after the file was installed, so the client
 * uses the site's own update time instead of a guess.
 */
public final class Updates {
  private static final DateTimeFormatter SHOWN =
      DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneId.systemDefault());

  private Updates() {
  }

  /** One install and the catalog row for its pack, which may be null. */
  public static final class Row {
    public final Installs.Entry install;
    public final Pack pack;
    /** Why the catalog did not answer for this pack, or null when it did. */
    public final String problem;

    Row(Installs.Entry install, Pack pack, String problem) {
      this.install = install;
      this.pack = pack;
      this.problem = problem;
    }

    /** The catalog holds a later file than the one on disk. */
    public boolean isNewer() {
      return pack != null && pack.updatedAt != null && install.time.isBefore(pack.updatedAt);
    }

    public String state() {
      return Updates.state(install, pack, problem);
    }

    public String catalogWhen() {
      Instant time = pack == null ? null : pack.updatedAt;
      return time == null ? "-" : SHOWN.format(time);
    }

    /** The catalog holds a file for this pack at all, newer or not. */
    public boolean hasFile() {
      return pack != null;
    }
  }

  /** The catalog's answer for one pack id, or the reason there is none. */
  private record Answer(Pack pack, String problem) {
  }

  /**
   * The file an update put in place, and any old file that kept its name, so the
   * caller can tell the user it is still on disk.
   */
  public record Applied(Path file, Path leftover) {
  }

  /**
   * Downloads the catalog's file for one install into the folder that install
   * lives in and points the history line at the new file. A pack the catalog did
   * not answer for, or a folder that is gone, fails before anything is written,
   * so the client never reports a failed download as an update.
   */
  public static Applied apply(Row row, SakuraApi api, Config config)
      throws IOException, InterruptedException {
    if (row.pack == null) {
      throw new IOException(row.problem != null ? row.problem
          : "The catalog has no record of " + row.install.packName + ", so there is no file to install.");
    }
    Path folder = row.install.folder();
    if (folder == null) throw new IOException("This install record has no folder.");
    if (!Files.isDirectory(folder)) throw new IOException("The install folder is gone: " + folder);
    Pack pack = row.pack;
    Path installed = api.download(pack, row.install.target, folder, true);
    // A renamed pack gets a new file name, and the old file stays where it was.
    Path leftover = installed.equals(row.install.file) || !Files.exists(row.install.file)
        ? null : row.install.file;
    config.recordUpdate(row.install, pack, installed, api.baseUrl());
    Plugins.load(config.pluginsDir()).packInstalled(pack, installed);
    return new Applied(installed, leftover);
  }

  /** What the client can say about one install. */
  static String state(Installs.Entry entry, Pack pack, String problem) {
    if (entry.packId.isBlank()) return "-";
    // Without an answer the client must not claim the pack is gone.
    if (pack == null) return problem == null ? "not listed" : "check failed";
    if (pack.updatedAt == null) return "-";
    return entry.time.isBefore(pack.updatedAt) ? "newer file" : "current";
  }

  /**
   * Reads the first catalog page and pairs it with the history. A pack that is
   * not on that page is asked for by id, so an older pack that sits lower in the
   * catalog is still compared, not reported as missing. A pack that the catalog
   * could not answer for keeps a null row and carries the reason.
   */
  public static List<Row> rows(List<Installs.Entry> entries, SakuraApi api)
      throws IOException, InterruptedException {
    List<Pack> page = api.listPacks(null, 100);
    Map<String, Answer> answers = new HashMap<>();
    List<Row> rows = new ArrayList<>();
    for (Installs.Entry entry : entries) {
      if (entry.packId.isBlank()) {
        rows.add(new Row(entry, null, null));
        continue;
      }
      Answer answer = answers.get(entry.packId);
      if (answer == null) {
        Pack onPage = find(page, entry.packId);
        answer = onPage != null ? new Answer(onPage, null) : askById(api, entry.packId);
        answers.put(entry.packId, answer);
      }
      rows.add(new Row(entry, answer.pack(), answer.problem()));
    }
    return rows;
  }

  /** One request for a pack that the first page did not show. */
  private static Answer askById(SakuraApi api, String id) {
    try {
      return new Answer(api.pack(id), null);
    } catch (SakuraApi.NotFound error) {
      // The catalog looked for the pack and has no record of it.
      return new Answer(null, null);
    } catch (IOException error) {
      String reason = error.getMessage();
      return new Answer(null, reason == null || reason.isBlank()
          ? "the catalog did not answer for pack " + id
          : reason);
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
      return new Answer(null, "the check was interrupted");
    }
  }

  private static Pack find(List<Pack> packs, String id) {
    for (Pack pack : packs) {
      if (pack.id.equals(id)) return pack;
    }
    return null;
  }
}
