#!/bin/sh
# Builds the window of the editor for Windows (README.md), on any system with the SDK of .NET:
#   sh app/window/build.sh OUT
# OUT gets what lies beside the folder "app" of the packed editor, and OUT/notices whose the parts are. Two packages are
# fetched, each by its sum: the WebView2 library, and what .NET Framework 4.8 offers, which only the compiler reads.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$1"
out=$(cd "$1" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The sums are those of the package's page at nuget.org.
fetch() {
	curl -fsSL --retry 5 --retry-all-errors -o "$work/$1.zip" "https://api.nuget.org/v3-flatcontainer/$1/$2/$1.$2.nupkg"
	sum=$(openssl dgst -sha512 -binary "$work/$1.zip" | base64 | tr -d '\n')
	[ "$sum" = "$3" ] || { echo "$1 $2 has another sum: $sum" >&2; exit 1; }
	unzip -q -o "$work/$1.zip" -d "$work/$4"
}
fetch microsoft.web.webview2 1.0.4443.33 'iNDOkbiSHNefKVZGSZcs6gMuyCIAd874TL/OIjkQV0Bh40VZDe08eBF/DNA1DAWnvnQqpVyHbj2LGdP4NKpwOQ==' webview
fetch microsoft.netframework.referenceassemblies.net48 1.0.3 'XWKgyeNadNcTQaIVvQB8BrdCNrEar6fo/de1OdQRZ9HFy0jcBSaM8IV5q64ZampsSnC8AlTsACaGZUuoFw41RA==' net48

compiler=$(find "$(dirname "$(readlink -f "$(command -v dotnet)")")/sdk" -path "*/Roslyn/bincore/csc.dll" | sort -V | tail -1)
net=$work/net48/build/.NETFramework/v4.8
view=$work/webview/lib/net462
dotnet "$compiler" /nologo /noconfig /nostdlib+ /target:winexe /platform:x64 /optimize+ /deterministic+ /langversion:latest \
	"/pathmap:$here=." "/out:$out/bopcut.exe" "/win32icon:$here/../bopcut.ico" "/win32manifest:$here/app.manifest" \
	"/r:$net/mscorlib.dll" "/r:$net/System.dll" "/r:$net/System.Core.dll" "/r:$net/System.Drawing.dll" "/r:$net/System.Windows.Forms.dll" "/r:$net/System.Runtime.Serialization.dll" "/r:$net/System.Xml.dll" \
	"/r:$view/Microsoft.Web.WebView2.Core.dll" "/r:$view/Microsoft.Web.WebView2.WinForms.dll" "$here"/*.cs

cp "$here/bopcut.exe.config" "$view/Microsoft.Web.WebView2.Core.dll" "$view/Microsoft.Web.WebView2.WinForms.dll" "$work/webview/build/native/x64/WebView2Loader.dll" "$out"
mkdir -p "$out/notices"
cp "$work/webview/LICENSE.txt" "$out/notices/webview2-LICENSE.txt"
cp "$work/webview/NOTICE.txt" "$out/notices/webview2-NOTICE.txt"
ls -l "$out"
