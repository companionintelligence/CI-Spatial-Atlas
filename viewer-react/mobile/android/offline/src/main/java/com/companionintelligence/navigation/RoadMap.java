package com.companionintelligence.navigation;

import java.io.*;
import java.text.Normalizer;
import java.util.*;
import java.nio.charset.StandardCharsets;

/** Device graph for cars. Inputs are signed APK assets generated from the same
 * OsmAnd profiles, junctions and one-way restrictions as deviceGraph.ts. */
final class RoadMap {
    static final double METERS = 111195;
    static final class Point {
        final double lon, lat;
        Point(double lon, double lat) { this.lon=lon; this.lat=lat; }
        double distance(Point other) {
            return METERS*Math.hypot((lon-other.lon)*Math.cos(Math.toRadians(lat)),lat-other.lat);
        }
        Point between(Point b, double f) { return new Point(lon+(b.lon-lon)*f,lat+(b.lat-lat)*f); }
    }
    static final class Place {
        final String name, key;
        final Point point;
        Place(String name, Point point) { this.name=name; this.point=point; key=normalize(name); }
        public String toString() { return name; }
    }
    static final class Rule {
        final long target, via;
        final int type;
        Rule(DataInputStream in) throws IOException { target=in.readLong(); type=in.readInt(); via=in.readLong(); }
    }
    static final class Road {
        final long id;
        final String name;
        final boolean circle;
        Rule[] rules;
        Road(long id, String name, boolean circle) { this.id=id; this.name=name; this.circle=circle; }
    }
    static final class Node {
        final Point p;
        final ArrayList<Edge> out = new ArrayList<>(2);
        Node(Point p) { this.p=p; }
    }
    static final class Edge {
        final Node a,b;
        final double len,speed,delay;
        final Road road;
        Edge(Node a, Node b, Road r, double len, double speed, double delay) {
            this.a=a; this.b=b; road=r; this.len=len; this.speed=speed; this.delay=delay;
        }
    }
    static final class Turn {
        final int at;
        final String key, road;
        Turn(int at,String key,String road) { this.at=at; this.key=key; this.road=road; }
        String speech() {
            if (key.equals("arrive")) return "ahead";
            return key.startsWith("exit-") && Integer.parseInt(key.substring(5))>10 ? "roundabout" : key;
        }
        String text() {
            String s;
            switch (key) {
                case "right": s="Turn right"; break;
                case "left": s="Turn left"; break;
                case "slight-left": s="Bear left"; break;
                case "slight-right": s="Bear right"; break;
                case "sharp-left": s="Sharp left"; break;
                case "sharp-right": s="Sharp right"; break;
                case "u-turn": s="Make a U-turn"; break;
                case "roundabout": return "Follow the roundabout";
                case "arrive": return "Destination ahead";
                default: s="At the roundabout, take exit "+key.substring(5);
            }
            return road.isEmpty() ? s : s+" onto "+road;
        }
    }
    static final class Route {
        final List<Point> points;
        final List<Turn> turns;
        final int meters,seconds;
        final double[] along;
        Route(List<Point> p,List<Turn> t,double scale,double seconds) {
            points=p; turns=t; this.seconds=(int)Math.ceil(seconds);
            along=new double[p.size()];
            for(int i=1;i<p.size();i++) {
                Point a=p.get(i-1), b=p.get(i);
                along[i]=along[i-1]+Math.hypot((a.lon-b.lon)*scale,(a.lat-b.lat)*METERS);
            }
            meters=(int)Math.round(along[along.length-1]);
        }
    }

    final double west,south,east,north,scale;
    final List<Place> places=new ArrayList<>();
    final Map<Long,int[]> tiles=new HashMap<>();
    int zoom;
    private final List<Edge> edges=new ArrayList<>();
    private double fastest;
    static long tileKey(int z,int x,int y) { return ((long)z<<42) | ((long)x<<21) | y; }
    private static String string(DataInputStream in) throws IOException {
        byte[] text=new byte[in.readUnsignedShort()];
        in.readFully(text);
        return new String(text,StandardCharsets.UTF_8);
    }
    RoadMap(InputStream input) throws IOException {
        try (DataInputStream in=new DataInputStream(new BufferedInputStream(input,65536))) {
            if (in.readInt()!=0x43494e31) throw new IOException("Map format");
            west=in.readDouble(); south=in.readDouble(); east=in.readDouble(); north=in.readDouble();
            scale=METERS*Math.cos(Math.toRadians((south+north)/2));
            HashMap<Long,Node> nodes=new HashMap<>();
            for (int r=in.readInt(); r>0; --r) readRoad(in,nodes);
            for (int n=in.readInt(); n>0; --n)
                places.add(new Place(string(in),new Point(in.readDouble(),in.readDouble())));
            for (int t=in.readInt(); t>0; --t) {
                int z=in.readInt();
                zoom=Math.max(zoom,z);
                tiles.put(tileKey(z,in.readInt(),in.readInt()),new int[]{in.readInt(),in.readInt()});
            }
            if(edges.isEmpty() || in.read()!=-1) throw new IOException("Incomplete car graph");
        }
    }
    private void readRoad(DataInputStream in,Map<Long,Node> nodes) throws IOException {
        long id=in.readLong();
        boolean circle=in.readBoolean();
        int forward=in.readInt(),reverse=in.readInt();
        Road road=new Road(id,string(in),circle);
        Node[] path=new Node[in.readInt()];
        for (int i=0;i<path.length;i++) {
            int x=in.readInt(),y=in.readInt();
            long key=((long)x<<32)|(y&0xffffffffL);
            if(forward==0 && reverse==0) continue;
            Node node=nodes.get(key);
            if(node==null) nodes.put(key,node=new Node(new Point(x/1e7,y/1e7)));
            path[i]=node;
        }
        int[] f=new int[path.length], b=new int[path.length];
        for(int n=in.readInt();n>0;n--) {
            int i=in.readInt();
            f[i]=in.readInt(); b[i]=in.readInt();
        }
        road.rules=new Rule[in.readInt()];
        for(int i=0;i<road.rules.length;i++) road.rules[i]=new Rule(in);
        if(forward==0 && reverse==0) return;
        for(int i=1;i<path.length;i++) {
            Node a=path[i-1],z=path[i];
            double len=gap(a.p,z.p);
            if(len<=0.02) continue;
            edge(a,z,road,len,forward,f[i]);
            edge(z,a,road,len,reverse,b[i-1]);
        }
    }
    private void edge(Node a,Node b,Road road,double len,int speed,int delay) {
        if(speed<=0 || delay<0) return;
        Edge e=new Edge(a,b,road,len,speed/100.0,delay);
        a.out.add(e); edges.add(e); fastest=Math.max(fastest,e.speed);
    }
    private static String normalize(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}+","").trim().toLowerCase(Locale.ROOT);
    }
    List<Place> search(String text) {
        List<Place> result=new ArrayList<>();
        String key=normalize(text);
        if(key.isEmpty()) return result;
        for(Place p:places) if(p.key.contains(key)) result.add(p);
        result.sort(Comparator.comparingInt(p->p.key.equals(key)?-1:p.key.indexOf(key)));
        return result.subList(0,Math.min(result.size(),8));
    }
    boolean contains(Point p) {
        return p!=null && p.lon>=west && p.lon<=east && p.lat>=south && p.lat<=north;
    }
    double gap(Point a,Point b) { return Math.hypot((a.lon-b.lon)*scale,(a.lat-b.lat)*METERS); }

    private static final class Snap {
        Point p;
        Node node;
        Map<Edge,Double> at=new LinkedHashMap<>();
    }
    private Snap snap(Point p) {
        double min=60;
        Snap s=null;
        for (Edge e:edges) {
            Point a=e.a.p,b=e.b.p;
            if(p.lon<Math.min(a.lon,b.lon)-min/scale || p.lon>Math.max(a.lon,b.lon)+min/scale ||
               p.lat<Math.min(a.lat,b.lat)-min/METERS || p.lat>Math.max(a.lat,b.lat)+min/METERS) continue;
            double dx=(b.lon-a.lon)*scale, dy=(b.lat-a.lat)*METERS;
            double f=Math.min(1,Math.max(0,((p.lon-a.lon)*scale*dx+(p.lat-a.lat)*METERS*dy)/(e.len*e.len)));
            Point q=a.between(b,f);
            double d=gap(p,q);
            if(d>min+1e-6) continue;
            if(s==null || d<min-1e-6) {
                min=d; s=new Snap();
                s.node=f<1e-7?e.a:f>1-1e-7?e.b:null;
                s.p=s.node!=null?s.node.p:q;
            }
            if(gap(s.p,q)<0.001) s.at.put(e,f);
        }
        return s;
    }
    private static boolean allowed(Edge e,Edge next,Road via) {
        boolean only=false,matched=false;
        for(int i=0;i<(via==null?1:2);i++) {
            for(Rule r:(i==0?e.road:via).rules) {
                if(r.via!=(i==0?0:e.road.id)) continue;
                if(r.type<=4) {
                    if(next.road.id==r.target && !(r.type==3 && next.road==e.road && next.b!=e.a)) return false;
                } else {
                    for (Edge out:e.b.out) if(out.road.id==r.target) {
                        only=true; matched|=next.road.id==r.target; break;
                    }
                }
            }
        }
        return !only || matched;
    }
    private double bearing(Edge e) {
        return Math.atan2((e.b.p.lon-e.a.p.lon)*scale,(e.b.p.lat-e.a.p.lat)*METERS);
    }
    private double angle(Edge a,Edge b) { return (Math.toDegrees(bearing(b)-bearing(a))+540)%360-180; }

    private static final class Visit implements Comparable<Visit> {
        final Edge edge;
        final Visit parent;
        final Road via;
        final double cost, score;
        Visit(Edge edge,Visit parent,Road via,double cost,double estimate) {
            this.edge=edge; this.parent=parent; this.via=via; this.cost=cost; score=cost+estimate;
        }
        public int compareTo(Visit other) { return Double.compare(score,other.score); }
    }
    // An incoming edge and its via-way predecessor are part of the state.
    // Otherwise merging two approaches can bypass a forbidden movement.
    private final class Search {
        final PriorityQueue<Visit> queue=new PriorityQueue<>();
        final Map<Road,Map<Edge,Double>> best=new HashMap<>();
        final Snap start,end;
        Visit finish;
        double limit=Double.POSITIVE_INFINITY;
        Search(Snap start,Snap end) { this.start=start; this.end=end; }
        void add(Edge e,double f,Visit parent) {
            double cost=0;
            Road via=null;
            if(parent!=null) {
                Edge prev=parent.edge;
                if(prev.a==e.b || !allowed(prev,e,parent.via)) return;
                cost=parent.cost;
                if(prev.road==e.road) via=parent.via;
                else {
                    for(Rule r:prev.road.rules) if(r.via==e.road.id) via=prev.road;
                    if(!prev.road.circle) {
                        double turn=Math.abs(angle(prev,e));
                        cost+=turn>135?25:turn>40?6:1;
                    }
                }
            }
            Double goal=end.at.get(e);
            if(end.node==e.b) goal=1.0;
            if(goal!=null && goal>=f) {
                double g=cost+(goal-f)*e.len/e.speed;
                if(g<limit) { limit=g; finish=new Visit(e,parent,via,g,0); }
            }
            cost+=(1-f)*e.len/e.speed+e.delay;
            double h=gap(e.b.p,end.p)/fastest;
            if(cost+h>=limit) return;
            Map<Edge,Double> scores=best.computeIfAbsent(via,k->new HashMap<>());
            if(cost>=scores.getOrDefault(e,Double.POSITIVE_INFINITY)) return;
            scores.put(e,cost);
            queue.add(new Visit(e,parent,via,cost,h));
        }
        Route run() {
            if(start.node!=null) for(Edge e:start.node.out) add(e,0,null);
            else for(Edge e:start.at.keySet()) add(e,start.at.get(e),null);
            int count=0;
            while(!queue.isEmpty()) {
                Visit v=queue.remove();
                if(v.score>=limit) break;
                if(++count>1100000 || Thread.currentThread().isInterrupted()) return null;
                if(v.cost!=best.get(v.via).get(v.edge)) continue;
                for(Edge e:v.edge.b.out) add(e,0,v);
            }
            if(finish==null) return null;
            List<Point> points=new ArrayList<>();
            List<Edge> path=new ArrayList<>();
            for(Visit v=finish;v!=null;v=v.parent) {
                Point a=v.parent==null?start.p:v.edge.a.p;
                Point b=v==finish?end.p:v.edge.b.p;
                if(gap(a,b)>0.01) { path.add(v.edge); points.add(b); }
                if(path.size()>19999) return null;
            }
            if(path.isEmpty()) return null;
            points.add(start.p);
            Collections.reverse(points); Collections.reverse(path);
            Route r=new Route(points,turns(path),scale,limit);
            return r.meters<5 || r.turns.size()>1000?null:r;
        }
    }
    private List<Turn> turns(List<Edge> path) {
        List<Turn> result=new ArrayList<>();
        for(int i=1;i<path.size();i++) {
            Edge a=path.get(i-1),b=path.get(i);
            if(b.road.circle && !a.road.circle) {
                int j=i,exit=0;
                while(j<path.size() && path.get(j).road.circle) {
                    Edge e=path.get(j++);
                    for(Edge o:e.b.out) if(!o.road.circle && allowed(e,o,null)) { exit++; break; }
                }
                result.add(new Turn(i,j<path.size() && exit>0?"exit-"+exit:"roundabout",
                    j<path.size()?path.get(j).road.name:""));
                i=j; continue;
            }
            if(a.road.circle || b.road.circle) continue;
            boolean fork=false;
            for(Edge e:a.b.out) if(e!=b && e.b!=a.a && allowed(a,e,null)) { fork=true; break; }
            if(!fork && a.road.name.equals(b.road.name)) continue;
            double turn=angle(a,b),d=Math.abs(turn);
            if(d<(fork?25:60)) continue;
            String side=turn>0?"right":"left";
            result.add(new Turn(i,d>155?"u-turn":d>118?"sharp-"+side:d<45?"slight-"+side:side,b.road.name));
        }
        result.add(new Turn(path.size(),"arrive",""));
        return result;
    }
    Route drive(Point from,Point to) {
        if(!contains(from) || !contains(to) || gap(from,to)<10 || gap(from,to)>200000) return null;
        Snap start=snap(from),end=snap(to);
        return start==null || end==null?null:new Search(start,end).run();
    }
}
