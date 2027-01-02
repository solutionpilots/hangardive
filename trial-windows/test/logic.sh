#!/bin/sh
# The logic tests on a Mac, without Windows. Needs the .NET SDK (csc) and the .NET Framework 4.8 reference files:
#   DOTNET=<folder of the SDK> NET48=<.../build/.NETFramework/v4.8> test/logic.sh [a Debian 13 raw disk image]
# First the whole program is compiled against what the compiler of Windows would see (C# 5, .NET Framework 4.8), then the
# parts that need no Windows are run. With a disk image, the boot files are read out of it and checked against its package list.
set -e
cd "$(dirname "$0")/.."
: "${DOTNET:?}" "${NET48:?}"
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
O=$(mktemp -d); trap 'rm -rf "$O"' EXIT
CSC=$(ls "$DOTNET"/sdk/*/Roslyn/bincore/csc.dll | head -1)
REF=$(ls -d "$DOTNET"/packs/Microsoft.NETCore.App.Ref/*/ref/net*/ | head -1)
refs() { for f in "$@"; do printf -- '-r:%s ' "$f"; done; }

echo "--- the whole program, as on the PC"
"$DOTNET/dotnet" "$CSC" -nologo -noconfig -nostdlib -langversion:5 -warn:4 -warnaserror -platform:x64 -out:"$O/hdtrial.exe" \
  $(refs "$NET48/mscorlib.dll" "$NET48/System.dll" "$NET48/System.Core.dll" "$NET48/System.ServiceProcess.dll" "$NET48/System.Management.dll") \
  -resource:config/vm-uefi.json,vm-uefi.json -resource:config/vm-kernel.json,vm-kernel.json src/*.cs
echo compiled

echo "--- the logic"
"$DOTNET/dotnet" "$CSC" -nologo -noconfig -nostdlib -langversion:5 -out:"$O/logic.dll" $(refs "$REF"*.dll) \
  src/Logic.cs src/Ext4.cs src/Native.cs src/Tests.cs test/TestMain.cs
V=$("$DOTNET/dotnet" --list-runtimes | awk '/Microsoft.NETCore.App/ {v=$2} END {print v}')
printf '{"runtimeOptions":{"tfm":"net%s","framework":{"name":"Microsoft.NETCore.App","version":"%s"}}}' "${V%.*}" "$V" > "$O/logic.runtimeconfig.json"
"$DOTNET/dotnet" "$O/logic.dll"
[ -z "$1" ] || { mkdir "$O/boot"; "$DOTNET/dotnet" "$O/logic.dll" boot "$1" "$O/boot"; }
