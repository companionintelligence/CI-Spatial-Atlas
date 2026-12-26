package com.companionintelligence.navigation;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.location.*;
import android.os.*;
import android.util.Log;
import java.util.Arrays;
import static com.companionintelligence.navigation.RoadMap.*;

/** A user-initiated, in-memory trip. The Activity can disappear at any time. */
public final class DriveService extends Service implements LocationListener {
    private static final String CHANNEL="ci-driving";
    private static final int ID=4102;
    static final String START="drive", STOP="stop", MUTE="mute", REPEAT="repeat";
    static final class Trip {
        final RoadMap map;
        final Route preview;
        final Point destination;
        final String region;
        Guidance.Cue cue;
        boolean muted, voiceError;
        Trip(RoadMap map,Route preview,Point destination,String region) {
            this.map=map; this.preview=preview; this.destination=destination; this.region=region;
        }
    }
    // Main thread only. Never persist the origin, destination, route or GPS history.
    static Trip active;
    static String result="";
    private Trip trip;
    private final Handler main=new Handler(Looper.getMainLooper());
    private HandlerThread thread;
    private Handler worker;
    private Guidance guide;
    private LocalVoice voice;
    private LocationManager gps;
    private PowerManager.WakeLock wake;
    private boolean ending;
    private volatile boolean stopped;
    private String notice="";
    private final Runnable stale=()->{
        if(!ending && !stopped) worker.post(()->publish(guide.missing()));
    };
    private final Runnable checkAccess=new Runnable() {
        public void run() {
            if(stopped || ending) return;
            if(!permitted(DriveService.this)) { finishTrip("Navigation permission removed"); return; }
            main.postDelayed(this,5000);
        }
    };
    static boolean permitted(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED
            && c.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }
    static void begin(Activity a,Trip requested) {
        if(active!=null || !permitted(a)) return;
        active=requested;
        result="";
        Intent i=new Intent(a,DriveService.class).setAction(START);
        try {
            if(Build.VERSION.SDK_INT>=26) a.startForegroundService(i);
            else a.startService(i);
        } catch(RuntimeException unavailable) {
            active=null; result="Could not start. Reopen navigation and check permissions.";
        }
    }
    // Diagnostics require explicit device log-tag opt-in. No coordinates, addresses, place names or device IDs.
    static void audit(Context c,String event) {
        if(!Log.isLoggable("CIDrive",Log.DEBUG)) return;
        Log.i("CIDrive",event+" locked="+c.getSystemService(KeyguardManager.class).isKeyguardLocked()
            +" screen="+c.getSystemService(PowerManager.class).isInteractive());
    }
    public IBinder onBind(Intent i) { return null; }
    public int onStartCommand(Intent intent,int flags,int id) {
        String action=intent==null?null:intent.getAction();
        if(START.equals(action) && active!=null && trip==null && !stopped) {
            trip=active;
            try { beginTracking(); }
            catch(RuntimeException e) { finishTrip("GPS unavailable. Check location and notifications."); }
        } else if(trip==null || STOP.equals(action)) {
            finishTrip("Driving stopped");
        } else if(!ending && !stopped) {
            if(MUTE.equals(action)) {
                trip.muted=!trip.muted;
                if(trip.muted) voice.cancel();
                else repeat();
                updateNotification();
                audit(this,trip.muted?"muted":"unmuted");
            } else if(REPEAT.equals(action)) repeat();
        }
        return START_NOT_STICKY;
    }
    private void beginTracking() {
        if(!permitted(this)) { finishTrip("Enable precise GPS and notifications first"); return; }
        NotificationManager nm=getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Driving guidance",NotificationManager.IMPORTANCE_LOW));
            if(nm.getNotificationChannel(CHANNEL).getImportance()==NotificationManager.IMPORTANCE_NONE) {
                finishTrip("Enable driving notifications first"); return;
            }
        }
        Notification n=notification();
        if(Build.VERSION.SDK_INT>=29) startForeground(ID,n,ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        else startForeground(ID,n);
        gps=getSystemService(LocationManager.class);
        if(!gps.isProviderEnabled(LocationManager.GPS_PROVIDER)) { finishTrip("Turn on GPS and try again"); return; }
        if(checkSelfPermission(Manifest.permission.WAKE_LOCK)==PackageManager.PERMISSION_GRANTED) {
            wake=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"Companion:DriveCue");
            wake.setReferenceCounted(false);
        }
        voice=new LocalVoice(this,()->{
            if(!stopped) { trip.voiceError=true; audit(this,"audio-failed"); updateNotification(); }
        });
        guide=new Guidance(trip.map,trip.preview,trip.destination);
        thread=new HandlerThread("On-device driving");
        thread.start();
        worker=new Handler(thread.getLooper());
        gps.requestLocationUpdates(LocationManager.GPS_PROVIDER,1000,0,this,Looper.getMainLooper());
        main.postDelayed(stale,15000);
        main.postDelayed(checkAccess,5000);
        audit(this,"started meters="+trip.preview.meters);
    }
    private void awake(long ms) { if(wake!=null) wake.acquire(ms); }
    private void repeat() {
        if(!trip.muted && trip.cue!=null) {
            trip.voiceError=false;
            String[] keys=trip.cue.clips;
            if(keys.length>1 && keys[0].equals("reroute")) keys=Arrays.copyOfRange(keys,1,keys.length);
            awake(12000); voice.speak(keys,null);
        }
    }
    public void onLocationChanged(Location fix) {
        if(ending || stopped || !LocationManager.GPS_PROVIDER.equals(fix.getProvider())) return;
        long now=SystemClock.elapsedRealtime(),age=now-fix.getElapsedRealtimeNanos()/1000000;
        if(age< -1000 || age>10000) return;
        main.removeCallbacks(stale);
        main.postDelayed(stale,15000);
        Point point=new Point(fix.getLongitude(),fix.getLatitude());
        double accuracy=fix.getAccuracy(), speed=fix.hasSpeed()?fix.getSpeed():0;
        // Keep just the most recent fix while the worker is recalculating.
        worker.removeCallbacksAndMessages(null);
        worker.post(()->{
            if(!stopped) publish(guide.update(point,accuracy,speed,now));
        });
    }
    @Override public void onProviderDisabled(String name) { if(!ending && !stopped) stale.run(); }
    @Override public void onProviderEnabled(String name) {}
    @Override public void onStatusChanged(String name,int status,Bundle extras) {}
    private void publish(Guidance.Cue next) {
        main.post(()->{
            if(stopped || ending) return;
            trip.cue=next;
            if(next.changed) audit(this,"rerouted meters="+next.route.meters);
            if(next.arrived) {
                ending=true; stopGPS();
                audit(this,"arrived");
            }
            if(next.speak && !trip.muted) {
                awake(12000);
                trip.voiceError=false;
                voice.speak(next.clips,next.arrived?()->finishTrip("Arrived near your destination"):null);
            }
            updateNotification();
            if(next.arrived) main.postDelayed(()->finishTrip("Arrived near your destination"),trip.muted?0:9000);
        });
    }
    private PendingIntent action(String name,int id) {
        return PendingIntent.getService(this,id,new Intent(this,DriveService.class).setAction(name),
            PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }
    private Notification notification() {
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,DriveActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        // No destination or street names on the lock screen.
        notice=trip.voiceError?"Voice unavailable · Tap to check":trip.cue==null?"Waiting for GPS":
            trip.cue.arrived?"Arrived":trip.cue.route==null?"Off route":
            "lost".equals(trip.cue.clips[0])?"Waiting for accurate GPS":
            trip.muted?"Driving · Voice off":"Driving · Voice on";
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,CHANNEL):new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_menu_directions)
            .setCategory(Notification.CATEGORY_NAVIGATION).setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentTitle(getApplicationInfo().loadLabel(getPackageManager())).setContentText(notice)
            .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open)
            .addAction(android.R.drawable.ic_lock_silent_mode,trip.muted?"Unmute":"Mute",action(MUTE,1))
            .addAction(android.R.drawable.ic_media_previous,"Repeat",action(REPEAT,2))
            .addAction(android.R.drawable.ic_media_pause,"Stop",action(STOP,3));
        return b.build();
    }
    private void updateNotification() {
        String before=notice;
        Notification n=notification();
        if(!notice.equals(before)) getSystemService(NotificationManager.class).notify(ID,n);
    }
    private void stopGPS() {
        main.removeCallbacks(stale); main.removeCallbacks(checkAccess);
        if(gps!=null) {
            try { gps.removeUpdates(this); } catch(SecurityException ignored) {}
            gps=null;
        }
    }
    private void finishTrip(String message) {
        if(stopped) return;
        stopped=true;
        stopGPS();
        main.removeCallbacksAndMessages(null);
        if(thread!=null) { thread.interrupt(); thread.quit(); }
        if(voice!=null) voice.close();
        if(wake!=null && wake.isHeld()) wake.release();
        if(active==trip) { active=null; result=message; }
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
        audit(this,"stopped");
    }
    @Override public void onDestroy() {
        finishTrip("Driving stopped");
        super.onDestroy();
    }
}
