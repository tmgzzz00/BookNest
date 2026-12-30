package org.booknest.reader;

import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.*;

public class NetworkTransportTest {
 public static void main(String[] args)throws Exception{
  RequestGate gate=new RequestGate(0);NetworkTransport t=new NetworkTransport(gate);
  CountDownLatch both=new CountDownLatch(2);ExecutorService pool=Executors.newFixedThreadPool(12);
  List<Future<?>> work=new ArrayList<>();AtomicInteger sent=new AtomicInteger();
  for(int i=0;i<40;i++)work.add(pool.submit(()->{
   try(NetworkTransport.Permit p=t.enter(false)){
    sent.incrementAndGet();both.countDown();if(!both.await(2,TimeUnit.SECONDS))throw new AssertionError("requests should run in parallel");
    gate.observe(401);
   }catch(NetworkTransport.Paused expected){}catch(InterruptedException e){throw new RuntimeException(e);}
  }));
  for(Future<?> f:work)f.get(5,TimeUnit.SECONDS);
  if(sent.get()>2)throw new AssertionError("queued stale requests escaped auth gate: "+sent.get());
  System.out.println("PASS: concurrent expiry sends at most two failures, queued requests stop");
  gate.resumeManually();
  try(NetworkTransport.Permit cover=t.enter(true)){
   Future<?> foreground=pool.submit(()->{try(NetworkTransport.Permit p=t.enter(false)){}catch(Exception e){throw new RuntimeException(e);}});
   foreground.get(1,TimeUnit.SECONDS);
  }
  pool.shutdown();System.out.println("PASS: a thumbnail does not occupy the foreground request lane");
 }
}
