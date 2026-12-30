package org.booknest.reader;

import android.app.*;
import android.content.*;
import android.os.*;
import android.view.ViewGroup;
import android.webkit.WebView;
import org.json.*;
import java.lang.reflect.Method;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

/** Run only in the owned emulator with TestSpeechEngine selected as the device TTS engine. */
public final class TtsInstrumentation extends Instrumentation {
    Activity activity;WebView web;Method execute;int passed;
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    @Override public void onStart(){Bundle results=new Bundle();try{
        activity=startActivitySync(new Intent(getTargetContext(),MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        runOnMainSync(()->web=(WebView)((ViewGroup)((ViewGroup)activity.findViewById(android.R.id.content)).getChildAt(0)).getChildAt(0));
        execute=MainActivity.class.getDeclaredMethod("execute",String.class,JSONObject.class);execute.setAccessible(true);
        AuthFixture auth=new AuthFixture(getContext());auth.run((MainActivity)activity);
        runOnMainSync(()->web.loadUrl("https://appassets.androidplatform.net/assets/index.html?tts-test=1"));
        waitJs("location.search.includes('tts-test')&&document.querySelectorAll('.book-card').length===1&&document.getElementById('busy').hidden",15000);
        js("document.querySelector('.book-card .cover').click();true");waitJs("!document.getElementById('reading').hidden&&document.getElementById('busy').hidden",15000);
        js("document.getElementById('tts-toggle').click();document.getElementById('tts-start').click();true");
        JSONObject playing=waitStatus("playing",20000);check(playing.getInt("total")>1,"real reader prepares a multi-chunk EPUB queue and starts Android TTS");
        waitJs("document.getElementById('tts-status').textContent.includes('읽는 중')",5000);
        android.graphics.Bitmap screen=getUiAutomation().takeScreenshot();if(screen!=null){try(java.io.FileOutputStream out=new java.io.FileOutputStream(new java.io.File(getTargetContext().getExternalFilesDir(null),"tts-reader.png"))){screen.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);}screen.recycle();}
        int first=playing.getInt("index");
        shell("input keyevent 223");Thread.sleep(300);
        check(!((PowerManager)getTargetContext().getSystemService(Context.POWER_SERVICE)).isInteractive(),"test display is off");
        long deadline=System.currentTimeMillis()+10000;JSONObject advanced=playing;
        while(System.currentTimeMillis()<deadline){advanced=status();if(advanced.optInt("index")>first)break;Thread.sleep(100);}
        check(advanced.optInt("index")>first&&advanced.optBoolean("wakeHeld"),"TTS advances to the next chunk with the screen off and CPU wake lock held");
        execute.invoke(activity,"ttsPause",new JSONObject());JSONObject paused=waitStatus("paused",5000);int pausedIndex=paused.getInt("index");Thread.sleep(1200);
        check(!status().optBoolean("wakeHeld")&&status().getInt("index")==pausedIndex,"pause stops progress and releases the wake lock");
        String resumeCfi=status().getJSONObject("position").getString("cfi");
        shell("input keyevent 224");shell("wm dismiss-keyguard");waitJs("!document.hidden",5000);
        js("window.booknestResume();true");
        String visibleCheck="(()=>{const f=document.querySelector('#viewer iframe'),v=document.getElementById('viewer').getBoundingClientRect();if(!f)return false;try{const r=new ePub.CFI("+JSONObject.quote(resumeCfi)+").toRange(f.contentDocument);if(r.startContainer.nodeType===3&&r.startOffset<r.startContainer.length)r.setEnd(r.startContainer,r.startOffset+1);const b=r.getBoundingClientRect(),a=f.getBoundingClientRect();return b.height>0&&a.left+b.left>=v.left-2&&a.left+b.left<v.right+2&&a.top+b.top>=v.top-2&&a.top+b.top<v.bottom+2;}catch(e){return false;}})()";
        waitJs(visibleCheck,10000);check(true,"screen-on return displays the spoken EPUB text in the visible viewport");
        js("window.booknestResume();true");waitJs(visibleCheck,5000);check(true,"same TTS progress stamp can restore the visible page again");
        shell("input keyevent 223");Thread.sleep(200);
        NotificationManager manager=getTargetContext().getSystemService(NotificationManager.class);Notification current=null;
        for(android.service.notification.StatusBarNotification item:manager.getActiveNotifications())if(item.getId()==ReadAloudService.NOTIFICATION_ID)current=item.getNotification();
        check(current!=null&&current.actions.length==2,"media notification exposes continue and stop actions");
        current.actions[0].actionIntent.send();waitStatus("playing",5000);check(status().optBoolean("wakeHeld"),"notification resumes speech while the display remains off");
        runOnMainSync(()->activity.finish());waitForIdleSync();check(activity.isDestroyed(),"reader Activity and WebView are destroyed during playback");
        int beforeClose=status().getInt("index");long closeDeadline=System.currentTimeMillis()+10000;
        while(System.currentTimeMillis()<closeDeadline&&status().optInt("index")<=beforeClose)Thread.sleep(100);
        check(status().optInt("index")>beforeClose&&status().optBoolean("wakeHeld"),"speech continues after the reader Activity is closed");
        current.actions[1].actionIntent.send();waitStatus("stopped",5000);Thread.sleep(300);
        boolean found=false;for(android.service.notification.StatusBarNotification item:manager.getActiveNotifications())if(item.getId()==ReadAloudService.NOTIFICATION_ID)found=true;
        check(!found&&!status().optBoolean("wakeHeld"),"notification stop removes foreground playback and releases wake lock");
        java.io.File folder=new java.io.File(getTargetContext().getFilesDir(),"accounts/"+status().getString("account"));java.io.File[] queues=folder.listFiles((dir,name)->name.matches("tts-[a-f0-9-]+\\.jsonl"));check(queues!=null&&queues.length==0,"stopped speech removes its private text queue");
        shell("input keyevent 224");shell("wm dismiss-keyguard");
        check(status().optJSONObject("position")!=null,"background reading position is retained after stopping");
        JSONObject finalState=status();String bookKey=finalState.getString("bookKey"),cfi=finalState.getJSONObject("position").getString("cfi");
        activity=startActivitySync(new Intent(getTargetContext(),MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));runOnMainSync(()->web=(WebView)((ViewGroup)((ViewGroup)activity.findViewById(android.R.id.content)).getChildAt(0)).getChildAt(0));
        waitJs("!document.getElementById('library').hidden&&document.getElementById('busy').hidden",15000);
        boolean restored=false;long restoreDeadline=System.currentTimeMillis()+5000;
        while(System.currentTimeMillis()<restoreDeadline){JSONObject local=(JSONObject)execute.invoke(activity,"stateGet",new JSONObject());JSONObject positions=local.optJSONObject("positions");if(positions!=null&&positions.optJSONObject(bookKey)!=null&&cfi.equals(positions.getJSONObject(bookKey).optJSONObject("position").optString("cfi"))){restored=true;break;}Thread.sleep(100);}
        check(restored,"reopening the app imports the background TTS reading position");
        shell("settings put global booknest_test_missing_voice 1");
        js("document.querySelector('.book-card .cover').click();true");waitJs("!document.getElementById('reading').hidden&&document.getElementById('busy').hidden",15000);
        js("document.getElementById('tts-toggle').click();document.getElementById('tts-start').click();true");JSONObject unavailable=waitStatus("error",15000);Thread.sleep(200);
        check(unavailable.optString("error").contains("오프라인")&&!status().optBoolean("wakeHeld"),"missing offline voice shows an installation message and releases playback resources");shell("settings delete global booknest_test_missing_voice");
        results.putString("stream","PASS "+passed+" TTS checks; synthetic PCM engine, Android "+Build.VERSION.RELEASE+"\n");finish(Activity.RESULT_OK,results);
    }catch(Throwable error){try{shell("input keyevent 224");shell("settings delete global booknest_test_missing_voice");execute.invoke(activity,"ttsStop",new JSONObject());}catch(Exception ignored){}results.putString("stream","FAIL TTS: "+error+"; status="+ReadAloudService.status()+"\n");finish(Activity.RESULT_CANCELED,results);}}
    JSONObject status()throws Exception{return (JSONObject)execute.invoke(activity,"ttsStatus",new JSONObject());}
    JSONObject waitStatus(String expected,int timeout)throws Exception{long end=System.currentTimeMillis()+timeout;JSONObject value;do{value=status();if(expected.equals(value.optString("status")))return value;if("error".equals(value.optString("status")))throw new AssertionError(value.toString());Thread.sleep(100);}while(System.currentTimeMillis()<end);throw new AssertionError("waiting for "+expected+"; "+value);}
    String js(String code)throws Exception{CountDownLatch latch=new CountDownLatch(1);AtomicReference<String> value=new AtomicReference<>();runOnMainSync(()->web.evaluateJavascript(code,text->{value.set(text);latch.countDown();}));if(!latch.await(10,TimeUnit.SECONDS))throw new AssertionError("JS timeout");return value.get();}
    void waitJs(String code,int timeout)throws Exception{long end=System.currentTimeMillis()+timeout;while(System.currentTimeMillis()<end){if("true".equals(js("Boolean("+code+")")))return;Thread.sleep(100);}throw new AssertionError("JS wait "+code+"; "+js("document.body.innerText"));}
    void check(boolean value,String description){if(!value)throw new AssertionError(description);passed++;Bundle result=new Bundle();result.putString("stream","PASS: "+description+"\n");sendStatus(0,result);}
    void shell(String command)throws Exception{try(ParcelFileDescriptor pipe=getUiAutomation().executeShellCommand(command);java.io.InputStream in=new ParcelFileDescriptor.AutoCloseInputStream(pipe)){byte[] bytes=new byte[1024];while(in.read(bytes)>0){}}}
}
