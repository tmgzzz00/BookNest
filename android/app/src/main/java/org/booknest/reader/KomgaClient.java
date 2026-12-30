package org.booknest.reader;

import android.content.Context;
import android.util.Base64;
import android.webkit.WebResourceResponse;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;

/** Komga-only session, gate, cache and state. Never shares Calibre credentials. */
final class KomgaClient {
    private final Context context;
    private final SecureVault vault,credentials;
    private final RequestGate gate;
    private final NetworkTransport transport;
    private volatile JSONObject session=new JSONObject();
    KomgaClient(Context context){
        this.context=context;vault=new SecureVault(context,"komga-session");credentials=new SecureVault(context,"komga-credentials");
        gate=new RequestGate(context.getSharedPreferences("komga-network",0).getInt("paused",0));
        transport=new NetworkTransport(gate);
        try{session=new JSONObject(vault.get());}catch(Exception e){vault.clear();}
    }
    static String server(String value)throws Exception{
        URI u=new URI(value.trim());
        if(!"https".equalsIgnoreCase(u.getScheme())||u.getHost()==null||u.getUserInfo()!=null||u.getRawQuery()!=null||u.getRawFragment()!=null)
            throw new IOException("HTTPS 서버 주소를 입력해 주세요.");
        String result=u.normalize().toString().replaceAll("/+$","")+"/";
        return result;
    }
    private static String hash(String value)throws Exception{
        byte[] bytes=MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));StringBuilder s=new StringBuilder();
        for(byte b:bytes)s.append(String.format(Locale.ROOT,"%02x",b));return s.toString();
    }
    private void pause(int status){if(gate.observe(status))context.getSharedPreferences("komga-network",0).edit().putInt("paused",status).apply();}
    private void resume(){gate.resumeManually();context.getSharedPreferences("komga-network",0).edit().remove("paused").apply();}
    private IOException failure(int code){return new IOException(code==401?"[KOMGA_AUTH_401] Komga 로그인이 만료됐어요. 다시 로그인해 주세요.":"[KOMGA_AUTH_403] Komga 접근이 거부되어 자동 요청을 멈췄어요. 차단과 계정 권한을 확인해 주세요.");}
    private JSONObject snapshot()throws Exception{JSONObject s=session;if(s.optString("account").isEmpty())throw new IOException("Komga에 먼저 로그인해 주세요.");return s;}
    JSONObject restore()throws Exception{
        JSONObject s=session;return new JSONObject().put("server",s.optString("server",BuildConfig.DEFAULT_KOMGA_SERVER))
            .put("account",s.optString("account")).put("user",s.optJSONObject("user")).put("paused",gate.status());
    }
    private JSONObject rememberedLogin()throws Exception{
        JSONObject saved=new JSONObject(credentials.get()),active=session;
        if(!active.optString("account").isEmpty()&&(!active.optString("account").equals(saved.optString("account"))||!active.optString("server").equals(saved.optString("server"))))return new JSONObject();
        return saved;
    }
    Object execute(String op,JSONObject args)throws Exception{
        if(args.has("_account")&&!args.optString("_account").equals(snapshot().getString("account")))throw new IOException("Komga 계정이 변경됐어요. 다시 열어 주세요.");
        switch(op){
            case "komgaRestore":return restore();
            case "komgaLogin":return login(args);
            case "komgaRememberedLogin":return rememberedLogin();
            case "komgaForgetPassword":credentials.clear();return true;
            case "komgaResume":resume();return true;
            case "komgaLogout":session=new JSONObject();vault.clear();credentials.clear();resume();return true;
            case "komgaStateGet":{
                File f=new File(stateDir(snapshot()),"state.json");return f.isFile()?new JSONObject(new String(Files.readAllBytes(f.toPath()),StandardCharsets.UTF_8)):new JSONObject();
            }
            case "komgaStateSet":{
                File f=new File(stateDir(snapshot()),"state.json"),tmp=new File(f.getPath()+".tmp");
                try(FileOutputStream out=new FileOutputStream(tmp)){out.write(args.toString().getBytes(StandardCharsets.UTF_8));out.getFD().sync();}
                Files.move(tmp.toPath(),f.toPath(),StandardCopyOption.REPLACE_EXISTING);return true;
            }
            case "komgaApi":{
                String path=args.getString("path"),method=args.optString("method","GET");
                if(!allowed(path,method))throw new IOException("허용되지 않은 Komga 요청입니다.");
                JSONObject body=args.optJSONObject("body");
                if(method.equals("POST")&&(body==null||body.toString().length()>512*1024))throw new IOException("올바르지 않은 검색 요청입니다.");
                if(method.equals("PATCH")&&(body==null||body.optInt("page",0)<1||body.optInt("page")>100000||!(body.opt("completed") instanceof Boolean)))
                    throw new IOException("올바르지 않은 읽기 위치입니다.");
                return request(snapshot(),path,method,body);
            }
            default:throw new IOException("알 수 없는 Komga 작업입니다.");
        }
    }
    static boolean allowed(String path,String method){
        if(path.contains("..")||path.contains("%")&&path.matches("(?i).*%(2f|5c|2e).*"))return false;
        if(method.equals("POST"))return path.matches("api/v1/books/list(?:\\?[^#\\r\\n]*)?");
        if(method.equals("PATCH"))return path.matches("api/v1/books/[A-Za-z0-9_-]+/read-progress");
        return method.equals("GET")&&path.matches("api/(?:v2/users/me|v1/(?:libraries|collections|series(?:/[A-Za-z0-9_-]+(?:/books)?)?|books(?:/[A-Za-z0-9_-]+(?:/pages)?)?))(?:\\?[^#\\r\\n]*)?");
    }
    private JSONObject login(JSONObject args)throws Exception{
        String base=server(args.getString("server")),username=args.getString("username").trim(),password=args.getString("password");
        if(username.isEmpty()||username.contains(":"))throw new IOException("Komga 이메일 또는 아이디를 확인해 주세요.");
        // One explicit authentication attempt. No retries with the password.
        resume();HttpURLConnection c=(HttpURLConnection)new URI(base).resolve("api/v2/users/me").toURL().openConnection();
        try{
            configure(c,"GET");c.setRequestProperty("Authorization","Basic "+Base64.encodeToString((username+":"+password).getBytes(StandardCharsets.UTF_8),Base64.NO_WRAP));
            c.setRequestProperty("X-Auth-Token","");int code=c.getResponseCode();pause(code);
            if(code==401||code==403)throw failure(code);
            if(code!=200)throw new IOException("Komga 연결 실패 (HTTP "+code+")");
            JSONObject user=new JSONObject(new String(read(c.getInputStream(),1024*1024),StandardCharsets.UTF_8));
            String token=c.getHeaderField("X-Auth-Token"),cookie="";
            for(Map.Entry<String,List<String>> header:c.getHeaderFields().entrySet())if("Set-Cookie".equalsIgnoreCase(header.getKey()))
                for(String value:header.getValue())for(HttpCookie hc:HttpCookie.parse(value))if(hc.getName().equalsIgnoreCase("KOMGA-SESSION"))cookie=hc.getName()+"="+hc.getValue();
            if((token==null||token.isEmpty())&&cookie.isEmpty())throw new IOException("Komga 세션을 받지 못했어요. 프록시의 X-Auth-Token/Set-Cookie 전달 설정을 확인해 주세요.");
            if(user.optString("id").isEmpty())throw new IOException("Komga 사용자 정보를 확인하지 못했어요.");
            JSONObject next=new JSONObject().put("server",base).put("account",hash(base+":"+user.getString("id")))
                .put("user",new JSONObject().put("id",user.getString("id")).put("email",user.optString("email",username)))
                .put("token",token==null?"":token).put("cookie",cookie);
            vault.put(next.toString());session=next;
            if(args.optBoolean("rememberPassword"))credentials.put(new JSONObject().put("server",base).put("username",username).put("password",password).put("account",next.getString("account")).toString());
            else credentials.clear();
            return restore();
        }finally{c.disconnect();}
    }
    private static void configure(HttpURLConnection c,String method)throws Exception{
        c.setRequestMethod(method);c.setInstanceFollowRedirects(false);c.setConnectTimeout(15000);c.setReadTimeout(30000);
        c.setRequestProperty("Accept","application/json");c.setRequestProperty("User-Agent","BookNest/"+BuildConfig.VERSION_NAME+" Android");c.setUseCaches(false);
    }
    private HttpURLConnection connection(JSONObject s,String path,String method)throws Exception{
        if(s!=session)throw new IOException("Komga 계정이 변경됐어요. 다시 열어 주세요.");
        HttpURLConnection c=(HttpURLConnection)new URI(s.getString("server")).resolve(path).toURL().openConnection();configure(c,method);
        if(!s.optString("token").isEmpty())c.setRequestProperty("X-Auth-Token",s.getString("token"));
        else c.setRequestProperty("Cookie",s.getString("cookie"));return c;
    }
    private JSONObject request(JSONObject s,String path,String method,JSONObject body)throws Exception{
        try(NetworkTransport.Permit permit=transport.enter(false)){
            HttpURLConnection c=connection(s,path,method);
            try{
                if(body!=null){c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json");try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}}
                int code=c.getResponseCode();pause(code);if(code==401||code==403)throw failure(code);
                InputStream input=code>=400?c.getErrorStream():c.getInputStream();String text=input==null?"":new String(read(input,8*1024*1024),StandardCharsets.UTF_8);
                Object result=text.isEmpty()?new JSONObject():new JSONTokener(text).nextValue();
                if(!(result instanceof JSONObject)&&!(result instanceof JSONArray))throw new IOException("Komga API 응답을 확인해 주세요. 프록시 로그인 페이지일 수 있어요.");
                return new JSONObject().put("status",code).put("body",result);
            }finally{c.disconnect();}
        }catch(NetworkTransport.Paused e){throw failure(e.status);}
    }
    WebResourceResponse image(String path){
        try{
            JSONObject s=snapshot();String[] bits=path.split("/",3);
            if(bits.length!=3||!bits[0].equals(s.getString("account")))return blocked();
            String resource=bits[1]+"/"+bits[2];
            if(!resource.matches("(?:series|books)/[A-Za-z0-9_-]+/thumbnail/[a-f0-9]{1,64}")&&!resource.matches("books/[A-Za-z0-9_-]+/pages/[1-9][0-9]{0,5}/[a-f0-9]{1,64}"))return blocked();
            File dir=new File(context.getCacheDir(),"komga/"+s.getString("account"));if(!dir.exists())dir.mkdirs();
            File file=new File(dir,hash(resource));
            if(!file.isFile())try(NetworkTransport.Permit permit=transport.enter(resource.contains("/thumbnail/"))){
                if(!file.isFile()){
                    String api="api/v1/"+resource.substring(0,resource.lastIndexOf('/'))+(resource.contains("/pages/")?"?convert=jpeg":"");
                    HttpURLConnection c=connection(s,api,"GET");c.setRequestProperty("Accept","image/jpeg,image/png,image/webp");
                    try{
                        int code=c.getResponseCode();pause(code);if(code!=200)return blocked();
                        String type=c.getContentType();if(type==null||!type.startsWith("image/"))return blocked();
                        byte[] bytes=read(c.getInputStream(),32*1024*1024);File tmp=File.createTempFile("page-",".tmp",dir);
                        try{Files.write(tmp.toPath(),bytes);Files.move(tmp.toPath(),file.toPath(),StandardCopyOption.REPLACE_EXISTING);}finally{Files.deleteIfExists(tmp.toPath());}
                        File[] files=dir.listFiles(f->f.isFile()&&!f.getName().endsWith(".tmp"));long total=0;if(files!=null){for(File f:files)total+=f.length();Arrays.sort(files,Comparator.comparingLong(File::lastModified));for(File f:files)if(total>128L*1024*1024&&!f.equals(file)){long size=f.length();if(f.delete())total-=size;}}
                    }finally{c.disconnect();}
                }
            }
            if(s!=session)return blocked();file.setLastModified(System.currentTimeMillis());
            String type;try(InputStream in=new FileInputStream(file)){type=URLConnection.guessContentTypeFromStream(new BufferedInputStream(in));}
            return new WebResourceResponse(type==null?"image/jpeg":type,null,new FileInputStream(file));
        }catch(Exception e){return blocked();}
    }
    private File stateDir(JSONObject s)throws Exception{
        File dir=new File(context.getFilesDir(),"komga/"+s.getString("account"));if(!dir.exists()&&!dir.mkdirs())throw new IOException("저장 공간을 확인해 주세요.");return dir;
    }
    private static byte[] read(InputStream input,int max)throws Exception{
        try(InputStream in=input;ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] buffer=new byte[16384];int n;while((n=in.read(buffer))!=-1){if(out.size()+n>max)throw new IOException("Komga 응답이 너무 큽니다.");out.write(buffer,0,n);}return out.toByteArray();}
    }
    private static WebResourceResponse blocked(){return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
}
