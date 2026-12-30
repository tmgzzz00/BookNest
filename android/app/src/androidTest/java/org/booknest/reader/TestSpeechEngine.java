package org.booknest.reader;
import android.media.AudioFormat;
import android.speech.tts.*;
import java.util.*;

/** Test APK only: bounded PCM audio tests Android playback; it is not a spoken Korean voice. */
public final class TestSpeechEngine extends TextToSpeechService {
    private volatile boolean stopped;
    @Override protected String[] onGetLanguage(){return new String[]{"kor","KOR",""};}
    @Override protected int onIsLanguageAvailable(String language,String country,String variant){return language.equals("ko")||language.equals("kor")||language.equals("en")||language.equals("eng")?TextToSpeech.LANG_COUNTRY_AVAILABLE:TextToSpeech.LANG_NOT_SUPPORTED;}
    @Override protected int onLoadLanguage(String language,String country,String variant){return onIsLanguageAvailable(language,country,variant);}
    @Override public List<Voice> onGetVoices(){boolean missing=android.provider.Settings.Global.getInt(getContentResolver(),"booknest_test_missing_voice",0)==1;return Arrays.asList(new Voice("ko-test",Locale.KOREA,Voice.QUALITY_NORMAL,Voice.LATENCY_NORMAL,missing,Collections.emptySet()),new Voice("en-test",Locale.US,Voice.QUALITY_NORMAL,Voice.LATENCY_NORMAL,missing,Collections.emptySet()));}
    @Override public String onGetDefaultVoiceNameFor(String language,String country,String variant){return language.equals("en")||language.equals("eng")?"en-test":"ko-test";}
    @Override public int onIsValidVoiceName(String voice){return voice.equals("ko-test")||voice.equals("en-test")?TextToSpeech.SUCCESS:TextToSpeech.ERROR;}
    @Override public int onLoadVoice(String voice){return onIsValidVoiceName(voice);}
    @Override protected void onStop(){stopped=true;}
    @Override protected void onSynthesizeText(SynthesisRequest request,SynthesisCallback callback){
        stopped=false;callback.start(16000,AudioFormat.ENCODING_PCM_16BIT,1);
        String text=request.getCharSequenceText().toString();callback.rangeStart(0,0,Math.max(1,text.length()/2));callback.rangeStart(16000,text.length()/2,text.length());
        int total=16000*3,frame=0;byte[] buffer=new byte[Math.min(2048,callback.getMaxBufferSize())];
        while(frame<total&&!stopped){int frames=Math.min(buffer.length/2,total-frame);for(int i=0;i<frames;i++){short value=(short)(Math.sin((frame+i)*2*Math.PI*220/16000)*300);buffer[i*2]=(byte)value;buffer[i*2+1]=(byte)(value>>8);}if(callback.audioAvailable(buffer,0,frames*2)!=TextToSpeech.SUCCESS)return;frame+=frames;}
        if(!stopped)callback.done();
    }
}
