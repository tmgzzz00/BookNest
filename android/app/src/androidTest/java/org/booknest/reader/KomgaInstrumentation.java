package org.booknest.reader;

import android.app.*;
import android.content.*;
import android.os.*;
import android.graphics.*;
import android.view.ViewGroup;
import android.webkit.WebView;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

/** Owned-emulator test only. All native HTTPS requests terminate in this fixture. */
public final class KomgaInstrumentation extends Instrumentation {
    int passed,requests,basic,patches,page=2;boolean denied,rejectLogin;String lastSeriesQuery="",lastBookQuery="";WebView web;Activity activity;
    byte[] png;
    @Override public void onCreate(Bundle args){super.onCreate(args);start();}
    void check(boolean yes,String text){if(!yes)throw new AssertionError(text);passed++;Bundle b=new Bundle();b.putString("stream","PASS: "+text+"\n");sendStatus(0,b);}
    @Override public void onStart(){Bundle results=new Bundle();try{
        Bitmap image=Bitmap.createBitmap(500,750,Bitmap.Config.ARGB_8888);Canvas canvas=new Canvas(image);canvas.drawColor(Color.WHITE);Paint paint=new Paint();paint.setColor(Color.BLACK);paint.setTextSize(26);canvas.drawText("BOOKNEST COMIC TEST",35,45,paint);paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(3);
        for(int y=80;y<600;y+=205){canvas.drawRect(25,y,475,y+180,paint);canvas.drawCircle(140,y+80,36,paint);canvas.drawLine(140,y+116,140,y+162,paint);canvas.drawLine(140,y+130,200,y+110,paint);canvas.drawCircle(340,y+80,36,paint);canvas.drawLine(340,y+116,340,y+162,paint);}ByteArrayOutputStream bytes=new ByteArrayOutputStream();image.compress(Bitmap.CompressFormat.PNG,100,bytes);png=bytes.toByteArray();image.recycle();
        URL.setURLStreamHandlerFactory(protocol->"https".equals(protocol)?new URLStreamHandler(){@Override protected URLConnection openConnection(URL url)throws IOException{if(!url.getHost().equals("komga.test"))throw new IOException("External HTTPS forbidden by Komga test fixture");return new Fixture(url);}}:null);
        Context target=getTargetContext();new SecureVault(target,"komga-session").clear();new SecureVault(target,"komga-credentials").clear();target.getSharedPreferences("komga-network",0).edit().clear().commit();
        String calibre="{\"server\":\"https://calibre.test/\",\"marker\":\"untouched\"}";new SecureVault(target).put(calibre);
        KomgaClient client=new KomgaClient(target);
        check(client.restore().optString("account").isEmpty(),"Komga can start with no Calibre login");
        check(!KomgaClient.allowed("api/v1/books/../users","GET")&&!KomgaClient.allowed("api/v1/books/b1","DELETE"),"native Komga bridge rejects traversal and destructive API paths");
        client.execute("komgaLogin",new JSONObject().put("server","https://komga.test/").put("username","comic@test").put("password","fixture-password").put("rememberPassword",true));
        check(basic==1&&requests==1,"one explicit Basic login obtains a session without retries");
        check(new SecureVault(target).get().equals(calibre),"Komga login preserves Calibre session vault");
        int beforeAutofill=requests;JSONObject remembered=(JSONObject)client.execute("komgaRememberedLogin",new JSONObject());
        check(remembered.optString("username").equals("comic@test")&&remembered.optString("password").equals("fixture-password")&&requests==beforeAutofill,"opt-in credentials restore without network authentication");
        check(!target.getSharedPreferences("vault-komga-credentials",0).getString("session","").contains("fixture-password"),"Komga password is encrypted in its separate preference vault");
        rejectLogin=true;try{client.execute("komgaLogin",new JSONObject().put("server","https://komga.test/").put("username","wrong@test").put("password","wrong"));throw new AssertionError("expected login failure");}catch(IOException expected){}
        rejectLogin=false;client.execute("komgaResume",new JSONObject());
        check(((JSONObject)client.execute("komgaRememberedLogin",new JSONObject())).optString("password").equals("fixture-password"),"failed login does not replace saved credentials");
        check(KomgaClient.allowed("api/v1/books/list?page=0","POST")&&!KomgaClient.allowed("api/v1/libraries","POST"),"only read-only book search is allowed as Komga POST");
        JSONObject list=(JSONObject)client.execute("komgaApi",new JSONObject().put("path","api/v1/series?size=40"));
        check(list.getInt("status")==200,"native API reuses the Komga token without sending password");
        JSONObject libraries=(JSONObject)client.execute("komgaApi",new JSONObject().put("path","api/v1/libraries"));
        check(libraries.getJSONArray("body").getJSONObject(0).getString("name").equals("만화 (완결)")&&!KomgaClient.allowed("api/v1/libraries","DELETE"),"native library categories use account session and do not allow administration");
        client.execute("komgaApi",new JSONObject().put("path","api/v1/books/b1/read-progress").put("method","PATCH").put("body",new JSONObject().put("page",3).put("completed",false)));
        check(patches==1&&page==3,"Android PATCH saves page progress to Komga");
        KomgaClient restored=new KomgaClient(target);check(!restored.restore().getString("account").isEmpty(),"Komga session restores independently from encrypted vault");
        client.execute("komgaStateSet",new JSONObject().put("pending",new JSONObject().put("b1",new JSONObject().put("page",4))));
        check(((JSONObject)restored.execute("komgaStateGet",new JSONObject())).getJSONObject("pending").has("b1"),"pending comic positions persist across Activity/client restart");
        try{client.execute("komgaStateSet",new JSONObject().put("_account","wrong-account").put("pending",new JSONObject()));throw new AssertionError("cross-account write accepted");}catch(IOException expected){}
        check(((JSONObject)restored.execute("komgaStateGet",new JSONObject())).getJSONObject("pending").has("b1"),"late state saves from another account cannot overwrite this account");
        client.execute("komgaStateSet",new JSONObject().put("pending",new JSONObject()));
        denied=true;try{client.execute("komgaApi",new JSONObject().put("path","api/v1/books/b1"));throw new AssertionError("expected 401");}catch(IOException expected){}
        int before=requests;try{client.execute("komgaApi",new JSONObject().put("path","api/v1/books/b1"));}catch(IOException expected){}
        check(requests==before&&client.restore().getInt("paused")==401,"401 pauses queued/future Komga requests without affecting Calibre");
        denied=false;client.execute("komgaResume",new JSONObject());page=2;
        activity=startActivitySync(new Intent(target,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        runOnMainSync(()->web=(WebView)((ViewGroup)((ViewGroup)activity.findViewById(android.R.id.content)).getChildAt(0)).getChildAt(0));
        waitJs("document.documentElement.dataset.service==='comics'&&document.querySelector('.comic-card')",20000);
        check(true,"real WebView opens Komga first with only Komga logged in");
        js("document.getElementById('komga-category').value='library:end';document.getElementById('komga-category').dispatchEvent(new Event('change'));true");
        waitJs("!document.getElementById('komga-refresh').disabled&&document.querySelector('.comic-card')",5000);
        check(lastSeriesQuery.contains("library_id=end"),"real Android category selection filters series with the server library ID");
        js("document.getElementById('komga-renew').click();true");waitJs("document.getElementById('komga-remember-password').checked",5000);
        check(js("document.querySelector('#komga-login-form input[name=password]').value==='fixture-password'&&document.getElementById('komga-account')===null").equals("true"),"login renew fills saved password but connected header contains no account/server");
        js("document.getElementById('komga-forget-password').click();true");waitJs("document.querySelector('#komga-login-form input[name=password]').value===''&&!document.getElementById('komga-remember-password').checked",5000);
        check(((JSONObject)client.execute("komgaRememberedLogin",new JSONObject())).length()==0&&!client.restore().getString("account").isEmpty(),"forgetting credentials retains the active Komga session");
        js("document.getElementById('komga-retry').click();true");waitJs("!document.getElementById('komga-shelf').hidden&&!document.getElementById('komga-refresh').disabled",5000);
        js("document.getElementById('komga-latest').click();true");waitJs("document.getElementById('komga-heading').textContent.startsWith('최근 업데이트')&&!document.getElementById('komga-refresh').disabled",5000);
        check(lastBookQuery.contains("createdDate"),"latest updates request newly added books from server");
        js("document.getElementById('komga-reading').click();true");waitJs("document.getElementById('komga-heading').textContent.startsWith('읽고 있는 만화')&&!document.getElementById('komga-refresh').disabled",5000);
        check(lastBookQuery.contains("readProgress.lastModified"),"reading list uses server read timestamps in descending order");
        js("document.getElementById('komga-all').click();true");waitJs("!document.getElementById('komga-refresh').disabled",5000);
        js("document.getElementById('service-library').click();true");waitJs("getComputedStyle(document.getElementById('login')).display!=='none'",5000);
        check(true,"unconnected Calibre tab shows its own login screen");
        js("document.getElementById('service-comics').click();true");waitJs("document.querySelector('.comic-card')&&!document.getElementById('komga-refresh').disabled",5000);
        js("document.querySelector('.comic-card').click();true");waitJs("document.querySelector('.comic-card strong').textContent==='Comic 1'",5000);
        js("document.querySelector('.comic-card').click();true");waitJs("!document.getElementById('comic-reader').hidden&&document.getElementById('comic-image').naturalWidth===500&&document.getElementById('comic-page-loading').hidden",10000);
        check(js("document.getElementById('comic-page').value==='2'").equals("true"),"native image bridge displays the server's saved page in the real reader");
        js("document.getElementById('comic-spread-mode').value='one';document.getElementById('comic-spread-mode').dispatchEvent(new Event('change'));true");waitJs("document.getElementById('comic-image-second').hidden&&document.getElementById('comic-page-loading').hidden",5000);
        js("document.getElementById('comic-next').click();true");waitJs("document.getElementById('comic-page').value==='3'",5000);Thread.sleep(1800);
        check(page==3,"real comic UI advances and synchronizes the displayed page");
        js("document.getElementById('comic-spread-mode').value='two';document.getElementById('comic-spread-mode').dispatchEvent(new Event('change'));true");
        waitJs("!document.getElementById('comic-image-second').hidden&&document.getElementById('comic-image-second').naturalWidth===500&&document.getElementById('comic-page-loading').hidden",5000);
        check(js("document.getElementById('comic-page').value==='3'&&document.getElementById('comic-next').disabled").equals("true"),"two-page display keeps anchor and disables next at final spread");
        js("document.getElementById('comic-direction').value='rtl';document.getElementById('comic-direction').dispatchEvent(new Event('change'));true");
        check(js("document.getElementById('comic-image-second').getBoundingClientRect().left<document.getElementById('comic-image').getBoundingClientRect().left").equals("true"),"RTL comic spread places the earlier page on the right");
        Thread.sleep(750); // Let the compositor present the new spread before the screenshot.
        Bitmap shot=getUiAutomation().takeScreenshot();if(shot!=null){try(FileOutputStream out=new FileOutputStream(new File(target.getExternalFilesDir(null),"komga-reader.png"))){shot.compress(Bitmap.CompressFormat.PNG,100,out);}shot.recycle();}
        js("document.getElementById('comic-series').click();true");waitJs("document.getElementById('comic-reader').hidden&&!document.getElementById('komga-refresh').disabled&&document.getElementById('komga-heading').textContent==='Comic Series'",5000);
        check(page==3&&lastBookQuery.contains("metadata.numberSort")&&!lastBookQuery.contains("read_status"),"series button preserves progress and opens every volume in numeric order");
        js("document.querySelector('.comic-card').click();true");waitJs("!document.getElementById('comic-reader').hidden&&document.getElementById('comic-page-loading').hidden",5000);
        check(js("document.getElementById('comic-page').value==='3'").equals("true"),"reopening from parent series resumes the saved page");
        js("document.getElementById('comic-close').click();true");waitJs("document.getElementById('comic-reader').hidden",5000);
        client.execute("komgaLogout",new JSONObject());check(new SecureVault(target).get().equals(calibre),"Komga disconnect leaves the other service login untouched");
        results.putString("stream","Komga native tests passed: "+passed+"\n");finish(Activity.RESULT_OK,results);
    }catch(Throwable e){results.putString("stream","FAIL: "+android.util.Log.getStackTraceString(e));finish(Activity.RESULT_CANCELED,results);}}
    String js(String code)throws Exception{AtomicReference<String> result=new AtomicReference<>();CountDownLatch latch=new CountDownLatch(1);runOnMainSync(()->web.evaluateJavascript(code,value->{result.set(value);latch.countDown();}));if(!latch.await(5,TimeUnit.SECONDS))throw new AssertionError("JS timeout");return result.get();}
    void waitJs(String condition,long timeout)throws Exception{long until=System.currentTimeMillis()+timeout;while(System.currentTimeMillis()<until){if("true".equals(js("!!("+condition+")")))return;Thread.sleep(100);}throw new AssertionError("UI timeout: "+condition+"; "+js("document.body.innerText"));}
    final class Fixture extends HttpURLConnection{
        byte[] body;boolean prepared;String type="application/json";ByteArrayOutputStream sent=new ByteArrayOutputStream();
        Fixture(URL url){super(url);}
        @Override public void setRequestMethod(String method){this.method=method;}
        void prepare(){if(prepared)return;prepared=true;requests++;responseCode=200;String path=url.getPath(),text="{}";
            if(path.equals("/api/v2/users/me")){if(getRequestProperty("Authorization")==null)throw new AssertionError("missing login Basic");basic++;if(rejectLogin){responseCode=401;text="{}";}else text="{\"id\":\"comic-user\",\"email\":\"comic@test\"}";}
            else{if(getRequestProperty("Authorization")!=null)throw new AssertionError("password reused");if(!"fixture-token".equals(getRequestProperty("X-Auth-Token")))throw new AssertionError("missing session token");
                if(denied){responseCode=401;text="{}";}
                else if(path.contains("thumbnail")||path.contains("/pages/")){type="image/png";body=png;}
                else if(path.endsWith("read-progress")){try{JSONObject json=new JSONObject(sent.toString("UTF-8"));page=json.getInt("page");patches++;responseCode=204;text="";}catch(Exception e){throw new AssertionError(e);}}
                else if(path.equals("/api/v1/libraries"))text="[{\"id\":\"end\",\"name\":\"만화 (완결)\"},{\"id\":\"run\",\"name\":\"만화(연재)\"}]";
                else if(path.equals("/api/v1/collections"))text="{\"content\":[],\"last\":true,\"totalPages\":0}";
                else if(path.equals("/api/v1/books/b1"))text=book();
                else if(path.equals("/api/v1/series/s1"))text="{\"id\":\"s1\",\"metadata\":{\"title\":\"Comic Series\"},\"booksCount\":1}";
                else if(path.endsWith("/books")||path.equals("/api/v1/books"))text="{\"content\":["+book()+"],\"last\":true,\"totalElements\":1}";
                else text="{\"content\":[{\"id\":\"s1\",\"metadata\":{\"title\":\"Comic Series\"},\"booksCount\":1}],\"last\":true,\"totalElements\":1}";
            }if(path.equals("/api/v1/series"))lastSeriesQuery=url.getQuery()==null?"":url.getQuery();if(path.endsWith("/books")||path.equals("/api/v1/books/list"))lastBookQuery=java.net.URLDecoder.decode(url.getQuery()==null?"":url.getQuery(),java.nio.charset.StandardCharsets.UTF_8);if(body==null)body=text.getBytes(StandardCharsets.UTF_8);
        }
        String book(){return "{\"id\":\"b1\",\"seriesId\":\"s1\",\"metadata\":{\"title\":\"Comic 1\"},\"media\":{\"status\":\"READY\",\"pagesCount\":4,\"mediaProfile\":\"DIVINA\"},\"readProgress\":{\"page\":"+page+",\"completed\":false,\"lastModified\":\"same\"},\"fileHash\":\"original\"}";}
        @Override public int getResponseCode(){prepare();return responseCode;}
        @Override public String getHeaderField(String key){prepare();return key.equalsIgnoreCase("X-Auth-Token")&&url.getPath().endsWith("/me")?"fixture-token":null;}
        @Override public Map<String,List<String>> getHeaderFields(){return Collections.emptyMap();}
        @Override public String getContentType(){prepare();return type;}
        @Override public InputStream getInputStream(){prepare();return new ByteArrayInputStream(body);}
        @Override public InputStream getErrorStream(){return getInputStream();}
        @Override public OutputStream getOutputStream(){return sent;}
        @Override public void connect(){}@Override public void disconnect(){}@Override public boolean usingProxy(){return false;}
    }
}
