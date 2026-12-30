package org.booknest.reader;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/** Independent of NAS credentials, with a fixed repository and installed-signature verification. */
public final class AppUpdates {
    private static final String RELEASES="https://github.com/tmgzzz00/BookNest/releases/";
    private static final String FEED=RELEASES+"latest/download/update.json";
    private static final long MAX_APK=64L*1024*1024;
    private final Activity activity;
    private JSONObject candidate;
    private String readyHash="";
    public AppUpdates(Activity activity){this.activity=activity;}
    static File apkFile(android.content.Context context){return new File(context.getFilesDir(),"updates/update.apk");}

    private static boolean permitted(URL url,boolean redirected){
        if(!"https".equals(url.getProtocol())||url.getUserInfo()!=null||(url.getPort()!=-1&&url.getPort()!=443))return false;
        if("github.com".equals(url.getHost()))return url.getPath().startsWith("/tmgzzz00/BookNest/releases/");
        return redirected&&"release-assets.githubusercontent.com".equals(url.getHost());
    }
    private HttpURLConnection open(String address)throws Exception{
        URL url=new URL(address);
        for(int count=0;count<6;count++){
            if(!permitted(url,count>0))throw new IOException("업데이트 다운로드 주소를 확인하지 못했어요.");
            HttpURLConnection c=(HttpURLConnection)url.openConnection();
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(15000);c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent","BookNest/"+BuildConfig.VERSION_NAME);
            c.setRequestProperty("Accept","application/octet-stream");
            int status=c.getResponseCode();
            if(status==301||status==302||status==303||status==307||status==308){String next=c.getHeaderField("Location");c.disconnect();if(next==null)throw new IOException("다운로드 경로가 없어요.");url=new URL(url,next);continue;}
            if(status!=200){c.disconnect();if(status==404)throw new FileNotFoundException();throw new IOException("GitHub 업데이트 요청 실패 (HTTP "+status+")");}
            return c;
        }
        throw new IOException("업데이트 다운로드 경로가 너무 많이 변경됐어요.");
    }
    public JSONObject check()throws Exception{
        candidate=null;JSONObject answer=new JSONObject().put("currentVersion",BuildConfig.VERSION_NAME).put("available",false);
        if(!"org.booknest.reader.community".equals(activity.getPackageName()))return answer.put("unsupported",true);
        HttpURLConnection c;
        try{c=open(FEED);}catch(FileNotFoundException empty){return answer.put("unpublished",true);}
        JSONObject feed;
        try(InputStream in=c.getInputStream();ByteArrayOutputStream data=new ByteArrayOutputStream()){
            byte[] block=new byte[8192];int n;while((n=in.read(block))!=-1){if(data.size()+n>128*1024)throw new IOException("업데이트 정보가 너무 큽니다.");data.write(block,0,n);}
            feed=new JSONObject(new String(data.toByteArray(),StandardCharsets.UTF_8));
        }finally{c.disconnect();}
        if(feed.optInt("schema")!=1)throw new IOException("지원하지 않는 업데이트 정보입니다.");
        JSONObject item=feed.getJSONObject("packages").getJSONObject(activity.getPackageName());
        long code=item.getLong("versionCode");String version=item.getString("version");
        if(!version.matches("[0-9]+\\.[0-9]+\\.[0-9]+(?:-public)?"))throw new IOException("업데이트 버전이 올바르지 않아요.");
        if(code<=BuildConfig.VERSION_CODE)return answer;
        String url=item.getString("url"),hash=item.getString("sha256");long size=item.getLong("size");
        URL parsed=new URL(url);
        if(!permitted(parsed,false)||!parsed.getPath().startsWith("/tmgzzz00/BookNest/releases/download/")||!parsed.getPath().endsWith(".apk")||!hash.matches("[a-f0-9]{64}")||size<=0||size>MAX_APK)throw new IOException("업데이트 파일 정보를 확인하지 못했어요.");
        candidate=new JSONObject(item.toString());
        return answer.put("available",true).put("version",version).put("size",size).put("notes",feed.optString("notes","")).put("versionCode",code);
    }
    private static String digest(File file)throws Exception{
        MessageDigest md=MessageDigest.getInstance("SHA-256");try(InputStream in=new FileInputStream(file)){byte[] bytes=new byte[32768];int n;while((n=in.read(bytes))!=-1)md.update(bytes,0,n);}
        StringBuilder hex=new StringBuilder();for(byte b:md.digest())hex.append(String.format(java.util.Locale.ROOT,"%02x",b&255));return hex.toString();
    }
    private static Set<String> signatures(PackageInfo info){
        Signature[] values=Build.VERSION.SDK_INT>=28&&info.signingInfo!=null?info.signingInfo.getApkContentsSigners():info.signatures;
        Set<String> result=new HashSet<>();if(values!=null)for(Signature value:values)result.add(value.toCharsString());return result;
    }
    private void validateApk(File file,JSONObject item)throws Exception{
        if(file.length()!=item.getLong("size")||!digest(file).equals(item.getString("sha256")))throw new IOException("업데이트 파일 검증에 실패했어요. 다시 다운로드해 주세요.");
        PackageManager pm=activity.getPackageManager();int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo apk=pm.getPackageArchiveInfo(file.getAbsolutePath(),flags),installed=pm.getPackageInfo(activity.getPackageName(),flags);
        if(apk==null||!activity.getPackageName().equals(apk.packageName)||apk.versionCode!=item.getLong("versionCode")||!item.getString("version").equals(apk.versionName)||signatures(apk).isEmpty()||!signatures(apk).equals(signatures(installed)))throw new IOException("현재 앱과 패키지 또는 서명이 다른 업데이트입니다.");
    }
    public JSONObject download()throws Exception{
        if(candidate==null)throw new IOException("먼저 새 버전을 확인해 주세요.");
        JSONObject item=new JSONObject(candidate.toString());File file=apkFile(activity);readyHash="";
        if(file.isFile()){try{validateApk(file,item);readyHash=item.getString("sha256");return new JSONObject().put("ready",true);}catch(Exception ignored){file.delete();}}
        File dir=file.getParentFile();if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("업데이트 저장 공간을 준비하지 못했어요.");
        File temp=new File(dir,"download.part");HttpURLConnection c=open(item.getString("url"));
        try(InputStream in=c.getInputStream();FileOutputStream out=new FileOutputStream(temp)){
            long count=0;byte[] bytes=new byte[32768];int n;
            while((n=in.read(bytes))!=-1){count+=n;if(count>item.getLong("size")||count>MAX_APK)throw new IOException("업데이트 파일 크기가 올바르지 않아요.");out.write(bytes,0,n);}
            out.getFD().sync();
        }catch(Exception e){temp.delete();throw e;}finally{c.disconnect();}
        try{validateApk(temp,item);Files.move(temp.toPath(),file.toPath(),StandardCopyOption.REPLACE_EXISTING);readyHash=item.getString("sha256");}
        catch(Exception e){temp.delete();throw e;}
        return new JSONObject().put("ready",true);
    }
    public JSONObject install()throws Exception{
        if(candidate==null||readyHash.isEmpty()||!readyHash.equals(candidate.optString("sha256")))throw new IOException("업데이트를 먼저 다운로드해 주세요.");
        validateApk(apkFile(activity),candidate);
        CompletableFuture<JSONObject> answer=new CompletableFuture<>();
        activity.runOnUiThread(()->{try{
            if(activity.isFinishing()||activity.isDestroyed())throw new IOException("앱을 다시 열어 업데이트해 주세요.");
            if(!activity.getPackageManager().canRequestPackageInstalls()){
                activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName())));
                answer.complete(new JSONObject().put("permissionRequired",true));return;
            }
            Uri uri=Uri.parse("content://"+activity.getPackageName()+".updates/update.apk");
            Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.setClipData(android.content.ClipData.newRawUri("BookNest update",uri));activity.startActivity(intent);
            answer.complete(new JSONObject().put("installerOpened",true));
        }catch(Exception e){answer.completeExceptionally(e);}});
        return answer.get(5,TimeUnit.SECONDS);
    }
}
