package org.booknest.reader;

import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;

/** Batches text into an app-private queue rather than an oversized service Intent. */
public final class SpeechQueueStore {
    private final File directory;
    private File stage;
    private String token;
    private int count;
    private long bytes;
    public SpeechQueueStore(File directory){this.directory=directory;}
    public String begin(JSONObject metadata,String account)throws Exception{
        abort();if(!directory.exists()&&!directory.mkdirs())throw new IOException("저장 공간을 확인해 주세요.");
        File[] orphaned=directory.listFiles((dir,name)->name.matches("tts-[a-f0-9-]+\\.jsonl"));if(orphaned!=null)for(File file:orphaned)if(!ReadAloudService.usesQueue(file))file.delete();
        String key=metadata.optString("bookKey"),fingerprint=metadata.optString("fingerprint");
        if(key.isEmpty()||key.length()>300||!fingerprint.matches("[a-f0-9]{64}"))throw new IOException("책 정보를 확인해 주세요.");
        String language=metadata.optString("language","ko-KR");if(!language.equals("ko-KR")&&!language.equals("en-US"))language="ko-KR";
        JSONObject header=new JSONObject().put("account",account).put("bookKey",key).put("fingerprint",fingerprint).put("title",metadata.optString("title","책 읽어주기")).put("language",language).put("rate",Math.max(.5,Math.min(2,metadata.optDouble("rate",1))));
        if(header.getString("title").length()>500)throw new IOException("책 제목이 너무 깁니다.");
        token=UUID.randomUUID().toString();stage=new File(directory,"tts-"+token+".jsonl");count=0;bytes=0;
        Files.write(stage.toPath(),(header+"\n").getBytes(StandardCharsets.UTF_8));return token;
    }
    private void check(String supplied)throws IOException{if(stage==null||!token.equals(supplied))throw new IOException("읽어주기 준비가 만료됐어요. 다시 눌러주세요.");}
    public int append(String supplied,JSONArray segments)throws Exception{
        check(supplied);if(segments.length()>128)throw new IOException("음성 준비 묶음이 너무 큽니다.");
        try(OutputStream out=new FileOutputStream(stage,true)){
            for(int i=0;i<segments.length();i++){
                JSONObject item=segments.getJSONObject(i);String text=item.getString("text");JSONObject position=item.getJSONObject("position");
                if(text.trim().isEmpty()||text.length()>2000||++count>20000)throw new IOException("읽을 내용이 너무 큽니다.");
                if(position.has("cfi")){if(position.getString("cfi").length()>2000||!position.getString("cfi").startsWith("epubcfi("))throw new IOException("EPUB 읽기 위치가 잘못됐어요.");}
                else if(position.optInt("page")<1)throw new IOException("PDF 읽기 위치가 잘못됐어요.");
                JSONArray marks=item.optJSONArray("marks");if(marks!=null&&marks.length()>40)throw new IOException("읽기 위치 데이터가 너무 큽니다.");
                if(marks!=null)for(int j=0;j<marks.length();j++){JSONObject mark=marks.getJSONObject(j);if(mark.optInt("offset",-1)<0||mark.getInt("offset")>=text.length()||mark.optJSONObject("position")==null)throw new IOException("읽기 위치를 확인해 주세요.");}
                byte[] encoded=(new JSONObject().put("text",text).put("position",position).put("marks",marks)+"\n").getBytes(StandardCharsets.UTF_8);bytes+=encoded.length;
                if(bytes>33554432)throw new IOException("읽을 내용이 너무 큽니다. 책의 뒤쪽 위치부터 다시 시작해 주세요.");out.write(encoded);
            }
        }return count;
    }
    public File commit(String supplied)throws Exception{check(supplied);if(count==0)throw new IOException("추출할 수 있는 본문이 없어요. 스캔 PDF는 지원하지 않습니다.");File result=stage;stage=null;token=null;return result;}
    public void abort(){if(stage!=null)stage.delete();stage=null;token=null;}
    public static JSONObject progress(File directory,String account){
        try{JSONObject current=ReadAloudService.status();if(account.equals(current.optString("account")))return current;
            File file=new File(directory,"tts-progress.json");if(file.isFile()){JSONObject value=new JSONObject(new String(Files.readAllBytes(file.toPath()),StandardCharsets.UTF_8));if(account.equals(value.optString("account")))return value.put("status","stopped").put("wakeHeld",false);}
        }catch(Exception ignored){}return new JSONObject();
    }
}
