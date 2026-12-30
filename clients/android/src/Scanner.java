package dev.heliu.room;

import android.app.Activity;
import android.app.Dialog;
import android.hardware.Camera;
import android.graphics.ImageFormat;
import android.graphics.Color;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** User-initiated, QR-only. Preview frames stay in memory and never enter the WebView. */
@SuppressWarnings("deprecation")
final class Scanner extends Dialog implements SurfaceHolder.Callback {
    interface Callback {void done(String value);}
    private final Activity activity;
    private final Callback callback;
    private final ExecutorService decoder=Executors.newSingleThreadExecutor();
    private final AtomicBoolean working=new AtomicBoolean(false);
    private long last;
    private boolean closed;
    private Camera camera;
    private int width,height;

    Scanner(Activity activity,Callback result){
        super(activity,android.R.style.Theme_Material_NoActionBar_Fullscreen);
        this.activity=activity;
        this.callback=result;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        LinearLayout root=new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.rgb(13,46,39));
        TextView title=new TextView(activity);
        title.setText(UiText.choose("扫描主机配对码\n对准电脑屏幕上的二维码", "Scan the pairing code\nPoint the camera at the code on your computer."));
        title.setTextColor(Color.WHITE);title.setTextSize(18);
        title.setGravity(Gravity.CENTER);
        title.setPadding(24,58,24,42);
        root.addView(title);
        SurfaceView view=new SurfaceView(activity);
        view.getHolder().addCallback(this);
        root.addView(view,new LinearLayout.LayoutParams(-1,0,1));
        Button cancel=new Button(activity);
        cancel.setText(UiText.choose("取消扫码", "Cancel"));
        cancel.setOnClickListener(v->finish(null));
        root.addView(cancel);
        setContentView(root);
        setOnCancelListener(d->finish(null));
        root.postDelayed(()->finish(null),90000);
    }

    public void surfaceCreated(SurfaceHolder holder){
        if(closed)return;
        try{
            Camera.CameraInfo info=new Camera.CameraInfo();
            int id=0;
            for(;id<Camera.getNumberOfCameras();id++){
                Camera.getCameraInfo(id,info);
                if(info.facing==Camera.CameraInfo.CAMERA_FACING_BACK)break;
            }
            if(id==Camera.getNumberOfCameras()){finish(null);return;}
            camera=Camera.open(id);
            Camera.Parameters p=camera.getParameters();
            p.setPreviewFormat(ImageFormat.NV21);
            if(p.getSupportedFocusModes().contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))
                p.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            Camera.Size best=null;
            for(Camera.Size s:p.getSupportedPreviewSizes()){
                if(s.width<=1280&&s.height<=960&&(best==null||s.width*s.height>best.width*best.height))best=s;
            }
            if(best!=null)p.setPreviewSize(best.width,best.height);
            camera.setParameters(p);
            Camera.Size size=camera.getParameters().getPreviewSize();
            width=size.width;height=size.height;
            int rotation=activity.getWindowManager().getDefaultDisplay().getRotation();
            int degrees=rotation==Surface.ROTATION_90?90:rotation==Surface.ROTATION_180?180:rotation==Surface.ROTATION_270?270:0;
            camera.setDisplayOrientation((info.orientation-degrees+360)%360);
            camera.setPreviewDisplay(holder);
            camera.setPreviewCallback((bytes,source)->{
                if(closed||bytes==null||SystemClock.elapsedRealtime()-last<180||!working.compareAndSet(false,true))return;
                last=SystemClock.elapsedRealtime();
                decoder.execute(()->{
                    try{
                        PlanarYUVLuminanceSource luma=new PlanarYUVLuminanceSource(bytes,width,height,0,0,width,height,false);
                        String code=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(luma))).getText();
                        if(code.matches("HL1-[A-Za-z0-9_-]{88}"))activity.runOnUiThread(()->finish(code));
                    }catch(Exception ignored){}finally{working.set(false);}
                });
            });
            camera.startPreview();
        }catch(Exception failure){finish(null);}
    }
    public void surfaceChanged(SurfaceHolder holder,int format,int w,int h){}
    public void surfaceDestroyed(SurfaceHolder holder){finish(null);}
    private void finish(String code){
        if(closed)return;
        closed=true;
        decoder.shutdownNow();
        if(camera!=null){
            try{camera.setPreviewCallback(null);camera.stopPreview();}catch(Exception ignored){}
            camera.release();camera=null;
        }
        if(isShowing())dismiss();
        callback.done(code);
    }
}
