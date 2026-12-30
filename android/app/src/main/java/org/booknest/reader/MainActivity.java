package org.booknest.reader;

import android.app.Activity;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.WindowInsets;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.widget.FrameLayout;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final long CACHE_LIMIT = 512L * 1024 * 1024;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final ExecutorService downloads = Executors.newSingleThreadExecutor();
    private final ExecutorService effects = Executors.newSingleThreadExecutor();
    private final ExecutorService speechOps = Executors.newSingleThreadExecutor();
    private PageCurlOverlay curlOverlay;
    private String curlId;
    private android.animation.ValueAnimator curlAnimator;
    private final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ORIGINAL_SERVER);
    private WebView view;
    private SecureVault vault;
    private SecureVault credentials;
    private KomgaClient komga;
    private final ExecutorService komgaOps=Executors.newSingleThreadExecutor();
    private RequestGate requestGate;
    private NetworkTransport transport;
    private static final String PAUSED = "[HTTP403_PAUSED] HTTP 403을 받아 자동 요청을 멈췄어요. 차단 원인을 해결한 뒤 상단의 재시도를 눌러주세요.";
    private JSONObject config = new JSONObject();
    private String csrf = "";
    private volatile String account = "";
    private volatile boolean readerOpen = false;
    private boolean readerFullscreen=false, darkAppearance=false;
    private volatile boolean buttonsReversed = false;
    private volatile boolean volumeKeys = true;
    private boolean leaving = false;
    private volatile boolean foreground=false;
    private volatile boolean closing=false;
    private SpeechQueueStore speechQueue;
    private AppUpdates appUpdates;
    private final ExecutorService updateOps=Executors.newSingleThreadExecutor();

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        appUpdates=new AppUpdates(this);
        vault = new SecureVault(this);komga=new KomgaClient(this);
        credentials=new SecureVault(this,"credentials");
        requestGate = new RequestGate(getSharedPreferences("network",0).getInt("pausedStatus",
            getSharedPreferences("network",0).getBoolean("paused403",false) ? 403 : 0));
        transport = new NetworkTransport(requestGate);
        try {
            config = new JSONObject(vault.get()); account = config.optString("account");
            JSONArray savedCookies = config.optJSONArray("cookies");
            if (savedCookies != null && !config.optString("server").isEmpty()) {
                URI base = URI.create(config.getString("server"));
                for (int i = 0; i < savedCookies.length(); i++) {
                    JSONObject savedCookie = savedCookies.getJSONObject(i);
                    long expires = savedCookie.optLong("expires", 0);
                    if (expires > 0 && expires < System.currentTimeMillis()) continue;
                    for (HttpCookie cookie : HttpCookie.parse(savedCookie.getString("header"))) {
                        cookie.setPath(savedCookie.optString("path", "/"));
                        cookie.setSecure(true); cookies.getCookieStore().add(base, cookie);
                    }
                }
            }
        } catch (Exception ignored) { vault.clear(); config = new JSONObject(); account = ""; }
        if (!account.isEmpty() && getSharedPreferences("network",0).getInt("authFlowVersion",0)<1) {
            requestGate=new RequestGate(401); transport=new NetworkTransport(requestGate);
            getSharedPreferences("network",0).edit().putInt("pausedStatus",401).putBoolean("paused403",false).apply();
        }
        view = new WebView(this); view.setBackgroundColor(0xffffffff);
        view.setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
        FrameLayout frame = new FrameLayout(this); frame.setBackgroundColor(0xffffffff);
        frame.addView(view,new FrameLayout.LayoutParams(-1,-1)); setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(bars.left,bars.top,bars.right,bars.bottom); return WindowInsets.CONSUMED;
            });
            frame.requestApplyInsets();
        } else frame.setFitsSystemWindows(true);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true); settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false); settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/komga/",path -> komga.image(path))
            .addPathHandler("/covers/", path -> {
                try {
                    if (!path.matches("[0-9]+-[a-f0-9]{64}\\.jpg") || account.isEmpty()) return blocked();
                    File dir = new File(accountDir(), "covers"); if (!dir.exists()) dir.mkdirs();
                    File file = new File(dir, path);
                    if (!file.isFile()) {
                        try (NetworkTransport.Permit permit = transport.enter(true)) {
                        String bookId = path.substring(0, path.indexOf('-'));
                        URI uri = base().resolve("reader-sync/v1/books/" + bookId + "/cover");
                        HttpURLConnection c = connection(uri, "GET");
                        try {
                            String type = c.getContentType();
                            int status = c.getResponseCode(); noteStatus(status);
                            if (status != 200 || type == null || !type.startsWith("image/")) return blocked();
                            atomicWrite(file, readLimited(c.getInputStream(), 2 * 1024 * 1024));
                        } finally { c.disconnect(); }
                        }
                    }
                    return new WebResourceResponse("image/jpeg", null, new FileInputStream(file));
                } catch (Exception e) { return blocked(); }
            })
            .addPathHandler("/books/", path -> {
                try {
                    if (!path.matches("[a-f0-9]{64}\\.(epub|pdf)") || account.isEmpty()) return blocked();
                    File file = new File(bookDir(), path);
                    if (!file.isFile()) return blocked();
                    return new WebResourceResponse(path.endsWith(".pdf") ? "application/pdf" : "application/epub+zip", null, new FileInputStream(file));
                } catch (Exception e) { return blocked(); }
            }).build();
        view.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (!ORIGIN.equals(r.getUrl().getScheme() + "://" + r.getUrl().getHost())) return blocked();
                WebResourceResponse response = loader.shouldInterceptRequest(r.getUrl());
                String path = r.getUrl().getPath();
                // Older Android MIME tables do not know .mjs. Module scripts require
                // an explicit JavaScript MIME type, including PDF.js and its worker.
                if (response != null && path != null && (path.endsWith(".mjs") || path.endsWith(".js"))) {
                    response.setMimeType("text/javascript"); response.setEncoding("UTF-8");
                }
                return response == null ? blocked() : response;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                // Never navigate the privileged main frame to an EPUB document or a remote site.
                String url = r.getUrl().toString();
                return r.isForMainFrame() || !(url.startsWith("blob:") || url.equals("about:blank") || url.equals("about:srcdoc"));
            }
        });
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Toast.makeText(this, "Android System WebView를 업데이트한 뒤 다시 실행해 주세요.", Toast.LENGTH_LONG).show(); finish(); return;
        }
        WebViewCompat.addWebMessageListener(view, "BookNestNative", Collections.singleton(ORIGIN), (v, message, origin, mainFrame, reply) -> {
            if (closing||isDestroyed()||!mainFrame || !ORIGIN.equals(origin.toString())) return;
            final String text = message.getData();
            ExecutorService worker = text != null && (text.contains("\"stateSet\"") || text.contains("\"stateGet\"") || text.contains("\"shelfGet\"") || text.contains("\"shelfSet\"")) ? disk : io;
            if (text != null && text.contains("\"openBook\"")) worker = downloads;
            if(text!=null&&(text.contains("\"rememberedLogin\"")||text.contains("\"forgetPassword\"")))worker=disk;
            if(text!=null&&text.matches("(?s).*\"op\"\\s*:\\s*\"tts[A-Za-z]+\".*"))worker=speechOps;
            if(text!=null&&(text.contains("\"pageSnapshot\"")||text.contains("\"frameReady\"")||text.contains("\"turnState\"")||text.contains("\"turnSettle\"")||text.contains("\"turnDispose\"")))worker=effects;
            if(text!=null&&text.matches("(?s).*\"op\"\\s*:\\s*\"komga[A-Za-z]+\".*"))worker=komgaOps;
            if(text!=null&&(text.contains("\"updateCheck\"")||text.contains("\"updateDownload\"")||text.contains("\"updateInstall\"")))worker=updateOps;
            try{worker.execute(() -> {
                if(closing)return;
                JSONObject result = new JSONObject();
                try {
                    JSONObject req = new JSONObject(text); result.put("id", req.getLong("id"));
                    result.put("data", execute(req.getString("op"), req.optJSONObject("args")));
                } catch (Exception e) {
                    try { result.put("error", e instanceof ApiError ? e.getMessage() : readableError(e)); } catch (Exception ignored) {}
                }
                runOnUiThread(() -> { if (!closing&&!isDestroyed()) reply.postMessage(result.toString()); });
            });}catch(java.util.concurrent.RejectedExecutionException ignored){}
        });
        view.loadUrl(ORIGIN + "/assets/index.html");
    }

    private void afterRenderedFrame(Runnable ready){
        view.postVisualStateCallback(System.nanoTime(),new WebView.VisualStateCallback(){
            @Override public void onComplete(long requestId){view.postOnAnimation(()->view.postOnAnimation(ready));}
        });
        view.invalidate();
    }

    private void disposeNativeCurl(){
        if(curlAnimator!=null){curlAnimator.cancel();curlAnimator=null;}
        if(curlOverlay!=null){((android.view.ViewGroup)curlOverlay.getParent()).removeView(curlOverlay);curlOverlay.release();curlOverlay=null;curlId=null;}
    }
    private JSONObject rememberedLogin(){
        try{JSONObject saved=new JSONObject(credentials.get());if(saved.optString("password").isEmpty())return new JSONObject();
            JSONObject user=config.optJSONObject("user");if(!account.isEmpty()&&(!config.optString("server").equals(saved.optString("server"))||user==null||user.optLong("id",-1)!=saved.optLong("userId",-2)))return new JSONObject();return saved;
        }catch(Exception ignored){credentials.clear();return new JSONObject();}
    }

    private Object execute(String op, JSONObject args) throws Exception {
        if(op.startsWith("komga"))return komga.execute(op,args==null?new JSONObject():args);
        if (args == null) args = new JSONObject();
        if(args.has("_account")&&!account.equals(args.optString("_account")))throw new ApiError("계정이 변경됐어요. 다시 연결해 주세요.");
        switch (op) {
            case "updateCheck": return appUpdates.check();
            case "updateDownload": return appUpdates.download();
            case "updateInstall": return appUpdates.install();
            case "ttsBegin": {
                if(account.isEmpty())throw new ApiError("책을 연 뒤 다시 눌러주세요.");
                if(speechQueue!=null)speechQueue.abort();speechQueue=new SpeechQueueStore(accountDir());return speechQueue.begin(args,account);
            }
            case "ttsAppend": if(speechQueue==null)throw new ApiError("읽어주기를 다시 시작해 주세요.");else return speechQueue.append(args.getString("token"),args.getJSONArray("segments"));
            case "ttsAbort": if(speechQueue!=null)speechQueue.abort();return true;
            case "ttsCommit": {
                if(!foreground)throw new ApiError("화면을 켠 상태에서 읽어주기를 시작해 주세요.");
                if(speechQueue==null)throw new ApiError("읽어주기를 다시 시작해 주세요.");
                File queue=speechQueue.commit(args.getString("token"));java.util.concurrent.CompletableFuture<Boolean> started=new java.util.concurrent.CompletableFuture<>();
                runOnUiThread(()->{try{if(!foreground)throw new IllegalStateException();startForegroundService(new android.content.Intent(this,ReadAloudService.class).setAction(ReadAloudService.START).putExtra("queue",queue.getAbsolutePath()));
                    if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},82);
                    started.complete(true);
                }catch(Exception error){queue.delete();started.completeExceptionally(new ApiError("화면을 켠 상태에서 다시 읽어주기를 눌러주세요."));}});return started.get(5,java.util.concurrent.TimeUnit.SECONDS);
            }
            case "ttsStatus": return account.isEmpty()?new JSONObject():SpeechQueueStore.progress(accountDir(),account);
            case "ttsPause": startService(new android.content.Intent(this,ReadAloudService.class).setAction(ReadAloudService.PAUSE));return true;
            case "ttsResume": startService(new android.content.Intent(this,ReadAloudService.class).setAction(ReadAloudService.PLAY));return true;
            case "ttsStop": startService(new android.content.Intent(this,ReadAloudService.class).setAction(ReadAloudService.STOP));return true;
            case "ttsRate": startService(new android.content.Intent(this,ReadAloudService.class).setAction(ReadAloudService.RATE).putExtra("rate",(float)args.optDouble("rate",1)));return true;
            case "ttsSettings": runOnUiThread(()->{try{startActivity(new android.content.Intent("com.android.settings.TTS_SETTINGS"));}catch(Exception ignored){startActivity(new android.content.Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS));}});return true;
            case "turnState": {
                final JSONObject state=args;runOnUiThread(()->{if(curlOverlay!=null&&Objects.equals(curlId,state.optString("id")))curlOverlay.update((float)state.optDouble("progress",0),(float)state.optDouble("tilt",.18),state.optBoolean("held",true));});return true;
            }
            case "turnDispose": {
                final String id=args.optString("id");runOnUiThread(()->{if(id.isEmpty()||Objects.equals(curlId,id))disposeNativeCurl();});return true;
            }
            case "turnSettle": {
                final JSONObject state=args;java.util.concurrent.CompletableFuture<Boolean> done=new java.util.concurrent.CompletableFuture<>();
                runOnUiThread(()->{
                    if(curlOverlay==null||!Objects.equals(curlId,state.optString("id"))){done.complete(false);return;}
                    final PageCurlOverlay overlay=curlOverlay;float from=overlay.progress(),to=state.optBoolean("commit")?1:0,tilt=overlay.tilt();
                    curlAnimator=android.animation.ValueAnimator.ofFloat(from,to);curlAnimator.setDuration(Math.max(250,(long)(Math.min(2000,Math.max(250,state.optInt("duration",1100)))*Math.abs(to-from))));
                    curlAnimator.setInterpolator(new android.view.animation.AccelerateDecelerateInterpolator());
                    curlAnimator.addUpdateListener(value->overlay.update((Float)value.getAnimatedValue(),tilt,false));
                    curlAnimator.addListener(new android.animation.AnimatorListenerAdapter(){@Override public void onAnimationEnd(android.animation.Animator animation){done.complete(true);}});
                    curlAnimator.start();
                });return done.get(4,java.util.concurrent.TimeUnit.SECONDS);
            }
            case "appearance": {
                final boolean dark=args.optBoolean("dark",false);
                runOnUiThread(() -> {
                    int color=dark?0xff000000:0xffffffff;
                    view.setBackgroundColor(color);
                    ((android.view.View)view.getParent()).setBackgroundColor(color);
                    getWindow().setStatusBarColor(color);getWindow().setNavigationBarColor(color);
                    darkAppearance=dark;applyReaderBars();
                });
                return true;
            }
            case "frameReady": {
                java.util.concurrent.CompletableFuture<Boolean> ready=new java.util.concurrent.CompletableFuture<>();
                runOnUiThread(()->afterRenderedFrame(()->ready.complete(true)));
                return ready.get(3,java.util.concurrent.TimeUnit.SECONDS);
            }
            case "pageSnapshot": {
                final JSONObject area=args;
                final int[] bounds=new int[6];
                java.util.concurrent.CompletableFuture<android.graphics.Bitmap> capture=new java.util.concurrent.CompletableFuture<>();
                runOnUiThread(()->afterRenderedFrame(()->{
                    if(capture.isCancelled())return;
                    android.graphics.Bitmap bitmap=null;
                    try{
                        int width=view.getWidth(),height=view.getHeight();
                        if(width<1||height<1)throw new ApiError("화면을 준비하는 중입니다.");
                        int left=Math.max(0,Math.min(width-1,(int)Math.round(area.optDouble("x",0)*width)));
                        int top=Math.max(0,Math.min(height-1,(int)Math.round(area.optDouble("y",0)*height)));
                        int right=Math.max(left+1,Math.min(width,(int)Math.round((area.optDouble("x",0)+area.optDouble("width",1))*width)));
                        int bottom=Math.max(top+1,Math.min(height,(int)Math.round((area.optDouble("y",0)+area.optDouble("height",1))*height)));
                        bounds[0]=left;bounds[1]=top;bounds[2]=right-left;bounds[3]=bottom-top;bounds[4]=width;bounds[5]=height;
                        if((long)(right-left)*(bottom-top)>12000000)throw new ApiError("페이지 효과를 위한 화면 크기를 초과했습니다.");
                        bitmap=android.graphics.Bitmap.createBitmap(right-left,bottom-top,android.graphics.Bitmap.Config.ARGB_8888);
                        final android.graphics.Bitmap pixels=bitmap;
                        int[] location=new int[2];view.getLocationInWindow(location);
                        android.graphics.Rect source=new android.graphics.Rect(location[0]+left,location[1]+top,location[0]+right,location[1]+bottom);
                        android.view.PixelCopy.request(getWindow(),source,pixels,result->{
                            if(result==android.view.PixelCopy.SUCCESS){if(!capture.complete(pixels))pixels.recycle();}
                            else{pixels.recycle();capture.completeExceptionally(new ApiError("페이지 화면 캡처를 준비하지 못했습니다."));}
                        },new android.os.Handler(android.os.Looper.getMainLooper()));
                    }catch(Exception|OutOfMemoryError error){if(bitmap!=null&&!bitmap.isRecycled())bitmap.recycle();capture.completeExceptionally(error);}
                }));
                android.graphics.Bitmap pixels;
                try{pixels=capture.get(4,java.util.concurrent.TimeUnit.SECONDS);}catch(Exception error){capture.cancel(false);throw error;}
                java.util.concurrent.atomic.AtomicBoolean owned=new java.util.concurrent.atomic.AtomicBoolean(false);
                try{
                    if(area.optBoolean("nativeCover")){
                        final String id=UUID.randomUUID().toString();java.util.concurrent.CompletableFuture<String> installed=new java.util.concurrent.CompletableFuture<>();
                        runOnUiThread(()->{
                            if(installed.isCancelled())return;
                            disposeNativeCurl();owned.set(true);curlId=id;curlOverlay=new PageCurlOverlay(this,pixels,area.optInt("direction",1),area.optBoolean("dark"));
                            FrameLayout.LayoutParams layout=new FrameLayout.LayoutParams(bounds[2],bounds[3]);layout.leftMargin=bounds[0];layout.topMargin=bounds[1];
                            ((FrameLayout)view.getParent()).addView(curlOverlay,layout);installed.complete(id);
                        });
                        try{installed.get(3,java.util.concurrent.TimeUnit.SECONDS);}catch(Exception error){installed.cancel(false);runOnUiThread(()->{if(Objects.equals(curlId,id))disposeNativeCurl();});throw error;}
                        return new JSONObject().put("nativeCoverId",id);
                    }
                    java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();pixels.compress(android.graphics.Bitmap.CompressFormat.PNG,100,bytes);
                    return new JSONObject().put("url","data:image/png;base64,"+android.util.Base64.encodeToString(bytes.toByteArray(),android.util.Base64.NO_WRAP))
                        .put("left",bounds[0]).put("top",bounds[1]).put("width",bounds[2]).put("height",bounds[3]).put("viewportWidth",bounds[4]).put("viewportHeight",bounds[5]);
                }finally{if(!owned.get())pixels.recycle();}
            }
            case "restore": return new JSONObject().put("server", config.optString("server", BuildConfig.DEFAULT_CALIBRE_SERVER))
                .put("user", config.optJSONObject("user")).put("account", account).put("native", true).put("accessPaused", requestGate.isBlocked())
                .put("pauseStatus",requestGate.status()).put("deviceEink",isEinkDevice()).put("rememberedLogin",rememberedLogin());
            case "rememberedLogin": return rememberedLogin();
            case "forgetPassword": credentials.clear();return true;
            case "resumeRequests": if (requestGate.status()==401) throw new ApiError(pauseMessage(401)); resumeRequests(); return true;
            case "login": {String previous=account;resumeRequests();JSONObject result=login(args);if(!previous.isEmpty()&&!previous.equals(account))stopService(new android.content.Intent(this,ReadAloudService.class));
                if(args.optBoolean("rememberPassword")){credentials.put(new JSONObject().put("server",config.getString("server")).put("username",args.getString("username")).put("password",args.getString("password")).put("userId",config.getJSONObject("user").getLong("id")).toString());}else credentials.clear();return result.put("accountKey",account);}
            case "api": {
                String path = args.getString("path");
                if (!path.matches("reader-sync/v1/(bootstrap|recent|books(?:/[0-9]+(?:/(?:EPUB|PDF)/progress)?)?)(?:\\?[^#]*)?")) throw new ApiError("허용되지 않은 요청입니다.");
                String method = args.optString("method", "GET");
                if (!method.equals("GET") && !method.equals("PUT")) throw new ApiError("허용되지 않은 요청입니다.");
                Response r = request(path, method, args.has("body") ? args.getJSONObject("body").toString() : null, false);
                if (r.status == 400 && method.equals("PUT")) { bootstrap(); r = request(path, method, args.getJSONObject("body").toString(), false); }
                return r.jsonEnvelope();
            }
            case "bootstrap": return bootstrap();
            case "shelfGet": {File f=new File(accountDir(),"bookshelf.json");return f.isFile()?new JSONObject(new String(Files.readAllBytes(f.toPath()),StandardCharsets.UTF_8)):new JSONObject();}
            case "shelfSet": {atomicWrite(new File(accountDir(),"bookshelf.json"),args.getJSONObject("data").toString().getBytes(StandardCharsets.UTF_8));return true;}
            case "stateGet": { File f = new File(accountDir(), "state.json"); return f.isFile() ? new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8)) : new JSONObject(); }
            case "stateSet": { atomicWrite(new File(accountDir(), "state.json"), args.toString().getBytes(StandardCharsets.UTF_8)); return true; }
            case "openBook": return openBook(args);
            case "cacheList": return cacheList();
            case "pin": {
                File f = cacheFile(args.getString("key"));
                if (!f.isFile()) throw new ApiError("먼저 책을 열어 주세요.");
                File marker = new File(f.getPath() + ".keep");
                if (args.optBoolean("pinned")) atomicWrite(marker, new byte[0]); else Files.deleteIfExists(marker.toPath());
                return true;
            }
            case "removeCache": {
                File f = cacheFile(args.getString("key"));
                Files.deleteIfExists(new File(f.getPath() + ".keep").toPath()); Files.deleteIfExists(f.toPath()); return true;
            }
            case "readerFullscreen": {
                final boolean hidden=args.optBoolean("hidden");
                runOnUiThread(()->{readerFullscreen=readerOpen&&hidden;applyReaderBars();});return true;
            }
            case "readerState": {
                readerOpen = args.optBoolean("open");if(!readerOpen)runOnUiThread(()->{disposeNativeCurl();readerFullscreen=false;applyReaderBars();}); buttonsReversed = args.optBoolean("reverse"); volumeKeys = args.optBoolean("volume", true); return true;
            }
            case "logout": {
                stopService(new android.content.Intent(this,ReadAloudService.class));if(speechQueue!=null)speechQueue.abort();
                try { request("logout", "GET", null, false); } catch (Exception ignored) {}
                if (!account.isEmpty()) deleteInside(accountDir());
                cookies.getCookieStore().removeAll(); config = new JSONObject(); account = ""; csrf = ""; vault.clear();credentials.clear(); return true;
            }
            default: throw new ApiError("알 수 없는 작업입니다.");
        }
    }

    private JSONObject login(JSONObject args) throws Exception {
        String server = args.getString("server").trim();
        URI uri = new URI(server);
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null || uri.getRawQuery() != null || uri.getFragment() != null)
            throw new ApiError("https://로 시작하는 서버 주소를 입력해 주세요.");
        server = server.replaceAll("/+$", "") + "/";
        cookies.getCookieStore().removeAll(); csrf = "";
        JSONObject previous = config;
        config = new JSONObject().put("server", server);
        if (server.equals(previous.optString("server"))) {
            config.put("account",account).put("user",previous.optJSONObject("user"));
        }
        Response page = request("login", "GET", null, false);
        if (page.status != 200) throw new ApiError("로그인 화면에 연결하지 못했습니다. 주소를 확인해 주세요.");
        String token = csrfFromHtml(page.body);
        String form = "username=" + encode(args.getString("username")) + "&password=" + encode(args.getString("password")) + "&remember_me=on";
        if (!token.isEmpty()) form += "&csrf_token=" + encode(token);
        Response response = request("login", "POST", form, true);
        if (response.status == 429) throw new ApiError("로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.");
        if (response.status != 200 && response.status != 302 && response.status != 303) throw new ApiError("아이디 또는 비밀번호를 확인해 주세요.");
        JSONObject me = bootstrap();
        account = sha256(server + ":" + me.getJSONObject("user").getLong("id"));
        config.put("account", account).put("user", me.getJSONObject("user")); saveSession();
        getSharedPreferences("network",0).edit().putInt("authFlowVersion",1).apply();
        return me;
    }

    private JSONObject bootstrap() throws Exception {
        Response response = request("reader-sync/v1/bootstrap", "GET", null, false);
        if (response.status == 403) {
            String detail = "";
            try {
                if (new JSONObject(response.body).optString("error").equals("VIEWER_PERMISSION_REQUIRED"))
                    detail = " Calibre-Web 계정의 뷰어 권한이 필요합니다.";
            } catch (Exception ignored) {}
            throw new ApiError(PAUSED + detail);
        }
        if (response.status == 404) throw new ApiError("NAS에 BookNest 동기화 확장이 아직 설치되지 않았습니다. 함께 제공된 설치 안내를 확인해 주세요.");
        if (response.status == 401 || response.status == 302) throw new ApiError(pauseMessage(401));
        if (response.status != 200) throw new ApiError("서버 연결 실패 (" + response.status + ")");
        JSONObject me;
        try { me = new JSONObject(response.body); } catch (Exception e) { throw new ApiError("동기화 응답이 올바르지 않습니다. NAS 확장 설치를 확인해 주세요."); }
        if (me.optInt("protocol") != 1) throw new ApiError("지원하지 않는 동기화 버전입니다.");
        csrf = me.getString("csrf"); return me;
    }

    private Response request(String path, String method, String body, boolean form) throws Exception {
        try (NetworkTransport.Permit permit = transport.enter(false)) {
        URI uri = base().resolve(path);
        HttpURLConnection connection = connection(uri, method);
        try {
            if (body != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", form ? "application/x-www-form-urlencoded" : "application/json");
                if (!csrf.isEmpty()) connection.setRequestProperty("X-CSRFToken", csrf);
                try (OutputStream out = connection.getOutputStream()) { out.write(body.getBytes(StandardCharsets.UTF_8)); }
            }
            int status = connection.getResponseCode(); noteStatus(status); rememberCookies(uri, connection);
            InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            String text = input == null ? "" : new String(readLimited(input, 8 * 1024 * 1024), StandardCharsets.UTF_8);
            return new Response(status, text);
        } finally { connection.disconnect(); }
        }
    }

    private HttpURLConnection connection(URI uri, String method) throws Exception {
        if (requestGate.isBlocked()) throw new ApiError(pauseMessage(requestGate.status()));
        if (!uri.getScheme().equals("https") || !Objects.equals(uri.getHost(), base().getHost()) || uri.getPort() != base().getPort())
            throw new ApiError("다른 서버로의 연결이 차단됐습니다.");
        HttpURLConnection c = (HttpURLConnection) uri.toURL().openConnection();
        c.setInstanceFollowRedirects(false); c.setConnectTimeout(20000); c.setReadTimeout(60000);
        c.setRequestMethod(method); c.setRequestProperty("User-Agent", "BookNest/0.1 Android");
        c.setRequestProperty("Accept", "application/json,text/html,*/*");
        for (Map.Entry<String, List<String>> h : cookies.get(uri, Collections.emptyMap()).entrySet()) c.setRequestProperty(h.getKey(), String.join("; ", h.getValue()));
        return c;
    }

    private void noteStatus(int status) {
        if (!requestGate.observe(status)) return;
        getSharedPreferences("network",0).edit().putInt("pausedStatus",status).putBoolean("paused403",status==403).apply();
        runOnUiThread(() -> {
            if (view != null && !isDestroyed()) view.evaluateJavascript("window.booknestAccessDenied&&window.booknestAccessDenied("+status+")", null);
        });
    }

    private void resumeRequests() {
        requestGate.resumeManually();
        getSharedPreferences("network",0).edit().putInt("pausedStatus",0).putBoolean("paused403",false).apply();
    }

    private static String pauseMessage(int status) {
        return status == 401 ? "[HTTP401_PAUSED] 로그인 세션이 만료되어 요청을 멈췄어요. 보관한 책은 유지됩니다. 다시 로그인해 주세요." : PAUSED;
    }
    private static boolean isEinkDevice() {
        String name=(Build.MANUFACTURER+" "+Build.BRAND+" "+Build.MODEL).toLowerCase(Locale.ROOT);
        return name.contains("bigme") || name.contains("b7pro") || name.contains("b7 pro");
    }

    private synchronized void rememberCookies(URI uri, HttpURLConnection connection) throws Exception {
        cookies.put(uri, connection.getHeaderFields()); if (!account.isEmpty()) saveSession();
    }
    private synchronized void saveSession() throws Exception {
        JSONArray saved = new JSONArray();
        for (HttpCookie cookie : cookies.getCookieStore().getCookies()) {
            if (cookie.hasExpired()) continue;
            long expires = cookie.getMaxAge() < 0 ? 0 : System.currentTimeMillis() + cookie.getMaxAge() * 1000;
            saved.put(new JSONObject().put("header", cookie.getName() + "=" + cookie.getValue()).put("path", cookie.getPath()).put("expires", expires));
        }
        config.put("cookies", saved); vault.put(config.toString());
    }

    private JSONObject openBook(JSONObject args) throws Exception {
        long id = args.getLong("id"); String fmt = args.getString("format"); String fingerprint = args.getString("fingerprint");
        if (id < 1 || !(fmt.equals("EPUB") || fmt.equals("PDF")) || !fingerprint.matches("[a-f0-9]{64}")) throw new ApiError("올바르지 않은 책 정보입니다.");
        String key = sha256(args.getString("uuid") + ":" + fmt + ":" + fingerprint) + "." + fmt.toLowerCase(Locale.ROOT);
        File file = cacheFile(key);
        if (!file.isFile()) {
            try (NetworkTransport.Permit permit = transport.enter(false)) {
            File tmp = new File(file.getPath() + ".part");
            URI uri = base().resolve("reader-sync/v1/books/" + id + "/" + fmt + "/file");
            HttpURLConnection c = connection(uri, "GET");
            try {
                int status = c.getResponseCode();
                noteStatus(status);
                if (status != 200) {
                    String reference = "";
                    if (c.getErrorStream() != null) {
                        try {
                            JSONObject error = new JSONObject(new String(readLimited(c.getErrorStream(), 65536), StandardCharsets.UTF_8));
                            String errorId = error.optString("errorId");
                            if (errorId.matches("[a-f0-9]{12}")) reference = " · 오류 번호 " + errorId;
                        } catch (Exception ignored) {}
                    }
                    throw new ApiError("책을 불러오지 못했습니다. (HTTP " + status + ")" + reference);
                }
                rememberCookies(uri, c);
                String type = c.getContentType();
                if (type != null && type.contains("text/html")) throw new ApiError("책 파일 대신 로그인 화면이 반환됐습니다.");
                long expected = c.getContentLengthLong();
                if (expected > bookDir().getUsableSpace() - 32L * 1024 * 1024) throw new ApiError("기기 저장 공간이 부족합니다.");
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                    byte[] buffer = new byte[65536]; int n; long total = 0;
                    while ((n = in.read(buffer)) != -1) { out.write(buffer, 0, n); total += n; }
                    out.getFD().sync();
                    if (total < 5 || (expected >= 0 && total != expected)) throw new ApiError("책 전송이 완료되지 않았습니다. 다시 열어 주세요.");
                }
                try (FileInputStream check = new FileInputStream(tmp)) {
                    byte[] magic = new byte[5]; if (check.read(magic) != 5 ||
                        (fmt.equals("PDF") ? !new String(magic, StandardCharsets.US_ASCII).startsWith("%PDF-") : !(magic[0] == 'P' && magic[1] == 'K')))
                        throw new ApiError("책 파일 형식이 올바르지 않습니다.");
                }
                Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
            } finally { c.disconnect(); Files.deleteIfExists(tmp.toPath()); }
            }
        }
        file.setLastModified(System.currentTimeMillis()); prune(file);
        return new JSONObject().put("key", key).put("url", ORIGIN + "/books/" + key).put("size", file.length())
            .put("pinned", new File(file.getPath() + ".keep").exists());
    }

    private JSONArray cacheList() throws Exception {
        JSONArray result = new JSONArray(); File[] files = bookDir().listFiles();
        if (files != null) for (File f : files) if (f.getName().matches("[a-f0-9]{64}\\.(epub|pdf)"))
            result.put(new JSONObject().put("key", f.getName()).put("size", f.length()).put("pinned", new File(f.getPath() + ".keep").exists()));
        return result;
    }
    private void prune(File active) throws Exception {
        File[] files = bookDir().listFiles(f -> f.getName().matches("[a-f0-9]{64}\\.(epub|pdf)"));
        if (files == null) return;
        long total = 0; for (File f : files) total += f.length();
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        for (File f : files) if (total > CACHE_LIMIT && !f.equals(active) && !new File(f.getPath() + ".keep").exists()) {
            long size = f.length(); if (f.delete()) total -= size;
        }
    }
    private File accountDir() throws Exception {
        if (!account.matches("[a-f0-9]{64}")) throw new ApiError("먼저 로그인해 주세요.");
        File dir = new File(getFilesDir(), "accounts/" + account); if (!dir.exists() && !dir.mkdirs()) throw new IOException("저장 공간을 만들 수 없습니다."); return dir;
    }
    private File bookDir() throws Exception { File dir = new File(accountDir(), "books"); if (!dir.exists()) dir.mkdirs(); return dir; }
    private File cacheFile(String key) throws Exception {
        if (!key.matches("[a-f0-9]{64}\\.(epub|pdf)")) throw new ApiError("올바르지 않은 파일 이름입니다."); return new File(bookDir(), key);
    }
    private void deleteInside(File file) throws Exception {
        String root = new File(getFilesDir(), "accounts").getCanonicalPath() + File.separator;
        if (!file.getCanonicalPath().startsWith(root)) throw new IOException("Invalid deletion target");
        if (file.isDirectory()) { File[] children = file.listFiles(); if (children != null) for (File child : children) deleteInside(child); }
        Files.deleteIfExists(file.toPath());
    }
    private static void atomicWrite(File file, byte[] bytes) throws Exception {
        File tmp = new File(file.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(bytes); out.getFD().sync(); }
        Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
    }
    private URI base() throws Exception { return new URI(config.getString("server")); }
    private static String encode(String s) throws UnsupportedEncodingException { return URLEncoder.encode(s, "UTF-8"); }
    private static byte[] readLimited(InputStream input, int max) throws IOException {
        try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384]; int n;
            while ((n = in.read(buffer)) != -1) { if (out.size() + n > max) throw new IOException("응답이 너무 큽니다."); out.write(buffer, 0, n); } return out.toByteArray();
        }
    }
    private static String sha256(String text) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)); StringBuilder result = new StringBuilder();
        for (byte b : hash) result.append(String.format(Locale.ROOT, "%02x", b)); return result.toString();
    }
    private static String csrfFromHtml(String html) {
        Matcher inputs = Pattern.compile("<input\\b[^>]*>", Pattern.CASE_INSENSITIVE).matcher(html);
        while (inputs.find()) {
            String tag = inputs.group();
            if (Pattern.compile("name\\s*=\\s*['\"]csrf_token['\"]", Pattern.CASE_INSENSITIVE).matcher(tag).find()) {
                Matcher value = Pattern.compile("value\\s*=\\s*['\"]([^'\"]*)['\"]", Pattern.CASE_INSENSITIVE).matcher(tag);
                if (value.find()) return value.group(1);
            }
        } return "";
    }
    private static WebResourceResponse blocked() { return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", Collections.emptyMap(), new ByteArrayInputStream(new byte[0])); }
    private static String readableError(Exception e) {
        if (e instanceof NetworkTransport.Paused) return pauseMessage(((NetworkTransport.Paused)e).status);
        if (e instanceof UnknownHostException) return "서버 주소를 찾지 못했습니다. 인터넷 연결과 주소를 확인해 주세요.";
        if (e instanceof javax.net.ssl.SSLException) return "HTTPS 인증서를 확인할 수 없습니다. 서버 인증서를 확인해 주세요.";
        if (e instanceof SocketTimeoutException || e instanceof ConnectException) return "서버 연결 시간이 초과됐습니다. 저장된 책은 오프라인에서 열 수 있어요.";
        return e.getMessage() == null ? "작업을 완료하지 못했습니다." : e.getMessage();
    }
    private static class ApiError extends Exception { ApiError(String s) { super(s); } }
    private record Response(int status, String body) {
        JSONObject jsonEnvelope() throws Exception {
            Object data; try { data = new JSONObject(body); } catch (Exception e) { data = new JSONObject().put("error", "서버가 올바른 응답을 보내지 않았습니다."); }
            return new JSONObject().put("status", status).put("body", data);
        }
    }
    private void applyReaderBars() {
        if(view==null)return;
        if(Build.VERSION.SDK_INT>=30){
            android.view.WindowInsetsController controller=getWindow().getInsetsController();
            if(controller!=null){
                int light=android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(darkAppearance?0:light,light);
                controller.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if(readerFullscreen)controller.hide(WindowInsets.Type.systemBars());else controller.show(WindowInsets.Type.systemBars());
            }
        }else{
            int flags=darkAppearance?0:android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            if(readerFullscreen)flags|=android.view.View.SYSTEM_UI_FLAG_FULLSCREEN|android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
            view.setSystemUiVisibility(flags);
        }
    }
    @Override public void onWindowFocusChanged(boolean focused){super.onWindowFocusChanged(focused);if(focused)applyReaderBars();}
    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        boolean next = code == KeyEvent.KEYCODE_PAGE_DOWN || code == KeyEvent.KEYCODE_DPAD_RIGHT || (volumeKeys && code == KeyEvent.KEYCODE_VOLUME_DOWN);
        boolean prev = code == KeyEvent.KEYCODE_PAGE_UP || code == KeyEvent.KEYCODE_DPAD_LEFT || (volumeKeys && code == KeyEvent.KEYCODE_VOLUME_UP);
        if (readerOpen && (next || prev)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                boolean forward = buttonsReversed ? prev : next;
                view.evaluateJavascript("window.booknestTurn&&window.booknestTurn(" + (forward ? 1 : -1) + ")", null);
            } return true;
        } return super.dispatchKeyEvent(event);
    }
    @Override public void onBackPressed() {
        if (leaving) { finish(); return; }
        view.evaluateJavascript("window.booknestBack?window.booknestBack():false", result -> {
            if (!"true".equals(result)) { leaving = true; finish(); }
        });
    }
    @Override protected void onPause() {
        foreground=false;
        if (view != null) view.evaluateJavascript("window.booknestPause&&window.booknestPause()", null);
        super.onPause();
    }
    @Override protected void onResume(){super.onResume();foreground=true;if(view!=null)view.post(()->{if(!closing)view.evaluateJavascript("window.booknestResume&&window.booknestResume()",null);});}
    @Override protected void onDestroy() { closing=true;if(speechQueue!=null)speechQueue.abort();disposeNativeCurl();updateOps.shutdown();komgaOps.shutdown();io.shutdown(); disk.shutdown(); downloads.shutdown();effects.shutdown();speechOps.shutdown(); if (view != null) view.destroy(); super.onDestroy(); }
}
