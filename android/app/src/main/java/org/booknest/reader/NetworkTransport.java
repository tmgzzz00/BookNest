package org.booknest.reader;

import java.util.concurrent.Semaphore;

/** At most two requests overall, one thumbnail; queued calls recheck auth after waiting. */
public final class NetworkTransport {
    private final Semaphore requests = new Semaphore(2,true);
    private final Semaphore covers = new Semaphore(1,true);
    private final RequestGate gate;
    public NetworkTransport(RequestGate gate) { this.gate = gate; }
    public Permit enter(boolean cover) throws InterruptedException {
        if (gate.isBlocked()) throw new Paused(gate.status());
        boolean gotCover = false, gotRequest = false;
        try {
            if (cover) { covers.acquire(); gotCover = true; }
            if (gate.isBlocked()) throw new Paused(gate.status());
            requests.acquire(); gotRequest = true;
            if (gate.isBlocked()) throw new Paused(gate.status());
            return new Permit(cover);
        } catch (InterruptedException | RuntimeException error) {
            if (gotRequest) requests.release();
            if (gotCover) covers.release();
            throw error;
        }
    }
    public final class Permit implements AutoCloseable {
        private final boolean cover;
        private boolean released;
        Permit(boolean cover) { this.cover = cover; }
        @Override public void close() {
            if (released) return;
            released = true; requests.release(); if (cover) covers.release();
        }
    }
    public static final class Paused extends IllegalStateException {
        public final int status;
        Paused(int status) { super("Authentication request paused"); this.status = status; }
    }
}
