# Sakura.hook

A pack hub for Minecraft that connects to sakura.xyz. It lists the gallery,
downloads a pack, and puts the file in the folder the game reads from.

```
sakura-hook/
├── build.sh                       build with the JDK only
├── test.sh                        checks against a stub catalog
├── test/
│   └── StubCatalog.java           the stub catalog test.sh starts
├── prototype/                     clickable design prototype
│   ├── index.html                 window: catalog and installed views
│   ├── ideas.html                 detail, updates and filters ideas
│   ├── theme.css                  shared look for both pages
│   ├── catalog.css                styles for the window page
│   ├── ideas.css                  styles for the ideas page
│   └── screenshots/
├── src/xyz/sakura/hook/
│   ├── Main.java                  entry point
│   ├── Cli.java                   --list, --install, --paths
│   ├── SakuraHookWindow.java      desktop window
│   ├── ThumbCell.java             pack thumbnail or coloured initials
│   ├── Thumbnails.java            thumbnail cache for the catalog
│   ├── SakuraApi.java             catalog and download
│   ├── Targets.java               Java and Bedrock folders
│   ├── Config.java                settings and install history
│   ├── Installs.java              reads installed.txt
│   ├── HookPlugin.java            extension interface
│   ├── Plugins.java               loads jars from ~/.sakura-hook/plugins
│   ├── Pack.java                  one catalog row
│   ├── PackArchive.java           checks a download before it is installed
│   ├── Updates.java               compares an install with the catalog
│   └── Json.java                  small JSON reader
└── dist/SakuraHook.jar            built file
```

## Build and run

```bash
./build.sh
java -jar dist/SakuraHook.jar                 # window
java -jar dist/SakuraHook.jar --list sakura   # search the catalog
java -jar dist/SakuraHook.jar --paths         # show every install folder
java -jar dist/SakuraHook.jar --install <pack id> --target bedrock
java -jar dist/SakuraHook.jar --installed     # the install history
java -jar dist/SakuraHook.jar --updates       # which installs have a newer file
java -jar dist/SakuraHook.jar --update 1      # download the newer file for install 1
java -jar dist/SakuraHook.jar --update all    # update every install that is behind
java -jar dist/SakuraHook.jar --open 1        # open the folder of install 1
```

The build uses `javac` and `jar` from JDK 17 or newer. The client has no
third-party dependencies.

## Test

```bash
./test.sh
```

`test.sh` builds the client, starts `test/StubCatalog.java` on a free port and runs
the jar against it. The stub builds its own small pack files, so the checks need no
network, no site and no database. It covers:

- a good Java pack installs, and one file lands in the folder;
- a good Bedrock pack, with `manifest.json`, installs for the `bedrock` target as
  a `.mcpack` file;
- an archive without `pack.mcmeta` is refused for a Java target, and an archive
  without `manifest.json` is refused for the `bedrock` target, each with no file
  and no history line;
- a download whose size does not match the catalog `fileSize` is refused;
- a download that stops before the length the server promised is refused;
- an update moves the history line to the new file, removes the old file, and
  leaves one line and one pack file;
- a failed update leaves `installed.txt` byte-identical, keeps the pack file,
  leaves no `.part` file in the pack folder and no `.tmp` file beside
  `installed.txt`, and prints the reason. That is the guarantee the temp-file
  rewrite is for.

Each check prints `ok` or `FAIL` with the output that failed. The script exits
with 1 when a check fails, so it can run before a commit.

## Catalog view

The Catalog view has a thumbnail column. The client downloads each pack image
in the background and keeps a small copy. A pack with no image, or an image
that does not load, shows two coloured initials instead, as in the prototype.
The colour comes from the pack id, so a pack keeps its colour between runs.
The catalog endpoint gives a site path such as `/packs/<id>/thumbnail` or a full
URL in `thumbnailUrl`, and gives null when a pack has no image.

Each row also carries `updatedAt`, the time the site last changed the pack. The
client uses it to compare an install with the catalog.

The client reads the first 100 packs of the catalog. When an installed pack is
not in that page, the client asks for that pack by id (`/api/packs/<id>`), so an
older pack is still compared. Only a pack the catalog says it has no record of
shows as `not listed`. If the by-id request fails, the row says `check failed`
and the client prints the reason: it does not call the pack missing.

## Targets

| Key | Game | File | Folder |
| --- | --- | --- | --- |
| `java` | Java Edition | `.zip` | `.minecraft/resourcepacks` |
| `bedrock` | Bedrock, Windows | `.mcpack` | `com.mojang/resource_packs` |
| `android` | Bedrock, Android | `.mcpack` | phone storage, copy by hand |
| `ios` | Bedrock, iOS | `.mcpack` | app sandbox, share from Files |

The Java target uses the pack's Java file. If a pack has no Java file, the
client says so and stops; it does not rename a Bedrock pack and hope.

## Download checks

The client checks a download before it moves it into place, because an update
replaces the old file and removes it:

- the archive must start like a ZIP and open as one;
- a Java target needs `pack.mcmeta` at the top level, and a Bedrock target needs
  `manifest.json` there;
- the number of bytes must match the length the server sent, and the size the
  catalog gives for the pack.

A file that fails a check is deleted, and the client prints the reason, for
example `The download is not a Java Edition pack: it has no pack.mcmeta at the
top level. The file was not installed.` The pack you had stays as it was.

The catalog's `fileSize` is the size of the main pack file. When a pack has its
own Java file, the site does not give that file's size, so a Java download is
compared with the length the server sends instead.

A desktop machine cannot write into an Android or iOS app folder. For those two
targets the client prints the path to use, and `--dir` accepts a folder you can
reach, such as a phone mounted over USB. This is the honest limit of a desktop
tool.

## Prototype

`prototype/index.html` is a clickable prototype of the window. It uses sample
rows, not the live catalog, so it works without a server or a database.

Both pages link `theme.css` first and then their own file (`catalog.css` or
`ideas.css`). The colours, frame, title bar, tabs, chips, tags and buttons live
in `theme.css` only, so the two pages cannot drift apart. It shows
the same parts as the Java window: the Catalog and Installed views, search, sort,
the pack row, the target picker, the folder, the install button and the activity
log.

```bash
python3 -m http.server 3001   # from the project root, then open
                              # http://localhost:3001/sakura-hook/prototype/
```

Screenshots of the prototype are in `prototype/screenshots/`. They record the
state that the Swing window should match. The prototype is a design target, not
a second client.

`prototype/ideas.html` holds three newer ideas, taken from the site pages:

- **Pack detail** like the site's pack page: a large preview, description, tags,
  editions, rating and the install button.
- **Updates**: compares each line of `installed.txt` with the catalog and offers
  the newer file. The client does this for real with `--updates` and with the
  Update column in the Installed view.
- **Filters**: edition, resolution and tag chips, plus saved views.

Open it the same way and use the tabs at the top of the window.

## Installed view

The window has two views: **Catalog** and **Installed**. The Installed view reads
`~/.sakura-hook/installed.txt` and shows one row per install, newest first: the
pack, the update state, the target, the date and the folder. The Update column
compares the install time with the catalog's `updatedAt`, and says `current`,
`newer file`, `not listed` or `check failed`. Select a row and press **Open folder**
(or double-click the row) to open that folder in the file manager. A folder that
no longer exists is marked `(missing)` and the button stays off.

The update check runs when the window opens. Until it answers, the window title
says only `Sakura.hook <version>`. When it does, the title reads
`Sakura.hook <version> · 2 newer files` and the tab reads `Installed (5 · 2 newer)`,
so the count shows without a click.

Select a row that says `newer file` and press **Update pack**. The client downloads
the catalog file into the same folder, removes the file it replaced and moves that
history line to the new file, so the row reads `current` afterwards. A pack that
changed its file name keeps no second copy, so the game cannot load it twice. The
log says `Removed the old file: <path>`, or why the file stayed. The button stays
off for a row that is `current`, `not listed` or `check failed`, and its tooltip
says why.

An update fails without touching your files when the catalog has no record of the
pack, when the catalog does not answer, or when the install folder is gone. The
client then writes the reason to the log and the row keeps its old state. It never
says `current` after a download that did not happen.

The same list is on the command line:

```bash
java -jar dist/SakuraHook.jar --installed        # list, newest first
java -jar dist/SakuraHook.jar --updates          # check every row against the catalog
java -jar dist/SakuraHook.jar --update 2         # update row 2 of the --updates list
java -jar dist/SakuraHook.jar --update all       # update every row that is behind
java -jar dist/SakuraHook.jar --update all --dry-run  # only list what that would download
java -jar dist/SakuraHook.jar --open 2           # open row 2
java -jar dist/SakuraHook.jar --open latest      # open the newest row
java -jar dist/SakuraHook.jar --open <pack id>   # open by pack id
```

`--update` takes the number from the `--updates` list, `all`, or a pack id. It
downloads the newer file, replaces that install and removes the old file, so one
pack is not left in the folder twice. A file that the client cannot remove is
named in the output with `Could not remove the old file: <path>`, so you know the
game may load both copies. When a download fails it
prints `Update failed for <name>: <reason>` and exits with 1. A row the catalog
could not answer for is named with its reason, and it is left alone.
`--update all` first lists every file it would download, with the size the catalog
gives and the catalog's date, so you can see the amount before it starts. Add
`--dry-run` to get that list and stop: nothing is downloaded and no file is
replaced or removed.

```bash
java -jar dist/SakuraHook.jar --update all --dry-run   # the list only
```
 For a
Java target the catalog gives no size, because the download is the pack's own Java
file, so those rows show `-`. Then it downloads them, skips a row that is
`not listed` or `check failed`, and lists those rows so you can see what was not
updated.

`--open` prints the pack, the target and the folder first, so you still see the
path when no file manager is available.

## Settings and history

`~/.sakura-hook/config.properties` holds the catalog URL, the last target and
the chosen folders. `~/.sakura-hook/installed.txt` gets one line per install.
`SAKURA_HOOK_HOME` moves both.

## Plugins

A jar in `~/.sakura-hook/plugins` that lists an implementation of
`xyz.sakura.hook.HookPlugin` in `META-INF/services/xyz.sakura.hook.HookPlugin`
loads at start. `onPackInstalled(Pack, Path)` runs after each install. A plugin
that throws is reported and skipped; it never stops an install.

## What this is not

Sakura.hook is a pack manager. It does not touch a running game, and it has no
injection, no memory hooks, and no cheats. It also has no console proxy, and it
does not repackage Minecraft for Android or iOS: those files are Minecraft
itself, and copying them is piracy.

The site already has the mobile shell (`mobile-shell/`, `capacitor.config.json`)
and a Java-to-Bedrock converter. Those are the supported paths for phones.

For consoles, the supported path is a server operator running Geyser
(https://geysermc.org) next to a Java server, which lets Bedrock players join a
Java world. That is a server-side bridge, not a client modification.

Java client features (HUD, keybinds, cosmetics) belong in a Fabric or NeoForge
mod. That is the supported way to load code into Java Edition.
