package app.luma.wallet;

final class QuoteReturnTest {
    public static void main(String[] args) {
        QuoteReturn event=new QuoteReturn();
        // Cold start and transient loss of window focus are not returns.
        assert !event.update(true,true,true,false);
        assert !event.update(true,false,true,false);
        assert !event.update(true,true,true,false);
        assert !event.take();

        // An unlock behind another app must wait for Luma to resume and
        // regain focus, even when SCREEN_ON and USER_PRESENT have fired.
        event.leave();
        assert !event.update(false,false,true,false);
        assert !event.update(true,false,true,false);
        assert !event.take() && event.pending();
        assert event.update(true,true,true,false);
        assert event.take();
        assert !event.update(true,true,true,false);
        assert !event.take();

        // Screen off and onStop refer to the same absence. A resumed
        // window is insufficient if the screen is off or still locked.
        event.leave();
        event.leave();
        assert !event.update(true,true,false,false);
        assert !event.take();
        assert !event.update(true,true,true,true);
        assert !event.take();
        assert event.update(true,true,true,false);
        assert event.take() && !event.take();

        // A queued WebView callback must not fire after another pause.
        event.leave();
        assert event.update(true,true,true,false);
        assert !event.update(false,true,true,false);
        assert !event.take();
        assert event.update(true,true,true,false);
        assert event.take() && !event.pending();
        System.out.println("PASS: app return, unlock, focus, duplicate and stale quote events");
    }
}
