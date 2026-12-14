import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * A stand-in catalog for test.sh. It builds small pack archives itself, so the
 * checks need no network, no site and no database. Run it with no arguments: it
 * prints {@code port=<number>} and then answers /api/packs, /api/packs/&lt;id&gt;
 * and /packs/&lt;id&gt;/download for the packs below.
 */
public final class StubCatalog {
  /** One catalog row and the file its download endpoint sends. */
  private record FakePack(String name, String updatedAt, byte[] file, long size, boolean cutOff) {
  }

  private static final Map<String, FakePack> PACKS = new LinkedHashMap<>();

  private StubCatalog() {
  }

  public static void main(String[] args) throws IOException {
    // size -1 means "the length of the file this stub serves".
    PACKS.put("good1", new FakePack("Good Pack", "2020-01-01T00:00:00Z", javaPack(), -1, false));
    PACKS.put("nometa", new FakePack("No Meta Pack", "2020-01-01T00:00:00Z", zip(Map.of("assets/a.txt", "x")), -1, false));
    PACKS.put("shorts", new FakePack("Short Pack", "2020-01-01T00:00:00Z", bedrockPack(),
        bedrockPack().length + 700, false));
    PACKS.put("bed1", new FakePack("Bedrock Pack", "2020-01-01T00:00:00Z", bedrockPack(), -1, false));
    // Newer than the history line the failed-update check uses, so it is offered.
    PACKS.put("trunc", new FakePack("Trunc Pack", "2026-12-01T00:00:00Z", bedrockPack(), -1, true));
    // Older than the history line the update check uses, so it has a newer file.
    PACKS.put("old1", new FakePack("Old Pack", "2026-06-01T00:00:00Z", javaPack(), -1, false));

    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/", StubCatalog::handle);
    server.setExecutor(Executors.newCachedThreadPool());
    server.start();
    System.out.println("port=" + server.getAddress().getPort());
    System.out.flush();
  }

  private static void handle(HttpExchange exchange) throws IOException {
    try {
      String path = exchange.getRequestURI().getPath().replaceAll("^/+", "");
      String[] parts = path.isEmpty() ? new String[0] : path.split("/");
      if (parts.length == 2 && "api".equals(parts[0]) && "packs".equals(parts[1])) {
        list(exchange);
        return;
      }
      if (parts.length == 3 && "api".equals(parts[0]) && "packs".equals(parts[1])) {
        FakePack pack = PACKS.get(parts[2]);
        if (pack == null) {
          send(exchange, 404, "text/plain", "no record of that pack");
        } else {
          send(exchange, 200, "application/json", "{\"pack\":" + row(parts[2], pack) + "}");
        }
        return;
      }
      if (parts.length == 3 && "packs".equals(parts[0]) && "download".equals(parts[2])) {
        download(exchange, parts[1]);
        return;
      }
      send(exchange, 404, "text/plain", "no route");
    } finally {
      exchange.close();
    }
  }

  private static void list(HttpExchange exchange) throws IOException {
    int limit = 100;
    String query = exchange.getRequestURI().getQuery();
    if (query != null) {
      for (String pair : query.split("&")) {
        if (pair.startsWith("limit=")) {
          try {
            limit = Integer.parseInt(pair.substring("limit=".length()));
          } catch (NumberFormatException error) {
            limit = 100;
          }
        }
      }
    }
    StringBuilder json = new StringBuilder("{\"packs\":[");
    int count = 0;
    for (Map.Entry<String, FakePack> entry : PACKS.entrySet()) {
      if (count >= limit) break;
      if (count > 0) json.append(',');
      json.append(row(entry.getKey(), entry.getValue()));
      count++;
    }
    json.append("]}");
    send(exchange, 200, "application/json", json.toString());
  }

  private static void download(HttpExchange exchange, String id) throws IOException {
    FakePack pack = PACKS.get(id);
    if (pack == null) {
      send(exchange, 404, "text/plain", "no file for that pack");
      return;
    }
    byte[] file = pack.file();
    if (pack.cutOff()) {
      // Promise the whole file, send 60 bytes, then drop the connection.
      exchange.getResponseHeaders().add("Content-Type", "application/zip");
      exchange.sendResponseHeaders(200, file.length + 500);
      OutputStream out = exchange.getResponseBody();
      out.write(file, 0, Math.min(60, file.length));
      out.flush();
      return;
    }
    exchange.getResponseHeaders().add("Content-Type", "application/zip");
    exchange.sendResponseHeaders(200, file.length);
    exchange.getResponseBody().write(file);
  }

  /** The JSON row the catalog route sends for one pack. */
  private static String row(String id, FakePack pack) {
    long size = pack.size() < 0 ? pack.file().length : pack.size();
    return "{\"id\":\"" + id + "\",\"name\":\"" + pack.name() + "\","
        + "\"description\":\"A pack for the client checks.\",\"resolution\":\"16x\","
        + "\"category\":\"Medieval\",\"tags\":[\"test\"],\"uploader\":\"tester\","
        + "\"thumbnailUrl\":null,\"downloads\":1,\"fileSize\":" + size + ",\"ratingAverage\":4.5,"
        + "\"ratingCount\":2,\"hasJavaFile\":true,\"createdAt\":\"2019-01-01T00:00:00Z\","
        + "\"updatedAt\":\"" + pack.updatedAt() + "\"}";
  }

  private static void send(HttpExchange exchange, int code, String type, String body) throws IOException {
    byte[] raw = body.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().add("Content-Type", type + "; charset=utf-8");
    exchange.sendResponseHeaders(code, raw.length);
    exchange.getResponseBody().write(raw);
  }

  /** A small Java pack: pack.mcmeta at the top level, where the game reads it. */
  private static byte[] javaPack() throws IOException {
    return zip(Map.of(
        "pack.mcmeta", "{\"pack\":{\"pack_format\":15,\"description\":\"test\"}}",
        "assets/sakura/test.txt", "test"));
  }

  /** A small Bedrock pack: manifest.json at the top level. */
  private static byte[] bedrockPack() throws IOException {
    return zip(Map.of(
        "manifest.json", "{\"format_version\":2,\"header\":{\"name\":\"test\"}}",
        "textures/sakura/test.txt", "test"));
  }

  private static byte[] zip(Map<String, String> entries) throws IOException {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
      // Sorted names keep the file the same between runs.
      for (Map.Entry<String, String> entry : new TreeMap<>(entries).entrySet()) {
        zip.putNextEntry(new ZipEntry(entry.getKey()));
        zip.write(entry.getValue().getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
      }
    }
    return bytes.toByteArray();
  }
}
