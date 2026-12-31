#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
BASE=$PWD
TOOLS=$BASE/.tmp/tools
OUT=$BASE/.tmp/android
SDK=${ANDROID_SDK_ROOT:-$TOOLS/sdk}
TOOLS_VERSION=${HELIU_BUILD_TOOLS:-android-15}
BUILD=$SDK/build-tools/$TOOLS_VERSION
JAR=$SDK/platforms/android-35/android.jar
DATA=${HELIU_DATA:-$HOME/.local/share/heliu}
KEYDIR=${HELIU_SIGNING:-$DATA/signing}
export JAVA_HOME=${JAVA_HOME:-$TOOLS/jdk}
export PATH="$JAVA_HOME/bin:$PATH"
test -f "$JAR" && test -f "$BUILD/lib/apksigner.jar" || { echo "请指定 Android SDK 35 和 Build Tools 35 的路径"; exit 1; }
test -f "$BASE/dist/web/app.js" || { echo "请先运行 npm run build"; exit 1; }
test -f "$TOOLS/zxing.jar" && test -f "$TOOLS/zxing.LICENSE" || { echo '请先执行 ./scripts/fetch-build-tools.sh android'; exit 1; }
mkdir -p "$OUT" "$KEYDIR" "$OUT/tmp" "$OUT/home" "$OUT/assets" "$BASE/dist/clients"
node scripts/client-profile.mjs "$OUT"
export HOME="$OUT/home" TMPDIR="$OUT/tmp" ANDROID_USER_HOME="$OUT/home/.android"
JAVA_FLAGS=(-Xmx420m -XX:ActiveProcessorCount=2 "-Duser.home=$HOME" "-Djava.io.tmpdir=$TMPDIR")
if [[ ! -e "$KEYDIR/heliu.p12" && ! -e "$KEYDIR/password" ]];then
  openssl rand -hex 32 > "$KEYDIR/password"
  keytool -J-Duser.home="$HOME" -genkeypair -keystore "$KEYDIR/heliu.p12" -storetype PKCS12 \
    -storepass:file "$KEYDIR/password" -alias heliu -keyalg RSA -keysize 3072 \
    -sigalg SHA256withRSA -validity 12000 -dname "CN=Heliu Private Releases, OU=Agent Room"
fi
test -r "$KEYDIR/password" && test -r "$KEYDIR/heliu.p12" || { echo "签名密钥不完整，操作已停止"; exit 1; }
mkdir -p "$OUT"/{classes,dex}
find "$OUT/classes" -name '*.class' -delete
rm -f "$OUT/assets/server.crt"
cp dist/web/{app.js,app.css,index.html,icon.svg} "$OUT/assets/"
cp dist/web-NOTICE.txt "$OUT/assets/NOTICE.txt"
printf '\n\nZXing core 3.5.4\n' >> "$OUT/assets/NOTICE.txt"
cat "$TOOLS/zxing.LICENSE" >> "$OUT/assets/NOTICE.txt"
"$BUILD/aapt2" compile --dir clients/android/res -o "$OUT/res.zip"
"$BUILD/aapt2" link -o "$OUT/base.apk" -I "$JAR" --manifest clients/android/AndroidManifest.xml -A "$OUT/assets" "$OUT/res.zip"
javac -J-Xmx300m -J-XX:ActiveProcessorCount=2 -J-Duser.home="$HOME" -encoding UTF-8 -Xlint:-options -source 8 -target 8 -bootclasspath "$JAR" -classpath "$BUILD/core-lambda-stubs.jar:$TOOLS/zxing.jar" -d "$OUT/classes" "$OUT/Profile.java" clients/android/src/*.java
jar -J-Duser.home="$HOME" cf "$OUT/code.jar" -C "$OUT/classes" .
java "${JAVA_FLAGS[@]}" -cp "$BUILD/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$JAR" --output "$OUT/dex" "$OUT/code.jar" "$TOOLS/zxing.jar"
python3 - "$OUT" <<'PY'
from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
import sys
out=Path(sys.argv[1])
with ZipFile(out/'base.apk','a') as apk:
    apk.write(out/'dex/classes.dex','classes.dex',compress_type=ZIP_DEFLATED)
PY
"$BUILD/zipalign" -f -p 4 "$OUT/base.apk" "$OUT/aligned.apk"
APK=$BASE/dist/clients/Heliu-Android.apk
java "${JAVA_FLAGS[@]}" -jar "$BUILD/lib/apksigner.jar" sign --ks "$KEYDIR/heliu.p12" --ks-key-alias heliu \
  --ks-pass "file:$KEYDIR/password" --v4-signing-enabled false --out "$APK" "$OUT/aligned.apk"
java "${JAVA_FLAGS[@]}" -jar "$BUILD/lib/apksigner.jar" verify --verbose --print-certs "$APK"
"$BUILD/zipalign" -c -p 4 "$APK"
"$BUILD/aapt2" dump badging "$APK" | sed -n '1,8p'
sha256sum "$APK"
