package com.companionintelligence.atlas;

import static org.junit.Assert.assertNotNull;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/** A call like one from the page, which keeps what the plugin answers for the test to read. */
class Call extends PluginCall {

    private final BlockingQueue<JSObject> answers = new LinkedBlockingQueue<>();

    Call(String method, JSObject data) {
        super(null, "", "test", method, data);
    }

    @Override
    public void resolve() {
        answers.add(new JSObject());
    }

    @Override
    public void resolve(JSObject data) {
        answers.add(data);
    }

    /** The other forms of reject all come here. */
    @Override
    public void reject(String message, String code, Exception cause, JSObject data) {
        answers.add(new JSObject().put("error", message));
    }

    /** The next answer. A listener gets one for every event. */
    JSObject answer() throws InterruptedException {
        JSObject answer = answers.poll(20, TimeUnit.SECONDS);
        assertNotNull("no answer to " + getMethodName(), answer);
        return answer;
    }
}
