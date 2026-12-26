package com.companionintelligence.navigation;

import java.util.*;
import static com.companionintelligence.navigation.RoadMap.*;

/** Confined to the navigation thread. No Activity, WebView, storage or wall clock. */
final class Guidance {
    static final class Cue {
        final Route route;
        final Point point;
        final String text;
        final int remaining;
        final boolean arrived,changed,speak;
        final String[] clips;
        Cue(Route route,Point p,String text,int remaining,boolean arrived,boolean changed,boolean speak,String... clips) {
            this.route=route; point=p; this.text=text; this.remaining=remaining;
            this.arrived=arrived; this.changed=changed; this.speak=speak; this.clips=clips;
        }
    }
    final RoadMap map;
    final Point destination;
    Route route;
    private boolean lost,away,done;
    private double progress;
    private int lastIndex=-1,lastPhase=-1;
    private long nextCalculation;
    private Point previous;
    private Cue current;
    Guidance(RoadMap map,Route route,Point destination) {
        this.map=map; this.route=route; this.destination=destination;
    }
    Cue missing() {
        if(done) return current;
        boolean first=!lost;
        lost=true;
        return current=new Cue(route,previous,"Waiting for accurate GPS",remaining(),false,false,first,"lost");
    }
    private int remaining() { return Math.max(0,route.meters-(int)Math.round(progress)); }
    private double locate(Point p) {
        double horizon=previous==null?100:70+2*map.gap(previous,p);
        double localGap=Double.POSITIVE_INFINITY,local=0,nearest=Double.POSITIVE_INFINITY,position=0;
        for(int i=1;i<route.points.size();i++) {
            Point a=route.points.get(i-1),b=route.points.get(i);
            double dx=(b.lon-a.lon)*map.scale,dy=(b.lat-a.lat)*METERS;
            double x=(p.lon-a.lon)*map.scale,y=(p.lat-a.lat)*METERS;
            double len=route.along[i]-route.along[i-1];
            if(len<0.01) continue;
            double f=Math.max(0,Math.min(1,(x*dx+y*dy)/(len*len)));
            double gap=Math.hypot(x-f*dx,y-f*dy), at=route.along[i-1]+f*len;
            if(at>=progress-20 && at<=progress+horizon && gap<localGap) {
                local=at; localGap=gap;
            }
            if(gap<nearest) { nearest=gap; position=at; }
        }
        if(localGap<=25 && (position>progress+horizon || localGap<=nearest+7)) {
            nearest=localGap; position=local;
        }
        return nearest>60 || position<progress-45 ? -1:position;
    }

    Cue update(Point p,double accuracy,double speed,long ms) {
        if(done) return current;
        if(!(accuracy>0 && accuracy<=30) || p==null) return missing();
        boolean recovered=lost,changed=false;
        lost=false;
        double position=locate(p);
        if(position<0 || !map.contains(p)) {
            Route replacement=null;
            if(ms>=nextCalculation) {
                nextCalculation=ms+5000;
                replacement=map.drive(p,destination);
            }
            if(replacement==null) {
                boolean first=!away;
                away=true;
                return current=new Cue(null,p,"Off route · No drive found on this map",0,false,false,first,"lost");
            }
            route=replacement; changed=true; position=0; progress=0; lastIndex=-1; lastPhase=-1;
        }
        recovered|=away;
        away=false; previous=p;
        progress=Math.max(progress,position);
        if(remaining()<=20 && p.distance(route.points.get(route.points.size()-1))<=20) {
            done=true;
            return current=new Cue(route,p,"Arrived near your destination",0,true,changed,true,"arrive");
        }
        int index=0;
        while(index<route.turns.size()-1 && route.along[route.turns.get(index).at]<progress-3) index++;
        Turn turn=route.turns.get(index);
        double meters=Math.max(0,route.along[turn.at]-progress);
        speed=Double.isFinite(speed)?Math.max(0,speed):0;
        int phase=meters>Math.min(500,Math.max(150,speed*15))?0:meters>Math.min(45,Math.max(20,speed*2))?1:2;
        boolean speak=changed || recovered || index>lastIndex || (index==lastIndex && phase>lastPhase);
        if(speak) { lastPhase=phase; lastIndex=index; }
        ArrayList<String> clips=new ArrayList<>();
        if(changed) clips.add("reroute");
        if(phase==1) {
            int best=10;
            for(int d:new int[]{20,30,50,75,100,150,200,300,400,500})
                if(Math.abs(d-meters)<Math.abs(best-meters)) best=d;
            clips.add("in-"+best);
        }
        clips.add(phase==0?"depart":turn.speech());
        String text=(phase==2?"Now":"In "+Math.round(meters)+" m")+" · "+turn.text();
        return current=new Cue(route,p,text,remaining(),false,changed,speak,clips.toArray(new String[0]));
    }
}
