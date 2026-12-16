#!/usr/bin/env bash
# Builds the C++ core with g++ and runs its checks. No other tool is needed.
# The .NET window needs Windows and the .NET SDK; see README.md.
set -u
cd "$(dirname "$0")"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
CXX=${CXX:-g++}
echo "Building the C++ core with $CXX ..."
"$CXX" -std=c++17 -Wall -Wextra -Werror -O1 -Icore -Icore/include \
  core/sakura/*.cpp core/CoreApi.cpp test/test_core.cpp -o "$WORK/test_core" || {
  echo "Build failed."
  exit 1
}
"$WORK/test_core"
