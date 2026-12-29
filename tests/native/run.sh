#!/usr/bin/env bash
# Run with a JDK and a test-only implementation of Android's org.json API.
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_JSON_JAR:?Specify the absolute path of the Android JSON jar.}"
work="$(mktemp -d)"
code=../../app/src/main/java/app/luma/wallet
javac -cp "$ANDROID_JSON_JAR" -d "$work" MainActivity.java "$code/QuoteReturn.java" QuoteReturnTest.java \
  "$code/Trading.java" TradingTest.java "$code/RpcTrace.java" \
  "$code/WalletChecks.java" WalletChecksTest.java \
  "$code/StockTokens.java" StockTokensTest.java \
  "$code/YahooTick.java" YahooTickTest.java "$code/QuoteSession.java" QuoteSessionTest.java "$code/Markets.java" "$code/NodeReader.java" "$code/Bulletins.java" "$code/SyncProgress.java" "$code/SyncRecord.java" SyncRecordTest.java MarketsTest.java PriceGrantTest.java NodeSpec.java SyncProgressTest.java BulletinsTest.java
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.QuoteReturnTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.NodeSpec
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.MarketsTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.StockTokensTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.YahooTickTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.PriceGrantTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.QuoteSessionTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.BulletinsTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.SyncProgressTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.SyncRecordTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.TradingTest
java -ea -cp "$work:$ANDROID_JSON_JAR" app.luma.wallet.WalletChecksTest
if [[ -n "${STOCK_SOCKET_CLASSPATH:-}" ]]; then
  cp="$work:$ANDROID_JSON_JAR:$STOCK_SOCKET_CLASSPATH"
  javac -cp "$cp" -d "$work" "$code/StockSocket.java" StockSocketTest.java \
    "$code/RpcSocket.java" "$code/EvmSockets.java" "$code/SolanaConfirmations.java" "$code/BalanceSocket.java" "$code/EvmBalanceSocket.java" "$code/CosmosBalanceSocket.java" "$code/SolanaBalanceSocket.java" RpcSocketTest.java
  java -ea -cp "$cp" app.luma.wallet.StockSocketTest
  java -ea -cp "$cp" app.luma.wallet.RpcSocketTest
fi
