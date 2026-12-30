package org.booknest.reader;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Shader;
import android.view.View;

/** Draw in physical display pixels; never resample the frozen page through WebView. */
public final class PageCurlOverlay extends View {
    private Bitmap page;
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
    private final int direction;
    private final boolean dark;
    private float progress=0,tilt=.18f;
    private boolean held=true;
    public PageCurlOverlay(Context context,Bitmap page,int direction,boolean dark){
        super(context);this.page=page;this.direction=direction;this.dark=dark;
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);setClickable(false);setFocusable(false);
    }
    public void update(float progress,float tilt,boolean held){this.progress=Math.max(0,Math.min(1,progress));this.tilt=Math.max(-.4f,Math.min(.4f,tilt));this.held=held;invalidate();}
    public float progress(){return progress;}
    public float tilt(){return tilt;}
    public void release(){page=null;invalidate();}
    private void source(Canvas canvas,float angle,float width,float height){
        canvas.save();canvas.rotate(-angle);
        if(direction<0){canvas.translate(width,0);canvas.scale(-1,1);}
        canvas.drawBitmap(page,0,0,paint);canvas.restore();
    }
    @Override protected void onDraw(Canvas canvas){
        super.onDraw(canvas);if(page==null)return;
        paint.setAlpha(255);paint.setShader(null);
        if(held||progress<=0){canvas.drawBitmap(page,0,0,paint);return;}
        if(progress>=1)return;
        float width=page.getWidth(),height=page.getHeight(),angle=(float)Math.toDegrees(tilt);
        float c=(float)Math.cos(tilt),s=(float)Math.sin(tilt);
        float lo=Math.min(0,Math.min(width*c,Math.min(height*s,width*c+height*s)));
        float hi=Math.max(0,Math.max(width*c,Math.max(height*s,width*c+height*s)));
        float radius=width*.075f,fold=hi-progress*(hi-lo+(float)Math.PI*radius),vmin=-width-height,vheight=2*(width+height);
        canvas.save();if(direction<0){canvas.translate(width,0);canvas.scale(-1,1);}canvas.rotate(angle);
        canvas.save();canvas.clipRect(lo-1,vmin,Math.max(lo-1,fold+1),vmin+vheight);source(canvas,angle,width,height);canvas.restore();
        paint.setShader(new LinearGradient(fold-radius*.6f,0,fold+radius,0,new int[]{0x00000000,dark?0x88000000:0x55000000,0x00000000},new float[]{0,.45f,1},Shader.TileMode.CLAMP));
        canvas.drawRect(fold-radius*.6f,vmin,fold+radius,vmin+vheight,paint);paint.setShader(null);
        float step=Math.max(2,width/400);
        for(float u=Math.max(lo,fold);u<hi;u+=step){
            float a=Math.min((float)Math.PI,(u-fold)/radius),derivative=(float)Math.cos(a);
            float x=fold+radius*(float)Math.sin(a)-Math.max(0,u-fold-(float)Math.PI*radius);
            float span=Math.max(.85f,Math.abs(derivative)*step+.65f),left=derivative<0?x-span:x;
            float top=-s*u/c,bottom=(height-s*u)/c;
            if(Math.abs(s)>.001){float v1=(c*u-width)/s,v2=c*u/s;top=Math.max(top,Math.min(v1,v2));bottom=Math.min(bottom,Math.max(v1,v2));}
            if(bottom<=top)continue;
            canvas.save();canvas.clipRect(left,top,left+span,bottom);
            if(a>Math.PI/2){paint.setColor(dark?0xff151515:0xfff4f1e9);canvas.drawRect(left,top,left+span,bottom,paint);paint.setAlpha(dark?31:23);}
            canvas.translate(x,0);canvas.scale(Math.abs(derivative)<.03f?.03f:derivative,1);canvas.translate(-u,0);source(canvas,angle,width,height);canvas.restore();
            paint.setColor(((int)(.22*Math.sin(a)*255))<<24);canvas.drawRect(left,top,left+span,bottom,paint);paint.setAlpha(255);
        }
        canvas.restore();
    }
}
