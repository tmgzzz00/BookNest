package org.booknest.reader;
import android.app.*;
import android.content.*;
import android.os.*;
import android.view.ViewGroup;
import android.webkit.WebView;
import org.json.*;
import java.lang.reflect.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

/** Owned emulator only: deep catalog and Activity recreation, no real NAS access. */
public final class ShelfInstrumentation extends Instrumentation {
 Activity activity;WebView web;Method execute;AuthFixture fixture;int passed;
 @Override public void onCreate(Bundle args){super.onCreate(args);start();}
 void check(boolean yes,String message){if(!yes)throw new AssertionError(message);passed++;Bundle b=new Bundle();b.putString("stream","PASS: "+message+"\n");sendStatus(0,b);}
 Object call(String op,JSONObject args)throws Exception{return execute.invoke(activity,op,args);}
 void launch(){activity=startActivitySync(new Intent(getTargetContext(),MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));runOnMainSync(()->web=(WebView)((ViewGroup)((ViewGroup)activity.findViewById(android.R.id.content)).getChildAt(0)).getChildAt(0));}
 @Override public void onStart(){Bundle result=new Bundle();try{
  Context c=getTargetContext();new SecureVault(c).clear();new SecureVault(c,"credentials").clear();new SecureVault(c,"komga-session").clear();new SecureVault(c,"komga-credentials").clear();c.getSharedPreferences("network",0).edit().clear().commit();
  fixture=new AuthFixture(getContext());launch();waitJs("document.getElementById('login')&&!document.getElementById('login').hidden");
  execute=MainActivity.class.getDeclaredMethod("execute",String.class,JSONObject.class);execute.setAccessible(true);
  JSONObject me=(JSONObject)call("login",new JSONObject().put("server","https://booknest.test/").put("username","fixture").put("password","fake"));String owner=me.getString("accountKey");
  JSONArray entries=new JSONArray();for(int i=1;i<=1250;i++)entries.put(new JSONObject().put("id",i).put("uuid","shelf-"+i).put("title","책장 검증 "+i).put("authors",new JSONArray().put("예시 저자")).put("formats",new JSONArray().put("EPUB")).put("fingerprints",new JSONObject().put("EPUB","a".repeat(64))));
  JSONObject snapshot=new JSONObject().put("version",1).put("query","").put("books",entries).put("total",2000).put("nextOffset",1250);
  call("shelfSet",new JSONObject().put("_account",owner).put("data",snapshot));
  check(((JSONObject)call("shelfGet",new JSONObject().put("_account",owner))).getJSONArray("books").length()==1250,"catalog cache retains more than 1000 loaded books with next offset");
  try{call("shelfSet",new JSONObject().put("_account","other-account").put("data",new JSONObject()));throw new AssertionError("cross-account catalog write accepted");}catch(InvocationTargetException expected){}
  check(((JSONObject)call("shelfGet",new JSONObject())).getInt("nextOffset")==1250,"another account cannot replace this catalog cache");
  JSONObject bookmark=new JSONObject().put("y",10000).put("anchor","shelf-1101").put("delta",50);
  call("stateSet",new JSONObject().put("_account",owner).put("catalog",new JSONArray()).put("positions",new JSONObject()).put("opened",new JSONObject()).put("settings",new JSONObject()).put("shelfNavigation",new JSONObject().put("tab","all").put("query","").put("views",new JSONObject().put("all:",bookmark))));
  runOnMainSync(()->web.loadUrl("https://appassets.androidplatform.net/assets/index.html?shelf-test=1"));
  waitJs("document.querySelectorAll('.book-card').length===1250&&document.getElementById('busy').hidden&&Math.abs(document.querySelector('[data-shelf-id=\\\"shelf-1101\\\"]').getBoundingClientRect().top-50)<4");
  check(fixture.catalogs.get()==0,"deep bookshelf restores locally without replacing it with server page one");
  js("window.scrollBy(0,500);true");Thread.sleep(450);js("window.booknestPause();true");
  JSONObject saved=waitSaved(false);String anchor=saved.getString("anchor");double delta=saved.optDouble("delta");
  check(saved.getDouble("y")>10000,"stopped scroll position is persisted through the real native bridge");
  runOnMainSync(()->activity.finish());Thread.sleep(200);launch();
  waitJs("document.querySelectorAll('.book-card').length===1250&&document.getElementById('busy').hidden");
  waitJs("Math.abs(document.querySelector('[data-shelf-id=\\\""+anchor+"\\\"]').getBoundingClientRect().top-("+delta+"))<4");
  check(fixture.catalogs.get()==0,"new Activity resumes at the saved visible book and offset");
  check(js("!document.getElementById('shelf-top').hidden").equals("true"),"Top button is visible at the deep shelf position");
  js("document.getElementById('shelf-top').click();true");waitJs("window.scrollY===0");waitSaved(true);
  runOnMainSync(()->activity.finish());Thread.sleep(200);launch();waitJs("document.getElementById('busy').hidden&&document.querySelectorAll('.book-card').length===1");
  check(js("window.scrollY===0").equals("true"),"Top clears the old deep bookmark and remains at top after restart");
  result.putString("stream","Shelf native tests passed: "+passed+"\n");finish(Activity.RESULT_OK,result);
 }catch(Throwable e){result.putString("stream","FAIL: "+android.util.Log.getStackTraceString(e));finish(Activity.RESULT_CANCELED,result);}}
 JSONObject waitSaved(boolean top)throws Exception{double expectedY=Double.parseDouble(js("window.scrollY"));long until=System.currentTimeMillis()+6000;while(System.currentTimeMillis()<until){JSONObject state=(JSONObject)call("stateGet",new JSONObject());JSONObject nav=state.optJSONObject("shelfNavigation");JSONObject value=nav==null?null:nav.getJSONObject("views").optJSONObject("all:");if(value!=null&&(top?value.optDouble("y")==0:Math.abs(value.optDouble("y")-expectedY)<3))return value;Thread.sleep(100);}throw new AssertionError("bookmark save timeout");}
 String js(String code)throws Exception{AtomicReference<String> result=new AtomicReference<>();CountDownLatch latch=new CountDownLatch(1);runOnMainSync(()->web.evaluateJavascript(code,value->{result.set(value);latch.countDown();}));if(!latch.await(8,TimeUnit.SECONDS))throw new AssertionError("JS timeout");return result.get();}
 void waitJs(String condition)throws Exception{long until=System.currentTimeMillis()+20000;while(System.currentTimeMillis()<until){if("true".equals(js("!!("+condition+")")))return;Thread.sleep(100);}throw new AssertionError("UI timeout "+condition+" "+js("document.body.innerText.slice(0,1500)"));}
}
