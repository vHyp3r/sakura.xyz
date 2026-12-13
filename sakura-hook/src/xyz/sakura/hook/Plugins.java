package xyz.sakura.hook;

import java.io.IOException;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.ServiceLoader;
import java.util.stream.Stream;

/** Loads extension jars from the plugins folder. A broken plugin never stops a run. */
public final class Plugins {
  private final List<HookPlugin> plugins;

  private Plugins(List<HookPlugin> plugins) {
    this.plugins = plugins;
  }

  public static Plugins load(Path directory) {
    List<HookPlugin> found = new ArrayList<>();
    if (directory != null && Files.isDirectory(directory)) {
      try (Stream<Path> entries = Files.list(directory)) {
        entries.filter((entry) -> entry.getFileName().toString().endsWith(".jar"))
            .sorted()
            .forEach((jar) -> loadJar(jar, found));
      } catch (IOException error) {
        System.err.println("Cannot read " + directory + ": " + error.getMessage());
      }
    }
    return new Plugins(found);
  }

  private static void loadJar(Path jar, List<HookPlugin> found) {
    try {
      URLClassLoader loader = new URLClassLoader(new URL[] {jar.toUri().toURL()}, Plugins.class.getClassLoader());
      for (HookPlugin plugin : ServiceLoader.load(HookPlugin.class, loader)) {
        found.add(plugin);
      }
    } catch (IOException | RuntimeException error) {
      System.err.println("Skipped plugin " + jar.getFileName() + ": " + error.getMessage());
    }
  }

  public int count() {
    return plugins.size();
  }

  public List<String> names() {
    return plugins.stream().map(HookPlugin::name).toList();
  }

  public void packInstalled(Pack pack, Path file) {
    for (HookPlugin plugin : plugins) {
      try {
        plugin.onPackInstalled(pack, file);
      } catch (RuntimeException error) {
        System.err.println("Plugin " + plugin.name() + " failed: " + error.getMessage());
      }
    }
  }
}
