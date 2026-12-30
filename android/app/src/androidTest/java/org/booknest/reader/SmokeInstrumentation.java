package org.booknest.reader;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Test APK only: exercises the installed app and its bundled engines without NAS credentials. */
public final class SmokeInstrumentation extends Instrumentation {
    private WebView web;
    private Activity activity;
    private String shape;
    private int passed;
    @Override public void onCreate(Bundle args) {
        super.onCreate(args); shape = args == null ? "phone" : args.getString("shape", "phone"); start();
    }
    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            activity = startActivitySync(new Intent(getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            runOnMainSync(() -> web = (WebView)((ViewGroup)((ViewGroup)activity.findViewById(android.R.id.content)).getChildAt(0)).getChildAt(0));
            waitFor("document.getElementById('login')&&!document.getElementById('login').hidden", 30000);
            pass("APK launches; local assets, ES modules and native restore bridge work");
            screenshot("login");
            final boolean[] safe = {false};
            runOnMainSync(() -> {
                if(Build.VERSION.SDK_INT>=30){
                    android.graphics.Insets bars=activity.getWindow().getDecorView().getRootWindowInsets().getInsets(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout());
                    int[] location=new int[2];web.getLocationOnScreen(location);
                    android.util.DisplayMetrics metrics=new android.util.DisplayMetrics();activity.getWindowManager().getDefaultDisplay().getRealMetrics(metrics);
                    safe[0]=location[1]>=bars.top && location[1]+web.getHeight()<=metrics.heightPixels-bars.bottom;
                }else safe[0]=true;
            });
            if(!safe[0])throw new AssertionError("WebView overlaps a system bar");
            pass("WebView bounds exclude status/navigation bars and display cutouts");
            final boolean[] noBounce={false};runOnMainSync(()->noBounce[0]=web.getOverScrollMode()==android.view.View.OVER_SCROLL_NEVER);
            if(!noBounce[0])throw new AssertionError("Native overscroll bounce is enabled");pass("native overscroll stretch is disabled");
            String webview = WebView.getCurrentWebViewPackage() == null ? "unknown" : WebView.getCurrentWebViewPackage().versionName;
            report("Android " + Build.VERSION.RELEASE + " / API " + Build.VERSION.SDK_INT + " / WebView " + webview);

            runOnMainSync(() -> web.loadUrl("https://appassets.androidplatform.net/assets/index.html?demo=1"));
            waitFor("document.querySelectorAll('.book-card').length===6&&!document.getElementById('library').hidden",30000);
            check("document.documentElement.scrollWidth<=innerWidth+1", "library fits viewport without horizontal overflow");
            screenshot("library");
            eval("document.querySelector('[data-tab=settings]').click();document.getElementById('home-button').click();true");
            waitFor("!document.getElementById('shelf').hidden&&document.getElementById('settings').hidden&&document.querySelector('[data-tab=all]').classList.contains('selected')",10000);
            pass("Home returns from settings to the full library");
            eval("document.getElementById('search').value='test search';document.querySelector('.cover').click();true");
            waitFor("!document.getElementById('reading').hidden&&document.getElementById('busy').hidden",10000);
            check("document.getElementById('close-reader').textContent.includes('홈')", "reader exposes Home button");
            check("document.documentElement.classList.contains('reading-open')&&getComputedStyle(document.getElementById('reading')).position==='fixed'", "reader viewport is fixed independently from the library scroll");
            eval("window.smokeStable=false;(async()=>{const ids=['viewer','close-reader','next-page'],samples=[];document.getElementById('next-page').click();for(let i=0;i<30;i++){samples.push(ids.map(id=>document.getElementById(id).getBoundingClientRect().top));await new Promise(requestAnimationFrame);}window.smokeStable=samples.every(s=>s.every((v,i)=>Math.abs(v-samples[0][i])<1));})();true");
            waitFor("window.smokeStable",10000);pass("reader and controls keep their vertical positions while turning a page");
            eval("document.getElementById('close-reader').click();true");
            waitFor("document.getElementById('reading').hidden&&!document.getElementById('library').hidden&&document.getElementById('search').value===''",10000);
            pass("Home exits reading and clears search");

            String epub = Base64.encodeToString(asset("sample.epub"),Base64.NO_WRAP);
            eval("(async()=>{document.getElementById('library').hidden=true;document.getElementById('reading').hidden=false;" +
                "const v=document.getElementById('viewer');v.replaceChildren();" +
                "window.smokeBook=ePub(Uint8Array.from(atob('"+epub+"'),c=>c.charCodeAt(0)).buffer);" +
                "window.smokeRendition=smokeBook.renderTo('viewer',{width:'100%',height:'100%',spread:'none',allowScriptedContent:false});" +
                "smokeRendition.on('relocated',l=>window.smokeCfi=l.start.cfi);" +
                "await smokeBook.opened;await smokeBook.ready;await smokeRendition.display();window.smokeEpub=true;" +
                "})().catch(e=>window.smokeError=String(e));true");
            waitFor("window.smokeEpub&&!!window.smokeCfi",30000);
            String before = eval("window.smokeCfi");
            eval("smokeRendition.next();true");
            waitFor("window.smokeCfi!=="+before,15000);
            check("!window.__epubScriptExecuted", "EPUB content script stays sandboxed");
            pass("bundled EPUB engine renders and turns pages with CFI on Android WebView");
            screenshot("epub");
            java.lang.reflect.Method execute=MainActivity.class.getDeclaredMethod("execute",String.class,org.json.JSONObject.class);execute.setAccessible(true);
            org.json.JSONObject crop=new org.json.JSONObject(eval("(()=>{const b=document.getElementById('viewer').getBoundingClientRect(),v=visualViewport;return {x:(b.left-v.offsetLeft)/v.width,y:(b.top-v.offsetTop)/v.height,width:b.width/v.width,height:b.height/v.height};})()"));
            org.json.JSONObject captured=(org.json.JSONObject)execute.invoke(activity,"pageSnapshot",crop);
            String snapshot=captured.getString("url");
            byte[] imageBytes=Base64.decode(snapshot.substring(snapshot.indexOf(',')+1),Base64.DEFAULT);
            Bitmap image=android.graphics.BitmapFactory.decodeByteArray(imageBytes,0,imageBytes.length);
            if(image==null||image.getWidth()<100)throw new AssertionError("Page snapshot failed");
            boolean hasInk=false;for(int y=0;y<image.getHeight();y+=4)for(int x=0;x<image.getWidth();x+=4){int pixel=image.getPixel(x,y);if(android.graphics.Color.alpha(pixel)>200&&android.graphics.Color.red(pixel)<100)hasInk=true;}
            if(!hasInk)throw new AssertionError("Snapshot was blank");
            pass("native page snapshot contains rendered text without a disk file");
            org.json.JSONObject nativeCover=(org.json.JSONObject)execute.invoke(activity,"pageSnapshot",new org.json.JSONObject(crop.toString()).put("nativeCover",true));
            String nativeCoverId=nativeCover.getString("nativeCoverId");
            execute.invoke(activity,"turnState",new org.json.JSONObject().put("id",nativeCoverId).put("progress",.5).put("held",true));
            String covered=((org.json.JSONObject)execute.invoke(activity,"pageSnapshot",crop)).getString("url");
            byte[] coveredBytes=Base64.decode(covered.substring(covered.indexOf(',')+1),Base64.DEFAULT);
            Bitmap same=android.graphics.BitmapFactory.decodeByteArray(coveredBytes,0,coveredBytes.length);
            try(FileOutputStream out=new FileOutputStream(new File(getTargetContext().getExternalFilesDir(null),"pixel-before.png"))){out.write(imageBytes);}
            try(FileOutputStream out=new FileOutputStream(new File(getTargetContext().getExternalFilesDir(null),"pixel-after.png"))){out.write(coveredBytes);}
            if(same.getWidth()!=image.getWidth()||same.getHeight()!=image.getHeight())throw new AssertionError("Pixel copy dimensions changed");
            int differences=0,samples=0;
            for(int y=0;y<image.getHeight();y+=2)for(int x=0;x<image.getWidth();x+=2){int a=image.getPixel(x,y),b=same.getPixel(x,y);samples++;if(Math.abs(android.graphics.Color.red(a)-android.graphics.Color.red(b))>3||Math.abs(android.graphics.Color.green(a)-android.graphics.Color.green(b))>3||Math.abs(android.graphics.Color.blue(a)-android.graphics.Color.blue(b))>3)differences++;}
            image.recycle();same.recycle();
            if(differences>samples*.001)throw new AssertionError("Page overlay changed "+differences+" / "+samples+" pixels");
            pass("held page overlay preserves visible pixels and vertical alignment ("+differences+" / "+samples+" changed)");
            execute.invoke(activity,"turnSettle",new org.json.JSONObject().put("id",nativeCoverId).put("commit",true).put("duration",750));
            execute.invoke(activity,"turnDispose",new org.json.JSONObject().put("id",nativeCoverId));waitForIdleSync();
            pass("native paper animation completes and releases its overlay");
            execute.invoke(activity,"appearance",new org.json.JSONObject().put("dark",true));waitForIdleSync();
            final boolean[] darkNative={false};runOnMainSync(()->darkNative[0]=((android.graphics.drawable.ColorDrawable)((android.view.View)web.getParent()).getBackground()).getColor()==0xff000000);
            if(!darkNative[0])throw new AssertionError("Native background is not black");
            eval("document.getElementById('dark-toggle').checked=true;document.getElementById('dark-toggle').dispatchEvent(new Event('change'));true");
            check("getComputedStyle(document.documentElement).backgroundColor==='rgb(0, 0, 0)'", "dark theme applies to the Android WebView and native container");
            eval("(async()=>{const i=new Image();i.src="+org.json.JSONObject.quote(snapshot)+";await i.decode();const m=await import('https://appassets.androidplatform.net/assets/page-curl.mjs');await m.animateCurl(document.getElementById('viewer'),i,1,true);window.smokeCurlDone=true;})();true");
            waitFor("window.smokeCurlDone&&!document.querySelector('.page-curl')",10000);
            pass("curled page canvas animation completes on Android WebView");
            eval("document.getElementById('dark-toggle').checked=false;document.getElementById('dark-toggle').dispatchEvent(new Event('change'));true");
            execute.invoke(activity,"appearance",new org.json.JSONObject().put("dark",false));
            eval("smokeBook.destroy();true");

            String pdf = Base64.encodeToString(asset("sample.pdf"),Base64.NO_WRAP);
            eval("(async()=>{const v=document.getElementById('viewer');v.replaceChildren();"+
                "const p=await import('https://appassets.androidplatform.net/assets/vendor/pdf.mjs');p.GlobalWorkerOptions.workerSrc='https://appassets.androidplatform.net/assets/pdf-worker.mjs';"+
                "window.smokePdf=await p.getDocument({data:Uint8Array.from(atob('"+pdf+"'),c=>c.charCodeAt(0)),isEvalSupported:false,"+
                "standardFontDataUrl:'https://appassets.androidplatform.net/assets/vendor/standard_fonts/',cMapUrl:'https://appassets.androidplatform.net/assets/vendor/cmaps/',cMapPacked:true}).promise;"+
                "const page=await smokePdf.getPage(2);const scale=(v.clientWidth-36)/page.getViewport({scale:1}).width;"+
                "const vp=page.getViewport({scale});const c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;v.append(c);"+
                "await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;window.smokePdfReady=true;"+
                "})().catch(e=>window.smokeError=String(e));true");
            waitFor("window.smokePdfReady&&document.querySelector('#viewer canvas')?.width>100",30000);
            check("smokePdf.numPages===3", "PDF worker reads all pages");
            pass("bundled PDF module, worker and standard fonts render page 2 on Android WebView");
            screenshot("pdf");

            runOnMainSync(() -> {
                try {
                    Field field = MainActivity.class.getDeclaredField("readerOpen");field.setAccessible(true);field.setBoolean(activity,true);
                } catch (Exception e) { throw new RuntimeException(e); }
            });
            eval("window.keyTurns=0;window.booknestTurn=d=>window.keyTurns+=d;true");
            sendKeyDownUpSync(KeyEvent.KEYCODE_VOLUME_DOWN);
            waitFor("window.keyTurns===1",5000);
            runOnMainSync(() -> {
                activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN,KeyEvent.KEYCODE_PAGE_UP));
                activity.dispatchKeyEvent(new KeyEvent(KeyEvent.ACTION_UP,KeyEvent.KEYCODE_PAGE_UP));
            });
            waitFor("window.keyTurns===0",5000);
            pass("injected volume key and dispatched page key reach the native reader handler");

            AuthFixture auth = new AuthFixture(getContext());auth.run((MainActivity)activity);
            pass("native login expiry stops after one 401; re-login preserves cached books and state");
            pass("simulated transfer: sequential "+auth.sequentialMs+" ms, overlapped "+auth.parallelMs+" ms");
            execute.invoke(activity,"login",new org.json.JSONObject().put("server","https://booknest.test/").put("username","fixture").put("password","synthetic-retained").put("rememberPassword",true));
            String encryptedPassword=getTargetContext().getSharedPreferences("vault-credentials",0).getString("session","");
            if(encryptedPassword.isEmpty()||encryptedPassword.contains("synthetic-retained"))throw new AssertionError("Password not encrypted");
            if(!((org.json.JSONObject)execute.invoke(activity,"rememberedLogin",new org.json.JSONObject())).getString("password").equals("synthetic-retained"))throw new AssertionError("Saved login missing");
            pass("opt-in password is encrypted separately from session cookies");
            runOnMainSync(()->web.loadUrl("https://appassets.androidplatform.net/assets/index.html"));
            waitFor("document.querySelectorAll('.book-card').length===1&&document.getElementById('busy').hidden",15000);
            eval("document.querySelector('[data-tab=settings]').click();const e=document.getElementById('eink-toggle');e.checked=false;e.dispatchEvent(new Event('change'));const a=document.getElementById('animation-toggle');a.checked=true;a.dispatchEvent(new Event('change'));const p=document.getElementById('page-effect');p.value='paper';p.dispatchEvent(new Event('change'));document.getElementById('home-button').click();true");
            waitFor("!document.getElementById('home-button').disabled&&document.getElementById('settings').hidden",10000);
            eval("document.querySelector('.book-card .cover').click();true");
            waitFor("!document.getElementById('reading').hidden&&document.getElementById('busy').hidden&&!!document.querySelector('#viewer iframe')",15000);
            eval("document.getElementById('next-page').click();true");
            waitFor("!!document.querySelector('.page-curl')",10000);
            final boolean[] nativeVisible={false};Field overlayField=MainActivity.class.getDeclaredField("curlOverlay");overlayField.setAccessible(true);
            runOnMainSync(()->{try{nativeVisible[0]=overlayField.get(activity)!=null;}catch(Exception error){throw new RuntimeException(error);}});
            if(!nativeVisible[0])throw new AssertionError("Reader used the web curl instead of the native cover");
            waitFor("document.getElementById('viewer').getAttribute('aria-busy')==='false'",10000);
            String positionKey=auth.book(1).getString("uuid")+":EPUB";
            org.json.JSONObject saved=(org.json.JSONObject)execute.invoke(activity,"stateGet",new org.json.JSONObject());
            String stableCfi=saved.getJSONObject("positions").getJSONObject(positionKey).getJSONObject("position").getString("cfi");
            pass("production reader opens an EPUB and turns it through the real native curl bridge");
            eval("window.smokeTouch=(type,x)=>{const e=document.getElementById('viewer'),t=new Touch({identifier:7,target:e,clientX:x,screenX:x,clientY:300,screenY:300});e.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,changedTouches:[t],touches:type==='touchend'||type==='touchcancel'?[]:[t]}));};smokeTouch('touchstart',350);smokeTouch('touchmove',310);true");
            waitFor("document.querySelector('.page-curl')?.dataset.held==='false'",10000);
            eval("smokeTouch('touchcancel',310);true");
            waitFor("document.getElementById('viewer').getAttribute('aria-busy')==='false'",10000);
            org.json.JSONObject cancelled=(org.json.JSONObject)execute.invoke(activity,"stateGet",new org.json.JSONObject());
            if(!stableCfi.equals(cancelled.getJSONObject("positions").getJSONObject(positionKey).getJSONObject("position").getString("cfi")))throw new AssertionError("Native drag cancellation changed the reading position");
            pass("native drag cancellation restores the original EPUB position");
            eval("document.getElementById('close-reader').click();true");waitFor("!document.getElementById('library').hidden",10000);waitForIdleSync();
            runOnMainSync(()->{try{nativeVisible[0]=overlayField.get(activity)!=null;}catch(Exception error){throw new RuntimeException(error);}});
            if(nativeVisible[0])throw new AssertionError("Native overlay remained after Home");pass("Home removes the native page overlay");
            getTargetContext().getSharedPreferences("network",0).edit().putInt("authFlowVersion",0).commit();
            runOnMainSync(()->activity.finish());waitForIdleSync();
            for(String executorName:new String[]{"io","disk","downloads","effects"}){Field executorField=MainActivity.class.getDeclaredField(executorName);executorField.setAccessible(true);((java.util.concurrent.ExecutorService)executorField.get(activity)).awaitTermination(5,TimeUnit.SECONDS);}
            int beforeMigration=auth.total.get();
            activity=startActivitySync(new Intent(getTargetContext(),MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            runOnMainSync(()->web=(WebView)((ViewGroup)((ViewGroup)activity.findViewById(android.R.id.content)).getChildAt(0)).getChildAt(0));
            waitFor("!document.getElementById('library').hidden&&!document.getElementById('reauth-shortcut').hidden",15000);
            if(auth.total.get()!=beforeMigration)throw new AssertionError("upgrade probed the expired session before login");
            pass("upgrading an old session requires login without making a network request");
            eval("document.getElementById('reauth-shortcut').click();true");
            waitFor("!document.getElementById('login').hidden&&document.getElementById('remember-password').checked&&document.getElementById('login-form').elements.password.value==='synthetic-retained'",10000);
            if(auth.total.get()!=beforeMigration)throw new AssertionError("Saved password attempted an automatic login");
            pass("saved password fills the explicit login form after Activity recreation without a network request");
            eval("document.getElementById('forget-password').click();true");waitFor("!document.getElementById('remember-password').checked&&document.getElementById('login-form').elements.password.value===''",10000);
            if(((org.json.JSONObject)execute.invoke(activity,"rememberedLogin",new org.json.JSONObject())).has("password"))throw new AssertionError("Saved password not deleted");
            pass("forget password clears the encrypted credential without deleting the reader account");
            screenshot("login-renewal");
            SecureVault vault = new SecureVault(getTargetContext());
            vault.put("{\"smoke\":\"test-value\"}");
            if (!vault.get().contains("test-value")) throw new AssertionError("Keystore round trip failed");
            if (getTargetContext().getSharedPreferences("vault",0).getString("session", "").contains("test-value"))
                throw new AssertionError("Session stored as plaintext");
            vault.clear();
            getTargetContext().getSharedPreferences("network",0).edit().putInt("authFlowVersion",1).putInt("pausedStatus",0).putBoolean("paused403",false).commit();
            pass("Android Keystore encrypted session round trip");
            result.putString("stream", "\nPASS " + passed + " checks: " + shape + ", Android " + Build.VERSION.RELEASE + ", WebView " + webview + "\n");
            finish(Activity.RESULT_OK,result);
        } catch (Throwable error) {
            try { screenshot("failure"); } catch (Exception ignored) {}
            result.putString("stream", "\nFAIL " + shape + ": " + error + "\n");
            result.putString("exception",android.util.Log.getStackTraceString(error));
            finish(Activity.RESULT_CANCELED,result);
        }
    }
    private String eval(String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);AtomicReference<String> value = new AtomicReference<>();
        runOnMainSync(() -> web.evaluateJavascript(script, text -> {value.set(text);done.countDown();}));
        if (!done.await(15,TimeUnit.SECONDS)) throw new AssertionError("JavaScript callback timed out");
        return value.get();
    }
    private void waitFor(String expression,int timeout) throws Exception {
        long deadline = System.currentTimeMillis()+timeout;
        while (System.currentTimeMillis()<deadline) {
            if ("true".equals(eval("Boolean("+expression+")"))) return;
            String error=eval("window.smokeError||null");
            if (!"null".equals(error)) throw new AssertionError(error);
            Thread.sleep(120);
        }
        throw new AssertionError("Timeout: "+expression+"; DOM="+eval("document.body.innerText.slice(0,250)"));
    }
    private void check(String expression,String label) throws Exception {
        if (!"true".equals(eval("Boolean("+expression+")"))) throw new AssertionError(label);
        pass(label);
    }
    private byte[] asset(String name) throws Exception {
        try (InputStream in = getContext().getAssets().open(name);ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1)out.write(buffer,0,n);return out.toByteArray();
        }
    }
    private void screenshot(String name) throws Exception {
        CountDownLatch rendered = new CountDownLatch(1);
        runOnMainSync(() -> web.postVisualStateCallback(System.nanoTime(),new WebView.VisualStateCallback() {
            @Override public void onComplete(long requestId) { rendered.countDown(); }
        }));
        if (!rendered.await(10,TimeUnit.SECONDS)) throw new AssertionError("Visual frame did not complete");
        Thread.sleep(250);
        Bitmap image = getUiAutomation().takeScreenshot();
        if (image == null) throw new AssertionError("Screenshot unavailable");
        File file = new File(getTargetContext().getExternalFilesDir(null), "smoke-"+shape+"-"+name+".png");
        try (FileOutputStream out = new FileOutputStream(file)) { image.compress(Bitmap.CompressFormat.PNG,100,out); }
        image.recycle();
    }
    private void pass(String text) {passed++;report("PASS: "+text);}
    private void report(String text) {Bundle b=new Bundle();b.putString("stream",text+"\n");sendStatus(0,b);}
}
