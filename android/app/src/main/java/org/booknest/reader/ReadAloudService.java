package org.booknest.reader;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.media.*;
import android.media.session.*;
import android.os.*;
import android.speech.tts.*;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

/** Owns the complete local speech queue: playback never depends on WebView timers. */
public final class ReadAloudService extends Service {
    public static final int NOTIFICATION_ID=9201;
    public static final String START="org.booknest.reader.TTS_START",PAUSE="org.booknest.reader.TTS_PAUSE",PLAY="org.booknest.reader.TTS_PLAY",STOP="org.booknest.reader.TTS_STOP",RATE="org.booknest.reader.TTS_RATE";
    private static volatile String snapshot="{}";
    private static volatile String activeQueue="";
    static boolean usesQueue(File file){return file.getAbsolutePath().equals(activeQueue);}
    private final Handler main=new Handler(Looper.getMainLooper());
    private final java.util.concurrent.ExecutorService loader=java.util.concurrent.Executors.newSingleThreadExecutor();
    private final ArrayList<JSONObject> chunks=new ArrayList<>();
    private TextToSpeech speech;
    private MediaSession session;
    private AudioManager audio;
    private AudioFocusRequest focus;
    private PowerManager.WakeLock wake;
    private File queue,marker;
    private JSONObject meta=new JSONObject();
    private int index,offset,baseOffset,serial,sessionGeneration;
    private float rate=1;
    private String state="idle",error="",utterance;
    private String lastPosition="";
    private boolean initialized,ready,resumeOnFocus,hasFocus;
    private long progressAt,lastWrite;
    private final Runnable initTimeout=()->fail("TTS 엔진을 준비하지 못했어요. 음성 설정을 확인해 주세요.");
    private final Runnable pausedTimeout=()->finish("stopped");
    private final AudioManager.OnAudioFocusChangeListener focusChange=change->{
        if(change==AudioManager.AUDIOFOCUS_GAIN){if(resumeOnFocus){resumeOnFocus=false;resume();}}
        else if(change==AudioManager.AUDIOFOCUS_LOSS){pause();abandonFocus();}
        else if(change==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT||change==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK){boolean playing=state.equals("playing");pause();resumeOnFocus=playing;}
    };
    private final BroadcastReceiver unplugged=new BroadcastReceiver(){@Override public void onReceive(Context c,Intent i){pause();}};
    public static JSONObject status(){try{return new JSONObject(snapshot);}catch(Exception ignored){return new JSONObject();}}
    @Override public void onCreate(){
        super.onCreate();audio=(AudioManager)getSystemService(AUDIO_SERVICE);
        focus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(attributes()).setWillPauseWhenDucked(true).setOnAudioFocusChangeListener(focusChange,main).build();
        wake=((PowerManager)getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"BookNest:ReadAloud");wake.setReferenceCounted(false);
        session=new MediaSession(this,"BookNestReadAloud");session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS|MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        session.setCallback(new MediaSession.Callback(){@Override public void onPlay(){resume();}@Override public void onPause(){pause();}@Override public void onStop(){finish("stopped");}});
        session.setActive(true);
        NotificationChannel channel=new NotificationChannel("read-aloud","책 읽어주기",NotificationManager.IMPORTANCE_LOW);channel.setSound(null,null);channel.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
        if(Build.VERSION.SDK_INT>=33)registerReceiver(unplugged,new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),Context.RECEIVER_NOT_EXPORTED);else registerReceiver(unplugged,new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
    }
    private AudioAttributes attributes(){return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();}
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null){stopSelf();return START_NOT_STICKY;}
        String action=intent.getAction();
        if(START.equals(action)){
            final int createdSession=++sessionGeneration;cleanupSpeech();chunks.clear();marker=null;meta=new JSONObject();index=offset=0;progressAt=lastWrite=0;error="";state="preparing";
            try{
                File incoming=new File(intent.getStringExtra("queue"));
                String root=getFilesDir().getCanonicalPath()+File.separator;
                if(!incoming.getCanonicalPath().startsWith(root)||!incoming.getName().matches("tts-[a-f0-9-]+\\.jsonl")||incoming.length()>33554432)throw new IOException("invalid speech queue");
                if(queue!=null&&!queue.equals(incoming))queue.delete();queue=incoming;activeQueue=incoming.getAbsolutePath();
                meta=new JSONObject();foreground();holdWake();publish(false);
                loader.execute(()->{
                    try(BufferedReader in=Files.newBufferedReader(incoming.toPath(),StandardCharsets.UTF_8)){
                        JSONObject header=new JSONObject(in.readLine());ArrayList<JSONObject> prepared=new ArrayList<>();String line;
                        while((line=in.readLine())!=null){if(Thread.currentThread().isInterrupted())return;JSONObject chunk=new JSONObject(line);String text=chunk.getString("text");if(text.trim().isEmpty()||text.length()>2000||prepared.size()>=20000)throw new IOException("invalid speech text");prepared.add(chunk);}
                        if(prepared.isEmpty())throw new IOException("empty speech queue");
                        main.post(()->{if(createdSession!=sessionGeneration)return;meta=header;chunks.addAll(prepared);marker=new File(incoming.getParentFile(),"tts-progress.json");rate=(float)Math.max(.5,Math.min(2,meta.optDouble("rate",1)));publish(false);main.postDelayed(initTimeout,15000);speech=new TextToSpeech(this,result->main.post(()->{if(createdSession==sessionGeneration)initialize(result);}));});
                    }catch(Exception error){main.post(()->{if(createdSession==sessionGeneration)fail("읽을 내용을 준비하지 못했어요. 책을 다시 열어 주세요.");});}
                });
            }catch(Exception exception){fail("읽을 내용을 준비하지 못했어요. 책을 다시 열어 주세요.");}
        }else if(PAUSE.equals(action))pause();
        else if(PLAY.equals(action))resume();
        else if(STOP.equals(action))finish("stopped");
        else if(RATE.equals(action)){rate=Math.max(.5f,Math.min(2,intent.getFloatExtra("rate",1)));if(speech!=null)speech.setSpeechRate(rate);if(state.equals("playing")){pause();resume();}else publish(false);}
        return START_NOT_STICKY;
    }
    private void initialize(int result){
        if(!state.equals("preparing"))return;main.removeCallbacks(initTimeout);
        if(result!=TextToSpeech.SUCCESS){fail("사용 가능한 TTS 엔진이 없어요. 음성 설정에서 엔진을 설치해 주세요.");return;}
        initialized=true;Locale locale=Locale.forLanguageTag(meta.optString("language","ko-KR"));
        try{
            if(speech.setLanguage(locale)<0)throw new IllegalStateException();
            Voice selected=speech.getVoice();if(selected!=null&&(selected.isNetworkConnectionRequired()||!selected.getLocale().getLanguage().equals(locale.getLanguage())))selected=null;
            Set<Voice> voices=speech.getVoices();if(selected==null&&voices!=null)for(Voice voice:voices)if(!voice.isNetworkConnectionRequired()&&voice.getLocale().getLanguage().equals(locale.getLanguage())&&(selected==null||voice.getQuality()>selected.getQuality()))selected=voice;
            if(selected==null)throw new IllegalStateException();
            if(speech.setVoice(selected)!=TextToSpeech.SUCCESS)throw new IllegalStateException();speech.setSpeechRate(rate);speech.setAudioAttributes(attributes());ready=true;
            speech.setOnUtteranceProgressListener(new UtteranceProgressListener(){
                @Override public void onStart(String id){main.post(()->{if(matches(id)){progressAt=System.currentTimeMillis();holdWake();publish(true);}});}
                @Override public void onDone(String id){main.post(()->{if(matches(id)){index++;utterance=null;if(index>=chunks.size()){offset=chunks.get(chunks.size()-1).optString("text").length();progressAt=System.currentTimeMillis();finish("completed");}else{offset=0;speak();}}});}
                @Override public void onError(String id){onError(id,TextToSpeech.ERROR);}
                @Override public void onError(String id,int code){main.post(()->{if(matches(id))fail("음성 재생에 실패했어요. 음성 설정을 확인해 주세요.");});}
                @Override public void onRangeStart(String id,int start,int end,int frame){main.post(()->{if(matches(id)){offset=Math.min(chunks.get(index).optString("text").length(),baseOffset+start);JSONObject position=currentPosition();String key=position==null?"":position.toString();if(!lastPosition.equals(key)){lastPosition=key;progressAt=System.currentTimeMillis();publish(true);}else if(System.currentTimeMillis()-lastWrite>5000)publish(true);}});}
            });resume();
        }catch(Exception exception){fail("이 언어의 오프라인 음성이 없어요. 음성 설정에서 음성 데이터를 설치해 주세요.");}
    }
    private boolean matches(String id){return state.equals("playing")&&id!=null&&id.equals(utterance);}
    private void resume(){
        if(!ready||index>=chunks.size()||state.equals("playing"))return;main.removeCallbacks(pausedTimeout);resumeOnFocus=false;
        if(!hasFocus){hasFocus=audio.requestAudioFocus(focus)==AudioManager.AUDIOFOCUS_REQUEST_GRANTED;if(!hasFocus){state="paused";publish(false);return;}}
        foreground();state="playing";holdWake();speak();
    }
    private void speak(){
        if(!ready||!state.equals("playing"))return;
        String text=chunks.get(index).optString("text");if(offset>=text.length())offset=0;baseOffset=offset;
        utterance=(++serial)+":"+index;holdWake();
        if(speech.speak(text.substring(offset),TextToSpeech.QUEUE_FLUSH,new Bundle(),utterance)!=TextToSpeech.SUCCESS)fail("음성을 재생하지 못했어요.");else publish(false);
    }
    private void pause(){
        resumeOnFocus=false;if(!state.equals("playing"))return;
        state="paused";utterance=null;if(speech!=null)speech.stop();releaseWake();publish(true);main.postDelayed(pausedTimeout,300000);
    }
    private void finish(String finalState){
        state=finalState;utterance=null;resumeOnFocus=false;main.removeCallbacks(initTimeout);main.removeCallbacks(pausedTimeout);
        if(speech!=null)speech.stop();releaseWake();abandonFocus();publish(true);stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
    }
    private void fail(String text){error=text;finish("error");}
    @SuppressWarnings("WakelockTimeout") private void holdWake(){if(wake!=null)wake.acquire(600000);}
    private void releaseWake(){if(wake!=null&&wake.isHeld())wake.release();}
    private void abandonFocus(){if(hasFocus){audio.abandonAudioFocusRequest(focus);hasFocus=false;}}
    private JSONObject currentPosition(){
        if(chunks.isEmpty())return null;JSONObject chunk=chunks.get(Math.min(index,chunks.size()-1)),position=chunk.optJSONObject("position");JSONArray marks=chunk.optJSONArray("marks");
        if(marks!=null)for(int i=0;i<marks.length();i++){JSONObject mark=marks.optJSONObject(i);if(mark!=null&&mark.optInt("offset")<=offset)position=mark.optJSONObject("position");}
        return position;
    }
    private void publish(boolean write){
        try{
            JSONObject value=new JSONObject().put("status",state).put("error",error).put("account",meta.optString("account")).put("bookKey",meta.optString("bookKey")).put("fingerprint",meta.optString("fingerprint")).put("title",meta.optString("title")).put("index",index).put("total",chunks.size()).put("offset",offset).put("rate",rate).put("progressAt",progressAt).put("wakeHeld",wake!=null&&wake.isHeld());
            if(!chunks.isEmpty())value.put("position",currentPosition());
            snapshot=value.toString();
            if(write&&marker!=null){File temp=new File(marker.getPath()+".tmp");Files.write(temp.toPath(),snapshot.getBytes(StandardCharsets.UTF_8));Files.move(temp.toPath(),marker.toPath(),StandardCopyOption.REPLACE_EXISTING);lastWrite=System.currentTimeMillis();}
            int playback=state.equals("playing")?PlaybackState.STATE_PLAYING:state.equals("paused")?PlaybackState.STATE_PAUSED:PlaybackState.STATE_STOPPED;
            session.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE,meta.optString("title","책 읽어주기")).build());
            session.setPlaybackState(new PlaybackState.Builder().setActions(PlaybackState.ACTION_PLAY|PlaybackState.ACTION_PAUSE|PlaybackState.ACTION_PLAY_PAUSE|PlaybackState.ACTION_STOP).setState(playback,0,rate).build());
            if(state.equals("playing")||state.equals("paused")||state.equals("preparing"))getSystemService(NotificationManager.class).notify(NOTIFICATION_ID,notification());
        }catch(Exception ignored){}
    }
    private PendingIntent action(String name,int code){return PendingIntent.getService(this,code,new Intent(this,ReadAloudService.class).setAction(name),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);}
    private Notification notification(){
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP),PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        boolean playing=state.equals("playing");
        JSONObject position=currentPosition();
        String location=position==null?"":position.has("page")?position.optInt("page")+"페이지":Math.round(position.optDouble("percentage",0)*100)+"%";
        return new Notification.Builder(this,"read-aloud").setSmallIcon(org.booknest.reader.R.drawable.ic_book).setContentTitle(meta.optString("title","책 읽어주기")).setContentText(state.equals("preparing")?"음성 준비 중":(playing?"읽는 중":"일시정지")+(location.isEmpty()?"":" · "+location)).setContentIntent(open).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PRIVATE).setOngoing(playing).setCategory(Notification.CATEGORY_TRANSPORT)
            .addAction(new Notification.Action.Builder(playing?android.R.drawable.ic_media_pause:android.R.drawable.ic_media_play,playing?"일시정지":"계속 읽기",action(playing?PAUSE:PLAY,1)).build())
            .addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel,"정지",action(STOP,2)).build())
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1)).build();
    }
    private void foreground(){if(Build.VERSION.SDK_INT>=29)startForeground(NOTIFICATION_ID,notification(),ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);else startForeground(NOTIFICATION_ID,notification());}
    private void cleanupSpeech(){main.removeCallbacks(initTimeout);main.removeCallbacks(pausedTimeout);ready=initialized=false;utterance=null;if(speech!=null){speech.stop();speech.shutdown();speech=null;}releaseWake();abandonFocus();}
    @Override public void onDestroy(){sessionGeneration++;loader.shutdownNow();releaseWake();if(state.equals("playing")||state.equals("paused")||state.equals("preparing")){state="stopped";publish(true);}cleanupSpeech();try{unregisterReceiver(unplugged);}catch(Exception ignored){}if(session!=null)session.release();chunks.clear();if(queue!=null){queue.delete();if(usesQueue(queue))activeQueue="";}super.onDestroy();}
    @Override public IBinder onBind(Intent intent){return null;}
}
