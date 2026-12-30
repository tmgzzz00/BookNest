package org.booknest.reader;
import android.app.*;
import android.content.*;
import android.os.*;
import android.view.ViewGroup;
import android.webkit.WebView;
import java.net.*;
import java.io.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
/** Run only against the public edition in the owned emulator. */
public final class PublicInstrumentation extends Instrumentation{
 WebView web;int network;
 @Override public void onCreate(Bundle args){super.onCreate(args);start();}
 @Override public void onStart(){Bundle out=new Bundle();try{
  URL.setURLStreamHandlerFactory(protocol->"https".equals(protocol)?new URLStreamHandler(){protected URLConnection openConnection(URL url)throws IOException{network++;throw new IOException("External network forbidden in public startup test");}}:null);
  Context c=getTargetContext();new SecureVault(c).clear();new SecureVault(c,"credentials").clear();new SecureVault(c,"komga-session").clear();new SecureVault(c,"komga-credentials").clear();c.getSharedPreferences("network",0).edit().clear().commit();c.getSharedPreferences("komga-network",0).edit().clear().commit();
  if(!BuildConfig.DEFAULT_CALIBRE_SERVER.isEmpty()||!BuildConfig.DEFAULT_KOMGA_SERVER.isEmpty())throw new AssertionError("public defaults not blank");
  Activity a=startActivitySync(new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));runOnMainSync(()->web=(WebView)((ViewGroup)((ViewGroup)a.findViewById(android.R.id.content)).getChildAt(0)).getChildAt(0));
  waitFor("document.getElementById('login-form')&&!document.getElementById('login').hidden&&document.getElementById('busy').hidden");
  if(!"true".equals(js("document.querySelector('#login-form input[name=server]').value===''")))throw new AssertionError("Calibre address not blank");
  report("public app starts with an empty Calibre server field");
  js("document.getElementById('service-comics').click();true");waitFor("document.documentElement.dataset.service==='comics'");
  if(!"true".equals(js("document.querySelector('#komga-login-form input[name=server]').value===''&&!document.getElementById('komga-login').hidden")))throw new AssertionError("Komga address not blank");
  report("unconnected Komga tab shows its own empty server/login form");
  if(!"true".equals(js("!document.getElementById('komga-remember-password').checked&&document.getElementById('komga-account')===null")))throw new AssertionError("public credential opt-in/header");
  report("password saving is opt-in and account/server header is absent");
  if(network!=0)throw new AssertionError("unexpected network attempt");report("fresh public app makes no default-server network requests");
  out.putString("stream","Public startup tests passed: 4\n");finish(Activity.RESULT_OK,out);
 }catch(Throwable e){out.putString("stream","FAIL: "+android.util.Log.getStackTraceString(e));finish(Activity.RESULT_CANCELED,out);}}
 void report(String text){Bundle b=new Bundle();b.putString("stream","PASS: "+text+"\n");sendStatus(0,b);}
 String js(String code)throws Exception{AtomicReference<String> result=new AtomicReference<>();CountDownLatch latch=new CountDownLatch(1);runOnMainSync(()->web.evaluateJavascript(code,v->{result.set(v);latch.countDown();}));if(!latch.await(5,TimeUnit.SECONDS))throw new AssertionError("JS timeout");return result.get();}
 void waitFor(String value)throws Exception{long until=System.currentTimeMillis()+15000;while(System.currentTimeMillis()<until){if("true".equals(js("!!("+value+")")))return;Thread.sleep(100);}throw new AssertionError(value);}
}
