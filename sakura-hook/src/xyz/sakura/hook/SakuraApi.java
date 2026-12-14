package xyz.sakura.hook;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Talks to the sakura.xyz catalog and downloads pack files. */
public final class SakuraApi {
  public static final String USER_AGENT = "SakuraHook/" + Main.VERSION + " (+https://sakura.xyz)";
  private static final long MAX_BYTES = 250L * 1024 * 1024;
  private static final String ZIP_MAGIC = "PK\u0003\u0004";

  private final String baseUrl;
  private final HttpClient client;

  public SakuraApi(String baseUrl) {
    String clean = baseUrl == null || baseUrl.isBlank() ? Config.DEFAULT_API : baseUrl.trim();
    this.baseUrl = clean.replaceAll("/+$", "");
    this.client = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(15))
        .followRedirects(HttpClient.Redirect.NORMAL)
        .build();
  }

  public String baseUrl() {
    return baseUrl;
  }

  /** The catalog has no record at this address, which is not a failure. */
  public static final class NotFound extends IOException {
    private static final long serialVersionUID = 1L;

    NotFound(String message) {
      super(message);
    }
  }

  public List<Pack> listPacks(String query, int limit) throws IOException, InterruptedException {
    int safeLimit = Math.max(1, Math.min(100, limit));
    StringBuilder url = new StringBuilder(baseUrl).append("/api/packs?limit=").append(safeLimit);
    if (query != null && !query.isBlank()) {
      url.append("&q=").append(URLEncoder.encode(query.trim(), StandardCharsets.UTF_8));
    }
    Map<String, Object> body = getJson(url.toString());
    List<Pack> packs = new ArrayList<>();
    Object rows = body.get("packs");
    if (rows instanceof List) {
      for (Object row : (List<?>) rows) {
        if (row instanceof Map) {
          @SuppressWarnings("unchecked")
          Map<String, Object> fields = (Map<String, Object>) row;
          packs.add(Pack.from(fields));
        }
      }
    }
    return packs;
  }

  public Pack pack(String id) throws IOException, InterruptedException {
    Map<String, Object> body = getJson(baseUrl + "/api/packs/" + encode(id));
    Object pack = body.get("pack");
    if (!(pack instanceof Map)) throw new IOException("The catalog did not return that pack.");
    @SuppressWarnings("unchecked")
    Map<String, Object> fields = (Map<String, Object>) pack;
    return Pack.from(fields);
  }

  /**
   * Downloads a pack into the target folder. The archive is checked before it
   * is moved into place, and an existing file is kept unless force is true.
   */
  public Path download(Pack pack, Targets target, Path directory, boolean force)
      throws IOException, InterruptedException {
    if (target.isJava() && !pack.hasJavaFile) {
      throw new IOException("This pack has no Java Edition file. Pick a Bedrock target instead.");
    }
    Files.createDirectories(directory);
    String query = target.isJava() ? "?edition=java" : "";
    URI uri = URI.create(baseUrl + "/packs/" + encode(pack.id) + "/download" + query);
    HttpRequest request = HttpRequest.newBuilder(uri)
        .header("User-Agent", USER_AGENT)
        .timeout(Duration.ofMinutes(5))
        .GET()
        .build();
    HttpResponse<InputStream> response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
    if (response.statusCode() != 200) {
      response.body().close();
      throw new IOException("sakura.xyz answered HTTP " + response.statusCode() + " for " + pack.name + ".");
    }

    Path temp = Files.createTempFile(directory, ".sakura-hook-", ".part");
    try {
      long sent = response.headers().firstValueAsLong("content-length").orElse(-1L);
      long total = copyChecked(response.body(), temp, sent);
      if (total <= 0) throw new IOException("The download was empty.");
      // A short transfer or an archive for the other game would take the place of a
      // working pack, so both are checked before the file is moved into place.
      checkSize(total, sent, pack, target);
      String problem = PackArchive.problem(temp, target);
      if (problem != null) throw new IOException(problem);
      Path destination = directory.resolve(pack.fileName(target.extension));
      if (Files.exists(destination) && !force) {
        throw new IOException("Already installed: " + destination + " (use --force to replace it)");
      }
      Files.move(temp, destination, StandardCopyOption.REPLACE_EXISTING);
      // The temp file is private to the user. The game must be able to read the
      // pack after the move, so set the usual file mode when the system allows it.
      makeReadable(destination);
      return destination;
    } finally {
      Files.deleteIfExists(temp);
    }
  }

  /**
   * Compares the bytes on disk with the length the server sent, and with the size
   * the catalog gives for the pack. The catalog size is the size of the main pack
   * file, which is the file a Bedrock target gets. A Java target gets the pack's
   * own Java file, whose size the site does not publish, so that number cannot be
   * used there; the length the server sent covers both.
   */
  private static void checkSize(long total, long sent, Pack pack, Targets target) throws IOException {
    if (sent >= 0 && total != sent) {
      throw new IOException("The download stopped early: got " + size(total) + " of " + size(sent)
          + ". The file was not installed.");
    }
    if (!target.isJava() && pack.fileSize > 0 && total != pack.fileSize) {
      throw new IOException("The catalog says " + pack.name + " is " + size(pack.fileSize)
          + ", but the download is " + size(total) + ". The file was not installed.");
    }
  }

  /** A connection that closes in the middle of the file gets a plain sentence. */
  private static IOException stoppedEarly(long got, long sent) {
    String counts = sent >= 0
        ? "got " + size(got) + " of " + size(sent)
        : "got " + size(got) + " and the connection closed";
    return new IOException("The download stopped early: " + counts + ". The file was not installed.");
  }

  private static String size(long bytes) {
    if (bytes < 1024) return bytes + " B";
    double kb = bytes / 1024.0;
    if (kb < 1024) return String.format(Locale.ROOT, "%.1f KB", kb);
    return String.format(Locale.ROOT, "%.1f MB", kb / 1024);
  }

  private long copyChecked(InputStream body, Path temp, long sent) throws IOException {
    long total = 0;
    byte[] head = new byte[4];
    try (InputStream in = new BufferedInputStream(body);
         OutputStream out = Files.newOutputStream(temp)) {
      int read;
      try {
        read = in.readNBytes(head, 0, head.length);
      } catch (IOException error) {
        throw stoppedEarly(total, sent);
      }
      if (read < head.length || !ZIP_MAGIC.equals(new String(head, StandardCharsets.ISO_8859_1))) {
        throw new IOException("The download is not a pack archive (ZIP).");
      }
      out.write(head, 0, read);
      total += read;
      byte[] buffer = new byte[64 * 1024];
      int count;
      while (true) {
        try {
          count = in.read(buffer);
        } catch (IOException error) {
          throw stoppedEarly(total, sent);
        }
        if (count == -1) break;
        total += count;
        if (total > MAX_BYTES) throw new IOException("The download is larger than 250 MB.");
        out.write(buffer, 0, count);
      }
    }
    return total;
  }

  private Map<String, Object> getJson(String url) throws IOException, InterruptedException {
    HttpRequest request = HttpRequest.newBuilder(URI.create(url))
        .header("User-Agent", USER_AGENT)
        .header("Accept", "application/json")
        .timeout(Duration.ofSeconds(30))
        .GET()
        .build();
    HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
    if (response.statusCode() == 404) {
      throw new NotFound("sakura.xyz has no record at " + url + ".");
    }
    if (response.statusCode() != 200) {
      throw new IOException("sakura.xyz answered HTTP " + response.statusCode() + " for " + url + ".");
    }
    return Json.parseObject(response.body());
  }

  private static void makeReadable(Path file) {
    try {
      Files.setPosixFilePermissions(file, java.nio.file.attribute.PosixFilePermissions.fromString("rw-r--r--"));
    } catch (UnsupportedOperationException | IOException error) {
      file.toFile().setReadable(true, false);
    }
  }

  private static String encode(String value) {
    return URLEncoder.encode(value, StandardCharsets.UTF_8);
  }
}
