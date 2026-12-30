package org.booknest.reader;

public final class RequestGateTest {
    public static void main(String[] args) {
        RequestGate gate = new RequestGate(false);
        int requests = 0;
        for (int i = 0; i < 100; i++) {
            if (gate.isBlocked()) continue;
            requests++; gate.observe(403);
        }
        if (requests != 1) throw new AssertionError("403 must stop queued requests");
        if (!new RequestGate(true).isBlocked()) throw new AssertionError("restored pause must be retained");
        gate.resumeManually();
        if (gate.isBlocked()) throw new AssertionError("explicit retry must resume");
        gate.observe(200);
        if (gate.isBlocked()) throw new AssertionError("successful responses must not pause");
        gate.observe(403);
        if (!gate.isBlocked()) throw new AssertionError("a second refusal must pause again");
        System.out.println("PASS: native gate pauses, restores, resumes and pauses again");
        RequestGate auth = new RequestGate(0);
        requests=0;
        for(int i=0;i<100;i++){if(auth.isBlocked())continue;requests++;auth.observe(401);}
        if(requests!=1 || auth.status()!=401 || !new RequestGate(401).isBlocked())throw new AssertionError("401 must pause and survive restoration");
        auth.resumeManually();if(auth.isBlocked())throw new AssertionError("reauth must resume");
        System.out.println("PASS: expired authentication stops retries and is restored");
    }
}
