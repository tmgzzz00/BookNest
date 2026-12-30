package org.booknest.reader;

/** Pause on authentication failures; only an explicit user action resumes. */
public final class RequestGate {
    private volatile int status;
    public RequestGate(boolean blocked) { this(blocked ? 403 : 0); }
    public RequestGate(int status) { this.status = status == 401 || status == 403 ? status : 0; }
    public boolean isBlocked() { return status != 0; }
    public int status() { return status; }
    public synchronized boolean observe(int status) {
        if ((status != 401 && status != 403) || isBlocked()) return false;
        this.status = status; return true;
    }
    public synchronized void resumeManually() { status = 0; }
}
