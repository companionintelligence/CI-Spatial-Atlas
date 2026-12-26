package com.companionintelligence.navigation;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.graphics.*;
import com.companionintelligence.navigation.RoadMap.Point;
import android.view.View;
import java.io.*;
import java.util.concurrent.ExecutorService;
import static com.companionintelligence.navigation.RoadMap.*;

/** Render a fixed route overview off the UI thread. The live marker is a separate layer. */
final class RouteView extends View {
    private final ExecutorService worker;
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private Bitmap image;
    private Point marker;
    private Route current;
    private int generation,level;
    private double left,top;
    RouteView(Context c,ExecutorService worker) {
        super(c); this.worker=worker;
        setContentDescription("Offline route map");
    }
    private static double x(Point p,int z) { return (p.lon+180)/360*(256L<<z); }
    private static double y(Point p,int z) {
        double r=Math.toRadians(p.lat);
        return (1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*(256L<<z);
    }
    void display(String key,RoadMap map,Route r,Point p) {
        marker=p;
        if(current!=r) {
            current=r; image=null;
            int id=++generation;
            if(r!=null) worker.execute(()->drawMap(key,map,r,id));
        }
        invalidate();
    }
    private void drawMap(String key,RoadMap map,Route r,int id) {
        double minX=Double.POSITIVE_INFINITY,minY=minX,maxX=0,maxY=0;
        int z=map.zoom;
        for(Point p:r.points) {
            minX=Math.min(minX,x(p,z)); maxX=Math.max(maxX,x(p,z));
            minY=Math.min(minY,y(p,z)); maxY=Math.max(maxY,y(p,z));
        }
        while(z>0 && (maxX-minX>822 || maxY-minY>428)) {
            minX/=2; minY/=2; maxX/=2; maxY/=2; z--;
        }
        double l=(maxX+minX)/2-460,t=(maxY+minY)/2-260;
        Bitmap bitmap=Bitmap.createBitmap(920,520,Bitmap.Config.ARGB_8888);
        Canvas c=new Canvas(bitmap);
        c.drawColor(0xffe4eee9);
        try(AssetFileDescriptor desc=getContext().getAssets().openFd("ci-drive/"+key+".pngs");
            FileInputStream file=new FileInputStream(desc.getFileDescriptor())) {
            for(int row=(int)Math.floor(t/256);row*256<t+520;row++) {
                for(int col=(int)Math.floor(l/256);col*256<l+920;col++) {
                    if(row<0||col<0) continue;
                    int[] page=map.tiles.get(tileKey(z,col,row));
                    if(page==null) continue;
                    byte[] bytes=new byte[page[1]];
                    file.getChannel().position(desc.getStartOffset()+page[0]);
                    new DataInputStream(file).readFully(bytes);
                    Bitmap tile=BitmapFactory.decodeByteArray(bytes,0,bytes.length);
                    if(tile!=null) {
                        int a=(int)Math.round(col*256-l), b=(int)Math.round(row*256-t);
                        c.drawBitmap(tile,null,new Rect(a,b,a+256,b+256),null);
                        tile.recycle();
                    }
                }
            }
        } catch(IOException ignored) { /* The route also renders without a basemap. */ }
        Path path=new Path();
        for(int i=0;i<r.points.size();i++) {
            Point p=r.points.get(i);
            float a=(float)(x(p,z)-l),b=(float)(y(p,z)-t);
            if(i==0) path.moveTo(a,b); else path.lineTo(a,b);
        }
        Paint line=new Paint(Paint.ANTI_ALIAS_FLAG);
        line.setStrokeJoin(Paint.Join.ROUND); line.setStrokeCap(Paint.Cap.ROUND); line.setStyle(Paint.Style.STROKE);
        line.setColor(Color.WHITE); line.setStrokeWidth(16); c.drawPath(path,line);
        line.setColor(0xff00636b); line.setStrokeWidth(9); c.drawPath(path,line);
        line.setStyle(Paint.Style.FILL);
        for(int i:new int[]{0,r.points.size()-1}) {
            Point p=r.points.get(i);
            float a=(float)(x(p,z)-l),b=(float)(y(p,z)-t);
            line.setColor(Color.WHITE); c.drawCircle(a,b,15,line);
            line.setColor(i==0?0xff00636b:0xffb43c2c); c.drawCircle(a,b,11,line);
        }
        int zoom=z;
        post(()->{
            if(id!=generation) { bitmap.recycle(); return; }
            image=bitmap; level=zoom; left=l; top=t; invalidate();
        });
    }
    protected void onDraw(Canvas c) {
        if(image==null) return;
        c.scale(getWidth()/920f,getHeight()/520f);
        c.drawBitmap(image,0,0,null);
        if(marker!=null) {
            float a=(float)(x(marker,level)-left),b=(float)(y(marker,level)-top);
            paint.setColor(Color.WHITE); c.drawCircle(a,b,18,paint);
            paint.setColor(0xff1476dc); c.drawCircle(a,b,13,paint);
        }
    }
}
