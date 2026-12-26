package com.companionintelligence.navigation;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.location.*;
import android.os.*;
import android.text.*;
import android.view.*;
import android.view.inputmethod.*;
import android.widget.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import com.companionintelligence.navigation.RoadMap.Point;
import static com.companionintelligence.navigation.RoadMap.*;

/** Android entry for the Atlas and Compass offline drive. No embedded browser. */
public final class DriveActivity extends Activity implements LocationListener {
    private static final int BG=0xff071923, INK=0xfff4f9f7, MINT=0xffb6eadd, DIM=0xffb3c8cd, PANEL=0xff15323b;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final List<String> keys=new ArrayList<>(),names=new ArrayList<>();
    private LinearLayout layout,form,controls,info;
    private AutoCompleteTextView from,to;
    private TextView label,summary,cue;
    private Button preview,start,mute,repeat,gps;
    private RouteView image;
    private RoadMap map;
    private Route route;
    private String region;
    private Point destination;
    private DriveService.Trip attached;
    private Guidance.Cue shown;
    private int revision;
    private boolean visible,watching;
    private int dip(int value) { return Math.round(value*getResources().getDisplayMetrics().density); }
    private LinearLayout group(LinearLayout parent,boolean horizontal) {
        LinearLayout view=new LinearLayout(this);
        view.setOrientation(horizontal?LinearLayout.HORIZONTAL:LinearLayout.VERTICAL);
        if(parent!=null) parent.addView(view,new LinearLayout.LayoutParams(-1,-2));
        return view;
    }
    private TextView text(LinearLayout parent,String content,int size,int color,boolean bold) {
        TextView t=new TextView(this);
        t.setText(content); t.setTextSize(size); t.setTextColor(color);
        if(bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0,dip(6),0,dip(6));
        parent.addView(t,new LinearLayout.LayoutParams(-1,-2)); return t;
    }
    private GradientDrawable surface(int color) {
        GradientDrawable bg=new GradientDrawable(); bg.setColor(color); bg.setCornerRadius(dip(13)); return bg;
    }
    private Button button(LinearLayout row,String title,boolean primary,Runnable callback) {
        Button b=new Button(this);
        b.setAllCaps(false); b.setText(title); b.setTextSize(16); b.setMinHeight(dip(50));
        b.setBackground(surface(primary?MINT:PANEL)); b.setTextColor(primary?BG:INK);
        b.setOnClickListener(v->callback.run());
        LinearLayout.LayoutParams params=row.getOrientation()==LinearLayout.HORIZONTAL?
            new LinearLayout.LayoutParams(0,-2,1):new LinearLayout.LayoutParams(-1,-2);
        params.setMargins(dip(2),dip(6),dip(2),dip(6)); row.addView(b,params);
        return b;
    }
    private AutoCompleteTextView field(String name) {
        text(form,name,15,DIM,true);
        AutoCompleteTextView f=new AutoCompleteTextView(this);
        f.setHint("Place or latitude, longitude"); f.setHintTextColor(DIM);
        f.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        f.setImeOptions(EditorInfo.IME_FLAG_NO_EXTRACT_UI|EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        f.setSaveEnabled(false); f.setSingleLine(); f.setThreshold(2);
        f.setTextColor(INK); f.setTextSize(17); f.setBackground(surface(PANEL)); f.setPadding(dip(12),0,dip(12),0);
        f.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence s,int a,int b,int c) {}
            public void onTextChanged(CharSequence s,int a,int b,int c) {}
            public void afterTextChanged(Editable s) { if(start!=null && attached==null) invalidatePreview(); }
        });
        form.addView(f,new LinearLayout.LayoutParams(-1,dip(52)));
        return f;
    }
    private void suggestions(AutoCompleteTextView field,RoadMap data) {
        ArrayAdapter<Place> results=new ArrayAdapter<Place>(this,android.R.layout.simple_dropdown_item_1line,new ArrayList<>()) {
            public Filter getFilter() {
                return new Filter() {
                    protected FilterResults performFiltering(CharSequence input) {
                        FilterResults out=new FilterResults();
                        List<Place> list=input==null?Collections.emptyList():data.search(input.toString());
                        out.values=list; out.count=list.size(); return out;
                    }
                    @SuppressWarnings("unchecked") protected void publishResults(CharSequence query,FilterResults results) {
                        setNotifyOnChange(false); clear();
                        if(results.values!=null) addAll((List<Place>)results.values);
                        notifyDataSetChanged();
                    }
                };
            }
        };
        field.setAdapter(results);
        field.setOnItemClickListener((parent,v,i,id)->{
            Place p=results.getItem(i);
            if(p!=null) field.setText(coords(p.point),false);
        });
    }
    public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView root=new ScrollView(this); root.setBackgroundColor(BG); root.setFillViewport(true);
        root.setOnApplyWindowInsetsListener((view,insets)->{
            view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom()); return insets;
        });
        layout=group(null,false); layout.setPadding(dip(18),dip(10),dip(18),dip(16)); root.addView(layout);
        String name=getApplicationInfo().loadLabel(getPackageManager()).toString().replace(" Offline","");
        text(layout,name+"  /  Driving",24,INK,true);
        label=text(layout,"Loading the saved map…",15,MINT,false);
        form=group(layout,false);
        from=field("From"); gps=button(form,"Use GPS",false,()->request(1));
        to=field("To");
        preview=button(form,"Find route",false,this::find);
        cue=text(layout,"",20,INK,true); cue.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        info=group(layout,false);
        summary=text(info,"",16,MINT,true);
        start=button(info,"Start driving",true,()->request(2));
        controls=group(info,true);
        mute=button(controls,"Mute",false,()->command(DriveService.MUTE));
        repeat=button(controls,"Repeat",false,()->command(DriveService.REPEAT));
        button(controls,"Stop",true,()->command(DriveService.STOP));
        image=new RouteView(this,io);
        info.addView(image,new LinearLayout.LayoutParams(-1,dip(195)));
        text(layout,"GPS and voice continue with the screen locked until arrival or Stop. Set up while parked.",14,DIM,false);
        text(layout,"OsmAnd road data · © OpenStreetMap contributors · ODbL",12,DIM,false);
        setContentView(root);
        info.setVisibility(View.GONE);
        try(BufferedReader reader=new BufferedReader(new InputStreamReader(getAssets().open("ci-drive/regions.txt"),"UTF-8"))) {
            String row;
            while((row=reader.readLine())!=null) { keys.add(row.substring(0,64)); names.add(row.substring(65)); }
            if(keys.isEmpty()) throw new IOException();
        } catch(IOException e) {
            label.setText("Regional map missing"); form.setVisibility(View.GONE); return;
        }
        if(keys.size()>1) button(form,"Choose region",false,()->new AlertDialog.Builder(this)
            .setTitle("Saved maps").setItems(names.toArray(new String[0]),(dialog,i)->load(keys.get(i))).show());
        if(DriveService.active==null) {
            from.setText(getIntent().getStringExtra("origin"),false);
            to.setText(getIntent().getStringExtra("destination"),false);
            load(keys.get(0));
        } else show(DriveService.active);
    }
    private void ready() {
        suggestions(from,map); suggestions(to,map);
        label.setText(names.get(keys.indexOf(region))+"   ·   On device");
        preview.setEnabled(true); gps.setEnabled(true);
    }
    private void load(String key) {
        stopLocation(); invalidatePreview();
        preview.setEnabled(false); gps.setEnabled(false); map=null; region=key;
        label.setText("Reading saved roads…");
        io.execute(()->{
            try {
                RoadMap data=new RoadMap(getAssets().open("ci-drive/"+key+".bin"));
                ui.post(()->{ if(!isDestroyed() && key.equals(region) && attached==null) { map=data; ready(); } });
            } catch(IOException | RuntimeException e) { ui.post(()->label.setText("Cannot read this map")); }
        });
    }
    private static String coords(Point p) { return String.format(Locale.US,"%.7f, %.7f",p.lat,p.lon); }
    private Point resolve(AutoCompleteTextView field) {
        String address=field.getText().toString().trim();
        String[] pair=address.split(",",-1);
        if(pair.length==2) {
            try { return new Point(Double.parseDouble(pair[1]),Double.parseDouble(pair[0])); }
            catch(NumberFormatException ignored) {}
        }
        List<Place> options=map.search(address);
        if(options.size()==1 || (!options.isEmpty() && options.get(0).name.equalsIgnoreCase(address)
            && !options.get(1).name.equalsIgnoreCase(address))) return options.get(0).point;
        if(!options.isEmpty()) { field.requestFocus(); field.showDropDown(); }
        return null;
    }
    private void invalidatePreview() {
        revision++; route=null; info.setVisibility(View.GONE); cue.setText("");
        preview.setEnabled(map!=null);
    }
    private void find() {
        stopLocation(); invalidatePreview();
        Point a=resolve(from),b=resolve(to);
        if(a==null || b==null) { cue.setText("Choose a match or enter coordinates."); return; }
        if(!map.contains(a)||!map.contains(b)) { cue.setText("Outside this map"); return; }
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(to.getWindowToken(),0);
        int id=revision; RoadMap data=map;
        cue.setText("Calculating on this device…"); preview.setEnabled(false);
        io.execute(()->{
            Route r=data.drive(a,b);
            ui.post(()->{
                if(id!=revision || isDestroyed() || attached!=null) return;
                preview.setEnabled(true);
                if(r==null) { cue.setText("No drive found. Choose two points near roads on the same map."); return; }
                destination=b; route=r;
                cue.setText(r.turns.get(0).text());
                info.setVisibility(View.VISIBLE); start.setVisibility(View.VISIBLE); controls.setVisibility(View.GONE);
                summary.setText(distance(r.meters)+"  ·  "+Math.max(1,Math.round(r.seconds/60f))+" min  ·  Voice on");
                image.display(region,map,r,null);
            });
        });
    }
    private String distance(int meters) { return meters<1000?meters+" m":String.format(Locale.US,"%.1f km",meters/1000.0); }
    private void request(int code) {
        if(!visible || DriveService.active!=null) return;
        List<String> permissions=new ArrayList<>();
        if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED) {
            permissions.add(Manifest.permission.ACCESS_COARSE_LOCATION); permissions.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        if(code==2 && Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
            permissions.add(Manifest.permission.POST_NOTIFICATIONS);
        if(!permissions.isEmpty()) { requestPermissions(permissions.toArray(new String[0]),code); return; }
        proceed(code);
    }
    public void onRequestPermissionsResult(int code,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(code,permissions,results);
        if(visible) proceed(code);
    }
    private void proceed(int code) {
        if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED) {
            cue.setText("Allow precise location to drive."); return;
        }
        LocationManager service=getSystemService(LocationManager.class);
        if(!service.isProviderEnabled(LocationManager.GPS_PROVIDER)) { cue.setText("Turn on GPS and try again."); return; }
        if(code==1) {
            stopLocation(); invalidatePreview();
            watching=true; cue.setText("Waiting for accurate GPS…");
            service.requestLocationUpdates(LocationManager.GPS_PROVIDER,1000,0,this);
            ui.postDelayed(expire,30000);
        } else if(route!=null) {
            if(!DriveService.permitted(this)) { cue.setText("Enable notifications for driving controls."); return; }
            stopLocation();
            DriveService.begin(this,new DriveService.Trip(map,route,destination,region));
            if(DriveService.active==null) cue.setText(DriveService.result);
            else show(DriveService.active);
        }
    }
    private final Runnable expire=()->{ stopLocation(); cue.setText("GPS unavailable. Try again outdoors."); };
    private void stopLocation() {
        ui.removeCallbacks(expire);
        if(watching) {
            watching=false;
            try { getSystemService(LocationManager.class).removeUpdates(this); } catch(SecurityException ignored) {}
        }
    }
    public void onLocationChanged(Location fix) {
        if(!watching || !fix.hasAccuracy() || fix.getAccuracy()>30 ||
           SystemClock.elapsedRealtimeNanos()-fix.getElapsedRealtimeNanos()>10000000000L) return;
        stopLocation();
        from.setText(coords(new Point(fix.getLongitude(),fix.getLatitude())),false);
    }
    public void onProviderDisabled(String s) { stopLocation(); cue.setText("GPS off"); }
    public void onProviderEnabled(String s) {}
    public void onStatusChanged(String s,int status,Bundle b) {}
    private void command(String action) {
        if(DriveService.active!=null) startService(new Intent(this,DriveService.class).setAction(action));
    }
    private void show(DriveService.Trip t) {
        if(t!=attached) {
            attached=t; map=t.map; region=t.region; ready(); shown=null;
            form.setVisibility(View.GONE); info.setVisibility(View.VISIBLE);
            start.setVisibility(View.GONE); controls.setVisibility(View.VISIBLE);
            image.display(region,map,t.preview,null);
            cue.setText("Waiting for GPS…");
            summary.setText(distance(t.preview.meters)+" remaining");
        }
        mute.setText(t.muted?"Unmute":"Mute");
        repeat.setEnabled(!t.muted && t.cue!=null);
        Guidance.Cue next=t.cue;
        if(next!=null && next!=shown) {
            shown=next;
            cue.setText(next.text);
            image.display(region,map,next.route,next.point);
        }
        if(next!=null) summary.setText((next.route==null?"":distance(next.remaining)+" remaining  ·  ")+
            (t.muted?"Muted":t.voiceError?"Check audio":"Voice on"));
    }
    private final Runnable refresh=new Runnable() {
        public void run() {
            if(DriveService.active!=null) show(DriveService.active);
            else if(attached!=null) {
                attached=null; shown=null; invalidatePreview();
                form.setVisibility(View.VISIBLE); cue.setText(DriveService.result);
                image.display(region,map,null,null);
            }
            if(visible) ui.postDelayed(this,400);
        }
    };
    protected void onStart() { super.onStart(); visible=true; refresh.run(); }
    protected void onStop() { visible=false; stopLocation(); ui.removeCallbacks(refresh); super.onStop(); }
    protected void onDestroy() { revision++; ui.removeCallbacksAndMessages(null); io.shutdownNow(); super.onDestroy(); }
}
