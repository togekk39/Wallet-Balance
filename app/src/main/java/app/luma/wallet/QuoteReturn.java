package app.luma.wallet;

/** One return per absence. Android may report focus, resume and unlock in
 * any order. The WebView consumes the event on its bridge thread. */
final class QuoteReturn {
    private boolean pending, visible;

    synchronized void leave() {
        pending=true;
        visible=false;
    }
    synchronized boolean pending() { return pending; }
    synchronized boolean update(boolean resumed,boolean focused,boolean interactive,boolean locked) {
        visible=resumed && focused && interactive && !locked;
        return visible && pending;
    }
    synchronized boolean take() {
        if (!visible || !pending) return false;
        pending=false;
        return true;
    }
}
