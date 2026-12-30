package org.booknest.reader;

import android.content.Context;
import org.json.*;
import java.io.*;
import java.net.*;
import java.lang.reflect.Method;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

/** In-process HTTPS URL test double. It cannot connect to the user's NAS. */
final class AuthFixture {
    volatile boolean valid;
    final AtomicInteger denied=new AtomicInteger();
    final AtomicInteger total=new AtomicInteger();
    final AtomicInteger catalogs=new AtomicInteger();
    final byte[] epub;
    final String runId=UUID.randomUUID().toString();
    long sequentialMs,parallelMs;
    AuthFixture(Context context)throws Exception{
        try(InputStream in=context.getAssets().open("sample.epub");ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1)out.write(b,0,n);epub=out.toByteArray();
        }
        URL.setURLStreamHandlerFactory(protocol->"https".equals(protocol)?new URLStreamHandler(){
            @Override protected URLConnection openConnection(URL url)throws IOException{
                if(!"booknest.test".equals(url.getHost()))throw new IOException("External requests forbidden in auth fixture");
                return new Connection(url);
            }
        }:null);
    }
    final class Connection extends HttpURLConnection{
        final ByteArrayOutputStream sent=new ByteArrayOutputStream();
        byte[] body;String type="application/json";Map<String,List<String>> headers=new HashMap<>();boolean prepared;int delay;
        Connection(URL url){super(url);}
        void prepare(){
            if(prepared)return;prepared=true;total.incrementAndGet();responseCode=200;String path=url.getPath();String text="{}";
            if(path.equals("/login")&&getRequestMethod().equals("GET")){type="text/html";text="<input name='csrf_token' value='synthetic'>";}
            else if(path.equals("/login")){
                valid=true;responseCode=302;headers.put("Set-Cookie",List.of("session=synthetic; Path=/; Secure; HttpOnly"));
            }else if(!valid || !String.valueOf(getRequestProperty("Cookie")).contains("session=synthetic")){
                responseCode=401;denied.incrementAndGet();text="{\"error\":\"LOGIN_REQUIRED\"}";
            }else if(path.endsWith("bootstrap"))text="{\"protocol\":1,\"csrf\":\"synthetic\",\"user\":{\"id\":1888,\"name\":\"fixture\"}}";
            else if(path.endsWith("/file")){type="application/epub+zip";body=epub;if(!path.contains("/books/1/"))delay=300;}
            else if(path.endsWith("/progress")){text="{\"revision\":0,\"position\":null}";delay=180;}
            else if(path.equals("/reader-sync/v1/books/1"))text=metadata();
            else if(path.equals("/reader-sync/v1/books")){catalogs.incrementAndGet();text="{\"books\":["+metadata()+"],\"total\":1,\"nextOffset\":null}";}
            else text="{\"books\":[],\"total\":0,\"nextOffset\":null}";
            if(body==null)body=text.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        }
        @Override public int getResponseCode(){prepare();return responseCode;}
        @Override public Map<String,List<String>> getHeaderFields(){prepare();return headers;}
        @Override public String getContentType(){prepare();return type;}
        @Override public long getContentLengthLong(){prepare();return body.length;}
        @Override public OutputStream getOutputStream(){return sent;}
        @Override public InputStream getInputStream(){prepare();return new ByteArrayInputStream(body){boolean waited;
            @Override public synchronized int read(byte[] b,int off,int len){if(!waited){waited=true;try{Thread.sleep(delay);}catch(InterruptedException e){Thread.currentThread().interrupt();}}return super.read(b,off,len);}
        };}
        @Override public InputStream getErrorStream(){prepare();return responseCode>=400?getInputStream():null;}
        @Override public void connect(){}@Override public void disconnect(){}@Override public boolean usingProxy(){return false;}
    }
    void run(MainActivity activity)throws Exception{
        Method execute=MainActivity.class.getDeclaredMethod("execute",String.class,JSONObject.class);execute.setAccessible(true);
        JSONObject credentials=new JSONObject().put("server","https://booknest.test/").put("username","fixture").put("password","synthetic");
        execute.invoke(activity,"login",credentials);
        execute.invoke(activity,"stateSet",new JSONObject().put("keep",true));
        execute.invoke(activity,"openBook",book(1));
        int cached=((JSONArray)execute.invoke(activity,"cacheList",new JSONObject())).length();
        valid=false;
        JSONObject failed=(JSONObject)execute.invoke(activity,"api",api("reader-sync/v1/bootstrap"));
        if(failed.getInt("status")!=401)throw new AssertionError("expiry not detected");
        for(int i=0;i<10;i++){try{execute.invoke(activity,"api",api("reader-sync/v1/bootstrap"));}catch(java.lang.reflect.InvocationTargetException expected){}}
        if(denied.get()!=1)throw new AssertionError("expired session kept reaching the server");
        execute.invoke(activity,"openBook",book(1)); // cached file must remain readable
        execute.invoke(activity,"login",credentials);
        if(!((JSONObject)execute.invoke(activity,"stateGet",new JSONObject())).getBoolean("keep"))throw new AssertionError("reauth discarded local state");
        if(((JSONArray)execute.invoke(activity,"cacheList",new JSONObject())).length()!=cached)throw new AssertionError("reauth discarded book cache");
        long begin=System.nanoTime();execute.invoke(activity,"api",api("reader-sync/v1/books/2/EPUB/progress"));execute.invoke(activity,"openBook",book(2));sequentialMs=(System.nanoTime()-begin)/1000000;
        ExecutorService pool=Executors.newFixedThreadPool(2);begin=System.nanoTime();
        Future<?> position=pool.submit(()->{try{execute.invoke(activity,"api",api("reader-sync/v1/books/3/EPUB/progress"));}catch(Exception e){throw new RuntimeException(e);}});
        Future<?> file=pool.submit(()->{try{execute.invoke(activity,"openBook",book(3));}catch(Exception e){throw new RuntimeException(e);}});
        position.get(5,TimeUnit.SECONDS);file.get(5,TimeUnit.SECONDS);parallelMs=(System.nanoTime()-begin)/1000000;pool.shutdown();
        if(parallelMs>=sequentialMs)throw new AssertionError("file and progress did not overlap: "+sequentialMs+" / "+parallelMs);
    }
    JSONObject api(String path)throws Exception{return new JSONObject().put("path",path);}
    String metadata(){try{return new JSONObject().put("id",1).put("uuid",book(1).getString("uuid")).put("title","네이티브 전환 검증").put("authors",new JSONArray().put("예시 도서")).put("formats",new JSONArray().put("EPUB")).put("fingerprints",new JSONObject().put("EPUB",book(1).getString("fingerprint"))).toString();}catch(Exception error){throw new RuntimeException(error);}}
    JSONObject book(int id)throws Exception{return new JSONObject().put("id",id).put("uuid","fixture-"+id+"-"+runId).put("format","EPUB").put("fingerprint",new String(new char[64]).replace('\0','a'));}
}
