package xyz.sakura.hook;

import java.awt.GraphicsEnvironment;

/** Entry point of Sakura.hook. */
public final class Main {
  public static final String VERSION = "0.1.0";

  private Main() {
  }

  public static void main(String[] args) {
    boolean wantsWindow = args.length == 0;
    for (String arg : args) {
      if ("--gui".equals(arg)) wantsWindow = true;
    }

    if (wantsWindow) {
      if (GraphicsEnvironment.isHeadless()) {
        System.err.println("No display is available here, so the window cannot open.");
        System.err.println("Use --list or --install instead. Run with --help for the options.");
        System.exit(2);
      }
      SakuraHookWindow.show(Config.load());
      return;
    }

    System.exit(Cli.run(args));
  }
}
