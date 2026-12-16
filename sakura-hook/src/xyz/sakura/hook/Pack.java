package xyz.sakura.hook;

import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** One texture pack from the sakura.xyz catalog. */
public final class Pack {
  public final String id;
  public final String name;
  public final String description;
  public final String resolution;
  public final String category;
  public final List<String> tags;
  public final String uploader;
  public final String thumbnailUrl;
  public final long downloads;
  public final long fileSize;
  public final double ratingAverage;
  public final int ratingCount;
  public final boolean hasJavaFile;
  /** Null when the catalog does not say when the pack last changed. */
  public final Instant updatedAt;

  private Pack(Map<String, Object> row) {
    id = text(row, "id");
    name = text(row, "name");
    description = text(row, "description");
    resolution = text(row, "resolution");
    category = text(row, "category");
    tags = row.get("tags") instanceof List ? castList(row.get("tags")) : List.of();
    uploader = text(row, "uploader");
    thumbnailUrl = text(row, "thumbnailUrl");
    downloads = Math.round(number(row, "downloads"));
    fileSize = Math.round(number(row, "fileSize"));
    ratingAverage = number(row, "ratingAverage");
    ratingCount = (int) Math.round(number(row, "ratingCount"));
    hasJavaFile = Boolean.TRUE.equals(row.get("hasJavaFile"));
    updatedAt = instant(row, "updatedAt");
  }

  static Pack from(Map<String, Object> row) {
    return new Pack(row);
  }

  /** The file name holds only characters that every file system accepts. */
  String fileName(String extension) {
    String clean = name.toLowerCase(Locale.ROOT)
        .replaceAll("[^a-z0-9._ -]", "-")
        .replaceAll("-{2,}", "-")
        .replaceAll("^[. -]+", "")
        .replaceAll("[. -]+$", "")
        .trim();
    if (clean.isEmpty()) clean = "sakura-pack";
    if (clean.length() > 48) clean = clean.substring(0, 48).trim();
    return clean + "-" + id.substring(Math.max(0, id.length() - 6)) + extension;
  }

  /** A byte count as a short label, for a table or a message. */
  static String size(long bytes) {
    if (bytes < 1024) return bytes + " B";
    double kb = bytes / 1024.0;
    if (kb < 1024) return String.format(Locale.ROOT, "%.1f KB", kb);
    return String.format(Locale.ROOT, "%.1f MB", kb / 1024);
  }

  boolean matches(String query) {
    String needle = query.toLowerCase(Locale.ROOT);
    return name.toLowerCase(Locale.ROOT).contains(needle)
        || description.toLowerCase(Locale.ROOT).contains(needle)
        || category.toLowerCase(Locale.ROOT).contains(needle)
        || uploader.toLowerCase(Locale.ROOT).contains(needle);
  }

  private static String text(Map<String, Object> row, String key) {
    Object value = row.get(key);
    return value == null ? "" : String.valueOf(value);
  }

  /** An ISO 8601 time from the catalog, or null when it is missing or bad. */
  private static Instant instant(Map<String, Object> row, String key) {
    String value = text(row, key);
    if (value.isBlank()) return null;
    try {
      return Instant.parse(value);
    } catch (RuntimeException error) {
      return null;
    }
  }

  private static double number(Map<String, Object> row, String key) {
    Object value = row.get(key);
    if (value instanceof Number) return ((Number) value).doubleValue();
    try {
      return Double.parseDouble(String.valueOf(value));
    } catch (RuntimeException error) {
      return 0;
    }
  }

  @SuppressWarnings("unchecked")
  private static List<String> castList(Object value) {
    return (List<String>) value;
  }

  @Override
  public String toString() {
    return name + " [" + resolution + "] by " + uploader;
  }
}
