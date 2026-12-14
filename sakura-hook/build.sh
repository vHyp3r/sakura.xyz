#!/usr/bin/env bash
# Builds dist/SakuraHook.jar with the JDK only. No Gradle, no Maven, no downloads.
set -euo pipefail
cd "$(dirname "$0")"

JAVAC="${JAVAC:-javac}"
JAR="${JAR:-jar}"

rm -rf build dist
mkdir -p build/classes dist
find src -name '*.java' | sort > build/sources.txt
"$JAVAC" --release 17 -Xlint:all -d build/classes @build/sources.txt
"$JAR" --create --file dist/SakuraHook.jar --main-class xyz.sakura.hook.Main -C build/classes .
echo "Built dist/SakuraHook.jar"
