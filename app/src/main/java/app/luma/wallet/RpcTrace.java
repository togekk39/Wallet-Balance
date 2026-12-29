package app.luma.wallet;

import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import javax.net.ssl.SSLException;

/** One bridge request, including errors. Never retain the URI, the peer's
 * message, a signature or a Throwable in usage data. */
final class RpcTrace {
    String via="", issue="";

    static String failure(Throwable error,boolean opened) {
        if (error instanceof Markets.HttpError) {
            int status=((Markets.HttpError)error).status;
            if (status>=100 && status<600) return "HTTP_"+status;
        }
        if (error instanceof SocketTimeoutException) return "TIMEOUT";
        if (error instanceof UnknownHostException) return "DNS";
        if (error instanceof SSLException) return "TLS";
        return opened?"CLOSED":"CONNECT";
    }
}
