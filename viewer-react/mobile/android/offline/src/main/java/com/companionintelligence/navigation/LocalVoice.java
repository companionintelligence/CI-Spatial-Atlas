package com.companionintelligence.navigation;

import android.content.*;
import android.media.*;
import android.os.*;
import java.io.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

/** Play only the pre-rendered mono 16 kHz voice from the signed app. */
final class LocalVoice {
    private final ExecutorService audio=Executors.newSingleThreadExecutor();
    private final AtomicInteger generation=new AtomicInteger();
    private final AudioAttributes attrs=new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    private final Context context;
    private final AudioManager manager;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final Runnable failure;
    LocalVoice(Context context,Runnable failure) {
        this.context=context;
        this.failure=failure;
        manager=context.getSystemService(AudioManager.class);
    }
    void cancel() { generation.incrementAndGet(); }
    void close() { cancel(); audio.shutdownNow(); }
    void speak(String[] clips,Runnable ended) {
        int token=generation.incrementAndGet();
        audio.execute(()-> {
            if(token!=generation.get()) return;
            AudioManager.OnAudioFocusChangeListener listener=change->{
                if(change<0) generation.compareAndSet(token,token+1);
            };
            AudioFocusRequest focus=null;
            AudioTrack track=null;
            try {
                ByteArrayOutputStream buffer=new ByteArrayOutputStream();
                for (String key:clips) {
                    if(!key.matches("[a-z0-9-]{1,32}")) throw new IOException();
                    if(buffer.size()>0) buffer.write(new byte[2880]);
                    try(InputStream stream=context.getAssets().open("ci-drive/"+key+".pcm")) {
                        byte[] block=new byte[8192];
                        for(int n;(n=stream.read(block))!=-1;) buffer.write(block,0,n);
                    }
                }
                byte[] pcm=buffer.toByteArray();
                int peak=0;
                for(int i=0;i+1<pcm.length;i+=2)
                    peak=Math.max(peak,Math.abs((pcm[i]&255)+(pcm[i+1]<<8)));
                if(peak<100) throw new IOException();
                if(token!=generation.get()) return;
                int granted;
                if(Build.VERSION.SDK_INT>=26) {
                    focus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(attrs).setOnAudioFocusChangeListener(listener,main).build();
                    granted=manager.requestAudioFocus(focus);
                } else {
                    granted=manager.requestAudioFocus(listener,AudioManager.STREAM_MUSIC,AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
                }
                if(granted!=AudioManager.AUDIOFOCUS_REQUEST_GRANTED) throw new IOException();
                track=new AudioTrack.Builder().setAudioAttributes(attrs)
                    .setAudioFormat(new AudioFormat.Builder().setSampleRate(16000)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                    .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(pcm.length).build();
                if(track.write(pcm,0,pcm.length)!=pcm.length) throw new IOException();
                if(token!=generation.get()) return;
                track.play();
                long limit=SystemClock.elapsedRealtime()+2000+pcm.length/32;
                while(track.getPlaybackHeadPosition()<pcm.length/2) {
                    if(token!=generation.get()) return;
                    if(SystemClock.elapsedRealtime()>limit) throw new IOException();
                    Thread.sleep(20);
                }
                DriveService.audit(context,"played clips="+android.text.TextUtils.join(",",clips)+
                    " frames="+track.getPlaybackHeadPosition()+" peak="+peak);
            } catch(InterruptedException e) {
                Thread.currentThread().interrupt();
            } catch(IOException | RuntimeException e) {
                if(token==generation.get()) main.post(failure);
            } finally {
                if(track!=null) track.release();
                if(Build.VERSION.SDK_INT>=26 && focus!=null) manager.abandonAudioFocusRequest(focus);
                else manager.abandonAudioFocus(listener);
                if(ended!=null) main.post(ended);
            }
        });
    }
}
