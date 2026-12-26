package com.companionintelligence.navigation;

import java.io.*;
import static com.companionintelligence.navigation.RoadMap.*;

public class RouteTest {
    public static void main(String[] args) throws Exception {
        RoadMap map = new RoadMap(new FileInputStream(args[0]));
        Point from = map.search("Andorra la Vella").get(0).point;
        Point end = new Point(1.5381,42.5098);
        Point detour = new Point(1.5256,42.5045);
        Route r = map.drive(from,end);
        System.out.println(r.meters+" m, "+r.seconds+" s, "+r.points.size()+" points.");
        for(Turn t:r.turns) {
            Point p=r.points.get(t.at);
            System.out.println(t.key+" "+Math.round(r.along[t.at])+" "+p.lon+" "+p.lat);
        }
        require(r.meters==1891 && r.points.size()==178 && r.turns.get(0).key.equals("right"));
        require(map.drive(detour,end).meters==1382);
        require(map.drive(end,from).meters==2324);
        require(map.drive(from,new Point(0,0))==null);
        require(map.drive(end,end)==null);
        require(map.drive(new Point(Double.NaN,0),end)==null);
        Guidance guide = new Guidance(map,r,end);
        Guidance.Cue start = guide.update(from,4,10,0);
        require(start.speak && start.clips[0].equals("in-75") && start.clips[1].equals("right"));
        require(!guide.update(from,4,10,1000).speak);
        require(guide.update(detour,120,10,2000).clips[0].equals("lost"));
        require(!guide.missing().speak);
        require(guide.update(r.points.get(r.turns.get(0).at),4,10,3000).clips[0].equals("right"));
        require(guide.update(r.points.get(r.turns.get(1).at),4,10,4000).clips[0].equals("exit-3"));
        Guidance.Cue changed = guide.update(detour,4,9,5000);
        require(changed.changed && changed.remaining==1382 && String.join(",",changed.clips).equals("reroute,in-100,left"));
        require(guide.update(end,5,0,6000).arrived);
        Guidance away = new Guidance(map,r,end);
        require(away.update(new Point(0,0),4,0,1000).route==null);
        require(away.update(detour,4,0,6500).changed);
        System.out.println("Turn timing, repeat suppression, inaccurate fixes, exit, recalculation, arrival and recovery passed.");
        System.out.println("Driving, detour, reverse, outside, identical and invalid endpoints passed.");
    }
    static void require(boolean ok) { if(!ok) throw new AssertionError(); }
}
