# Sakura Bedrock Client (native Windows)

A native Windows client for the sakura.xyz hub, for Minecraft Bedrock packs. It
lists the catalog, installs `.mcpack` files into the Bedrock pack folder, keeps
the install history and updates a pack when the catalog has a newer file.

The client is two parts in one project:

- the **C++17 core** in `core/sakura/` (`.h` and `.cpp` modules) does the work:
  reading the catalog answer, checking an archive, naming and placing the file,
  the history, the update compare and finding the Bedrock folders;
- the **.NET 8 WinForms window** in `app/` is the window and the HTTP layer.
  It calls the core through a small C interface (`core/include/sakura_core.h`)
  with P/Invoke, and the build copies `sakura_core.dll` beside the app.

```
bedrock-client/
├── build.bat                      Windows: C++ core DLL, then the .NET app
├── test.sh                        Linux: builds the C++ core with g++ and runs the checks
├── core/
│   ├── include/sakura_core.h      C interface for the .NET window
│   ├── CoreApi.cpp                JSON in, JSON out
│   └── sakura/
│       ├── Json.h / Json.cpp      small JSON reader
│       ├── Catalog.h / Catalog.cpp  Pack rows, list and by-id answers
│       ├── Archive.h / Archive.cpp  ZIP check, manifest.json at the top level
│       ├── History.h / History.cpp  installed.txt read, add, replace
│       ├── Install.h / Install.cpp  safe file name, place the pack, remove the old file
│       ├── Loader.h / Loader.cpp    the loader for each Windows Bedrock version
│       ├── Updates.h / Updates.cpp  newer file / current / not listed / unknown
│       └── MoveFile.h             replace-by-move on Windows and POSIX
├── app/
│   ├── Sakura.Client.csproj
│   ├── Program.cs
│   ├── MainForm.cs                the window: Catalog and Installed tabs
│   ├── Core.cs                    P/Invoke to sakura_core.dll
│   ├── Api.cs                     catalog, by-id and download over HTTP
│   └── Settings.cs                shared history location
└── test/
    └── test_core.cpp              checks for the C++ core and the C interface
```

## Bedrock features moved to C++

These are the Bedrock parts of `sakura-hook/`, written again as C++ modules:

| Feature | Java client | This client |
| --- | --- | --- |
| Catalog list and search | `SakuraApi`, `Pack`, `Json` | `Catalog.cpp`, `Json.cpp` (`Api.cs` does HTTP) |
| Archive check | `PackArchive` | `Archive.cpp` |
| Install and file name | `SakuraApi.download`, `Pack.fileName` | `Install.cpp` |
| History (`installed.txt`) | `Config`, `Installs` | `History.cpp` |
| Update state | `Updates` | `Updates.cpp` |
| Bedrock folders | `Targets.windowsBedrock` | `Loader.cpp` |

The history keeps the Java client's format and folder: one line per install in
`~/.sakura-hook/installed.txt`, or under `SAKURA_HOOK_HOME` when it is set. Both
clients read the same list. The Installed tab shows only the `bedrock` rows, so a
Java or phone row that `sakura-hook` wrote is never updated here. An update goes
to the folder the install lives in, not to the folder picked in the box. The
catalog URL is `https://sakura.xyz`; put another URL in
`~/.sakura-hook/native-api.txt` to change it.

The download checks are the same ones as the Java client: the file must start
like a ZIP, the byte count must match `Content-Length` and the catalog
`fileSize`, and a Bedrock pack must hold `manifest.json` at the top level. A
file that fails a check is deleted and the pack you had stays as it was. An
update lands on the same file name, moves the history line to the new file and
then removes the old file.

## The loader for each version

Bedrock for Windows keeps packs in a folder for each version and profile. The
loader in `Loader.cpp` finds each folder the game itself uses:

| Version | Folder |
| --- | --- |
| Bedrock Launcher | `%APPDATA%\Minecraft Bedrock\Users\<profile>\games\com.mojang\resource_packs` (one per profile, `Shared` first) |
| Minecraft for Windows (Store) | `%LOCALAPPDATA%\Packages\Microsoft.MinecraftUWP_8wekyb3d8bbwe\LocalState\games\com.mojang\resource_packs` |
| Minecraft Preview | `%LOCALAPPDATA%\Packages\Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe\LocalState\games\com.mojang\resource_packs` |

The window lists the folders it finds in the **Bedrock version** box. **Open pack
folder** opens the chosen one. On a PC with no Bedrock folder yet, the launcher
`Shared` folder is the default and is created when you install.

This is a pack manager. The loader only reads and writes the pack folders. It
does not start, open or change the game: no injection, no memory hooks and no
cheats, the same rule as `sakura-hook/`.

## Build

On Windows, open an **x64 Native Tools Command Prompt for VS** (it has `cl.exe`
for x64) and install the .NET 8 SDK, then run:

```bat
bedrock-client\build.bat
```

The app is x64, so the DLL must be x64 too. From a plain Developer Command
Prompt `build.bat` calls `vcvars64.bat` to switch to the x64 tools, and stops
with a message when only the x86 tools are installed.

It builds `core\bin\sakura_core.dll` with `cl`, then builds the window with
`dotnet build`, which copies the DLL beside `SakuraBedrockClient.exe`:

```
core\bin\sakura_core.dll
app\bin\Release\net8.0-windows\SakuraBedrockClient.exe
```

If `sakura_core.dll` is missing when the app starts, or cannot load (for
example, it was built for another CPU type), the app shows a message with the
folder it expects the DLL in and how to build it, then closes. It does not
start the window without the core.

## Test

```bash
./bedrock-client/test.sh
```

The script builds the C++ core with `g++ -std=c++17 -Wall -Wextra -Werror` and
runs `test/test_core.cpp`; no network and no Windows are needed. It covers the
catalog parse, the archive check (good pack, nested manifest, no manifest, not
a ZIP, empty file), the file name, install, the history add and atomic replace,
the old-file removal, the update states, the version loader against a fake
`APPDATA` tree, and the C interface the window calls. It has 27 checks.

The .NET app builds with the .NET 8 SDK, on Windows or on Linux
(`EnableWindowsTargeting` is set in the project):

```bash
dotnet build bedrock-client/app/Sakura.Client.csproj -c Release
```

It has been checked on Linux with .NET 8.0.428: `dotnet build` gave 0 warnings
and 0 errors. `Core.cs` and `Api.cs` were also run on Linux against a stub
catalog, with the core built as a shared library (`sakura_core.dll`): catalog
list, by-id lookup, a 404 by id, download and install, a size that does not
match the catalog, a ZIP without `manifest.json`, a cut-off download, and no
temp file left behind. All of those behaved as the Java client does.

The `_WIN32` code paths were compiled and linked for Windows with the
llvm-mingw 20261215 toolchain (clang 23, UCRT, `-Wall -Wextra -Werror`):
`sakura_core.dll` came out as a PE32+ DLL with the nine `sakura_*` exports, and
the Windows test exe built too. The DLL imports `MoveFileExW`, so the Windows
replace path is in the binary.

What has not been run here: `build.bat` itself (it needs `cl.exe`), the WinForms
window (this machine has no Windows and no display), and the Windows test exe
(no Wine). Run `build.bat` and the window on a Windows PC and check: catalog
loads, the Bedrock version box lists the folders, install writes the `.mcpack`,
install again / update replaces it, and the title shows the newer count.

## What it does not do

- It has no Java target; `sakura-hook` handles Java and Bedrock.
- It has no pack thumbnails in the list yet.
- It has no dry-run list of an update; the Java client has `--update all
  --dry-run`.
