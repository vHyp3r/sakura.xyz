package xyz.sakura.hook;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.imageio.ImageIO;
import javax.swing.SwingUtilities;

/** Loads catalog thumbnails in the background and keeps a small copy of each. */
final class Thumbnails {
  private static final long MAX_BYTES = 4L * 1024 * 1024;
  private static final int MAX_PIXELS = 72;

  /** The colours the prototype uses for the initials of a pack with no image. */
  private static final Color[] TINTS = {
      new Color(0xec4899), new Color(0x38bdf8), new Color(0x94a3b8),
      new Color(0xa78bfa), new Color(0x34d399), new Color(0xfbbf24),
  };

  private final String base;
  private final HttpClient client = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(8))
      .followRedirects(HttpClient.Redirect.NORMAL)
      .build();
  private final ExecutorService pool = Executors.newFixedThreadPool(2, task -> {
    Thread thread = new Thread(task, "sakura-thumbnail");
    thread.setDaemon(true);
    return thread;
  });
  private final Map<String, BufferedImage> ready = new HashMap<>();
  private final Set<String> pending = new HashSet<>();
  private final Set<String> failed = new HashSet<>();
  private final Runnable onLoaded;

  /** The runnable runs on the event thread after an image arrives or fails. */
  Thumbnails(String baseUrl, Runnable onLoaded) {
    this.base = baseUrl.replaceAll("/+$", "");
    this.onLoaded = onLoaded;
  }

  /** The image when it is ready, else null; a new path starts one download. */
  BufferedImage image(String path) {
    String url = absolute(path);
    if (url == null) return null;
    BufferedImage cached = ready.get(url);
    if (cached != null) return cached;
    if (failed.contains(url) || pending.contains(url)) return null;
    pending.add(url);
    pool.submit(() -> {
      BufferedImage image = fetch(url);
      SwingUtilities.invokeLater(() -> {
        pending.remove(url);
        if (image == null) {
          failed.add(url);
        } else {
          ready.put(url, image);
        }
        onLoaded.run();
      });
    });
    return null;
  }

  /** A refresh tries the images that failed before. */
  void reset() {
    failed.clear();
  }

  /** Two letters from the name, the same rule as the prototype. */
  static String initials(String name) {
    if (name == null || name.isBlank()) return "?";
    StringBuilder out = new StringBuilder();
    for (String word : name.trim().split("\\s+")) {
      if (Character.isLetter(word.charAt(0))) out.append(Character.toUpperCase(word.charAt(0)));
      if (out.length() == 2) break;
    }
    // A name such as "32x" has no leading letter; use its first character.
    return out.length() == 0 ? String.valueOf(Character.toUpperCase(name.trim().charAt(0))) : out.toString();
  }

  /** The same pack keeps the same colour between runs. */
  static Color tint(String key) {
    return TINTS[Math.floorMod(key == null ? 0 : key.hashCode(), TINTS.length)];
  }

  /** A site path becomes a full URL; a full URL is used as it is. */
  private String absolute(String path) {
    if (path == null || path.isBlank()) return null;
    String value = path.trim();
    if (value.startsWith("http://") || value.startsWith("https://")) return value;
    return value.startsWith("/") ? base + value : null;
  }

  private BufferedImage fetch(String url) {
    try {
      HttpRequest request = HttpRequest.newBuilder(URI.create(url))
          .header("User-Agent", SakuraApi.USER_AGENT)
          .timeout(Duration.ofSeconds(15))
          .GET()
          .build();
      HttpResponse<InputStream> response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
      try (InputStream body = response.body()) {
        if (response.statusCode() != 200) return null;
        byte[] bytes = body.readNBytes((int) MAX_BYTES + 1);
        if (bytes.length > MAX_BYTES) return null;
        BufferedImage image = ImageIO.read(new ByteArrayInputStream(bytes));
        return image == null ? null : shrink(image);
      }
    } catch (Exception error) {
      return null;
    }
  }

  // The table draws 28 pixels, so keep a small copy and drop the rest.
  private static BufferedImage shrink(BufferedImage image) {
    double factor = Math.min(1.0, MAX_PIXELS / (double) Math.max(image.getWidth(), image.getHeight()));
    int width = Math.max(1, (int) Math.round(image.getWidth() * factor));
    int height = Math.max(1, (int) Math.round(image.getHeight() * factor));
    BufferedImage small = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
    Graphics2D g = small.createGraphics();
    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
    g.drawImage(image, 0, 0, width, height, null);
    g.dispose();
    return small;
  }
}
