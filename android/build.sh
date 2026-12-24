#!/usr/bin/env bash
# 手工打 APK（不依赖 gradle）。签名口令由 apksigner 提示输入，非交互构建用 KEBIAO_KS_PASS。
set -euo pipefail
cd "$(dirname "$0")"
shopt -s globstar nullglob

# 旧版的签名密钥就在 build/，不能清空该目录或在密钥丢失时静默换签。
KEYSTORE=build/debug.keystore
if [[ ! -s "$KEYSTORE" || ! -r "$KEYSTORE" ]]; then
  echo "请先恢复原签名密钥 android/$KEYSTORE，未生成新密钥。" >&2
  exit 1
fi

SDK="${SDK:-$(cd .. && pwd)/tools-sdk}"
# 自动挑最新 build-tools：旧版 d8 处理新 JDK 编译的匿名类会崩，36.1 起已修复。
BT=$(printf '%s\n' "$SDK"/build-tools/*/ | sort -V | tail -n 1)
BT=${BT%/}
JAR="$SDK/platforms/android-34/android.jar"
[[ -x "$BT/aapt2" ]] || { echo '没找到 build-tools，建议安装 36.1.0+' >&2; exit 1; }
[[ -f "$JAR" ]] || { echo "找不到 $JAR" >&2; exit 1; }
if [[ -n ${JAVA_HOME:-} ]]; then
  export PATH="$JAVA_HOME/bin:$PATH"
elif ! command -v javac >/dev/null; then
  export PATH="/snap/pycharm-community/current/jbr/bin:$PATH"
fi

echo "① 从源码生成离线编辑器"
node ../wf/jspack/bundle.mjs
[[ -s ../out/kebiao-app.html ]] || { echo '缺少离线编辑器' >&2; exit 1; }

# 只打包本次生成的单文件，忽略旧 assets/ 和旧 class、dex。
work=$(mktemp -d build/apk.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work"/{assets,classes,dex}
cp ../out/kebiao-app.html "$work/assets/index.html"

echo "② 编译并链接资源、清单和 assets"
"$BT/aapt2" compile --dir res -o "$work/res.zip"
"$BT/aapt2" link -o "$work/base.apk" -I "$JAR" \
  --manifest AndroidManifest.xml "$work/res.zip" -A "$work/assets" --auto-add-overlay

echo "③ 编译 Java"
javac --release 8 -encoding UTF-8 -cp "$JAR" -d "$work/classes" src/**/*.java

echo "④ dex（build-tools ${BT##*/}）"
"$BT/d8" --lib "$JAR" --min-api 24 --output "$work/dex" "$work"/classes/**/*.class

echo "⑤ 打包、对齐"
zip -q -X -j "$work/base.apk" "$work"/dex/classes*.dex
"$BT/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"

echo "⑥ 签名、验签"
password=()
if [[ -n ${KEBIAO_KS_PASS:-} ]]; then
  password=(--ks-pass env:KEBIAO_KS_PASS --key-pass env:KEBIAO_KS_PASS)
fi
apk=kebiao-app.apk
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-key-alias kebiao "${password[@]}" \
  --out "$work/$apk" "$work/aligned.apk"

# 验签失败或与原 APK 不同签名时，保留原 APK。
cert_digest() {
  "$BT/apksigner" verify --print-certs "$1" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p'
}
digest=$(cert_digest "$work/$apk")
[[ -n "$digest" ]] || { echo '无法读取签名证书' >&2; exit 1; }
if [[ -f ../out/$apk ]]; then
  previous=$(cert_digest "../out/$apk")
  [[ "$digest" == "$previous" ]] || { echo '签名与原 APK 不同，已停止替换。' >&2; exit 1; }
fi
echo "签名证书 SHA-256: $digest"
mv "$work/$apk" ../out/
if [[ -f "$work/$apk.idsig" ]]; then mv "$work/$apk.idsig" ../out/; fi
echo "✓ $(cd .. && pwd)/out/$apk  $(( $(stat -c%s "../out/$apk") / 1024 )) KB"
