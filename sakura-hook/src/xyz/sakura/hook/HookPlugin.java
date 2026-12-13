package xyz.sakura.hook;

import java.nio.file.Path;

/**
 * A hook that runs inside Sakura.hook. A jar in {@code ~/.sakura-hook/plugins}
 * that lists an implementation in {@code META-INF/services/xyz.sakura.hook.HookPlugin}
 * is loaded at start, and its callbacks run after an install.
 */
public interface HookPlugin {
  /** A short name shown in the log. */
  default String name() {
    return getClass().getSimpleName();
  }

  /** Called after a pack file is written to disk. Do not throw. */
  default void onPackInstalled(Pack pack, Path installedFile) {
    // Most hooks only care about a later event.
  }
}
