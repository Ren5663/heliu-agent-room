package dev.heliu.room;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.graphics.Insets;
import android.os.Build;
import android.view.DisplayCutout;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;

import org.json.JSONObject;

/**
 * Keep the whole display in the WebView. Fixed overlays and ::backdrop now
 * cover the same pixels as the system bars, including during a finger drag.
 * Only the keyboard shortens the WebView. Insets sent here are physical pixels.
 */
final class WindowFrame {
    private final Window window;
    private final View root;
    private final boolean upgraded;
    private WebMessagePort channel;
    private int left,top,right,bottom;
    private String last="";
    private boolean night;

    @SuppressWarnings("deprecation")
    WindowFrame(Activity activity,View root){
        this.root=root;
        window=activity.getWindow();
        boolean existing=true;
        try {
            PackageInfo app=activity.getPackageManager().getPackageInfo(activity.getPackageName(),0);
            existing=app.firstInstallTime!=app.lastUpdateTime;
        } catch(Exception ignored) {}
        upgraded=existing;
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        if(Build.VERSION.SDK_INT>=30)window.setDecorFitsSystemWindows(false);
        if(Build.VERSION.SDK_INT>=28){
            WindowManager.LayoutParams p=window.getAttributes();
            p.layoutInDisplayCutoutMode=WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(p);
        }
        if(Build.VERSION.SDK_INT>=29){
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        appearance(false);
        root.setOnApplyWindowInsetsListener((v,insets)->{
            int ime;
            if(Build.VERSION.SDK_INT>=30){
                Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                left=bars.left;top=bars.top;right=bars.right;bottom=bars.bottom;
                ime=insets.getInsets(WindowInsets.Type.ime()).bottom;
            }else{
                left=insets.getSystemWindowInsetLeft();
                top=insets.getSystemWindowInsetTop();
                right=insets.getSystemWindowInsetRight();
                bottom=insets.getSystemWindowInsetBottom();
                ime=bottom>insets.getStableInsetBottom()?bottom:0;
                if(Build.VERSION.SDK_INT>=28){
                    DisplayCutout cutout=insets.getDisplayCutout();
                    if(cutout!=null){
                        top=Math.max(top,cutout.getSafeInsetTop());
                        left=Math.max(left,cutout.getSafeInsetLeft());
                        right=Math.max(right,cutout.getSafeInsetRight());
                        bottom=Math.max(bottom,cutout.getSafeInsetBottom());
                    }
                }
            }
            // Exclude the navigation bar exactly once when the IME overlaps it.
            if(ime>0)bottom=Math.max(0,bottom-ime);
            if(v.getPaddingBottom()!=ime)v.setPadding(0,0,0,ime);
            publish();
            return Build.VERSION.SDK_INT>=30 ? WindowInsets.CONSUMED : insets.consumeSystemWindowInsets();
        });
    }

    @SuppressWarnings("deprecation")
    private void appearance(boolean dark){
        night=dark;
        root.setBackgroundColor(dark?Color.rgb(16,23,36):Color.rgb(245,248,252));
        if(Build.VERSION.SDK_INT>=30){
            // PhoneWindow does not allocate its DecorView until content is
            // installed. During onCreate the view may still be detached.
            // The theme supplies the initial icons, then attach() refreshes them.
            WindowInsetsController controller=root.getWindowInsetsController();
            int light=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                |WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if(controller!=null)controller.setSystemBarsAppearance(dark?0:light,light);
        }else{
            int layout=View.SYSTEM_UI_FLAG_LAYOUT_STABLE|View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                |View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN;
            int light=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            window.getDecorView().setSystemUiVisibility(layout|(dark?0:light));
        }
    }

    // Two literal messages. No JS interfaces, CSS strings or arbitrary colors.
    boolean handle(String message){
        if("bars:dark".equals(message))appearance(true);
        else if("bars:light".equals(message))appearance(false);
        else return false;
        return true;
    }

    void attach(WebMessagePort port){
        last="";
        channel=port;
        if(port!=null)refresh();
    }

    void refresh(){
        appearance(night);
        root.requestApplyInsets();
        publish();
    }

    private void publish(){
        if(channel==null)return;
        try {
            String data=new JSONObject().put("type","frame")
                .put("left",left).put("top",top).put("right",right).put("bottom",bottom)
                .put("upgraded",upgraded).put("reduceMotion",!ValueAnimator.areAnimatorsEnabled()).toString();
            if(last.equals(data))return;
            channel.postMessage(new WebMessage(data));
            last=data;
        }catch(org.json.JSONException | IllegalStateException ignored){}
    }
}
