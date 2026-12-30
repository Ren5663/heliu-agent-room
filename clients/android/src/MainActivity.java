package dev.heliu.room;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.ClipData;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.RejectedExecutionException;
import org.json.JSONObject;

public final class MainActivity extends Activity implements Network.Callback {
    private static final String ORIGIN="https://appassets.androidplatform.net";
    private static final String PAGE=ORIGIN+"/index.html";
    private final ThreadPoolExecutor pool=new ThreadPoolExecutor(4,4,30,TimeUnit.SECONDS,new ArrayBlockingQueue<>(24));
    private static final int GET_FILES=32, SAVE=33;
    private Network network;
    private AndroidUpdates updates;
    private WebView view;
    private WebMessagePort port;
    private ValueCallback<Uri[]> chooser;
    private byte[] export;
    private boolean closed;
    private Scanner scanner;
    private String scanId;
    private static final int CAMERA=34;

    @Override @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        try {
            updates=new AndroidUpdates(this,pool);
            network=new Network(new HostBook(new SecretStore(getApplicationContext())),updates,new DraftStore(getApplicationContext()));
        }
        catch(Exception e){toast(UiText.choose("设备安全存储或内置证书不可用，无法启动", "Can’t start Heliu. Secure storage or a built-in certificate is unavailable."));finish();return;}

        WebView.setWebContentsDebuggingEnabled(false);
        FrameLayout root=new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(253,252,249));
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v,insets)->{
                Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(bars.left,bars.top,bars.right,bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        view=new WebView(this);
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings s=view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setDomStorageEnabled(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptCookie(false);
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req){
                return !req.isForMainFrame()||!PAGE.equals(req.getUrl().toString());
            }
            @Override public void onPageStarted(WebView w,String url,android.graphics.Bitmap icon){
                if(port!=null){port.close();port=null;}
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req){
                String url=req.getUrl().toString();
                if("GET".equals(req.getMethod())&&url.startsWith(ORIGIN+"/")){
                    String asset=url.substring(ORIGIN.length()+1);
                    if(asset.equals("index.html")||asset.equals("app.js")||asset.equals("app.css")||asset.equals("icon.svg")){
                        String mime=asset.endsWith(".js")?"application/javascript":asset.endsWith(".css")?"text/css":asset.endsWith(".svg")?"image/svg+xml":"text/html";
                        HashMap<String,String> headers=new HashMap<>();
                        headers.put("Content-Security-Policy",Profile.CSP);
                        headers.put("X-Content-Type-Options","nosniff");
                        headers.put("Cache-Control","no-store");
                        headers.put("Referrer-Policy","no-referrer");
                        try{return new WebResourceResponse(mime,"UTF-8",200,"OK",headers,getAssets().open(asset));}
                        catch(Exception ignored){}
                    }
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Denied",new HashMap<>(),new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView w,String url){
                if(closed||port!=null||!PAGE.equals(url)||!url.equals(w.getUrl()))return;
                WebMessagePort[] channel=w.createWebMessageChannel();
                port=channel[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
                    @Override public void onMessage(WebMessagePort p,WebMessage msg){
                        if(closed || p!=port || !PAGE.equals(view.getUrl()))return;
                        final String data=msg.getData();
                        if(data!=null&&data.length()<2048)try{
                            JSONObject pkt=new JSONObject(data);
                            UiText.select(pkt.optString("lang"));
                            if(network.canScan(pkt)){beginScan(pkt.getString("id"));return;}
                        }catch(Exception ignored){}
                        try{pool.execute(()->network.handle(data,new Network.Callback(){
                            public void complete(String id,int status,String text){
                                runOnUiThread(()->{if(port==p)MainActivity.this.complete(id,status,text);});
                            }
                            public void save(String path,byte[] bytes){
                                runOnUiThread(()->{if(port==p)MainActivity.this.save(path,bytes);});
                            }
                        }));}
                        catch(RejectedExecutionException e){toast(UiText.choose("请求较多，请稍后再试", "Too many requests. Try again shortly."));}
                    }
                });
                w.postWebMessage(new WebMessage("heliu-port-v1",new WebMessagePort[]{channel[1]}),Uri.parse(ORIGIN));
            }
        });
        view.setWebChromeClient(new WebChromeClient(){
            @Override public void onPermissionRequest(PermissionRequest req){req.deny();}
            @Override public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> cb,FileChooserParams params){
                if(!PAGE.equals(w.getUrl())||chooser!=null){cb.onReceiveValue(null);return true;}
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);
                chooser=cb;
                try{startActivityForResult(intent,GET_FILES);}
                catch(Exception e){chooser=null;cb.onReceiveValue(null);toast(UiText.choose("找不到文件选择器", "Can’t open the file picker."));}
                return true;
            }
        });
        root.addView(view,new FrameLayout.LayoutParams(-1,-1));
        setContentView(root);
        view.loadUrl(PAGE);
    }

    @Override public void complete(String id,int status,String text){
        runOnUiThread(()->{
            if(closed||port==null||!PAGE.equals(view.getUrl()))return;
            try{
                JSONObject msg=new JSONObject();
                msg.put("id",id);msg.put("status",status);msg.put("text",text);
                port.postMessage(new WebMessage(msg.toString()));
            }catch(Exception e){toast(UiText.choose("无法传递响应，请重新打开应用", "Couldn’t deliver the response. Reopen Heliu."));}
        });
    }

    @Override public void save(String path,byte[] bytes){
        runOnUiThread(()->{
            if(closed)return;
            if(export!=null){toast(UiText.choose("请先结束上一次保存", "Finish the previous save first."));return;}
            String kind=path.substring(path.indexOf("type=")+5).split("&")[0];
            String ext=kind.equals("report")?"md":kind.equals("json")?"json":kind.equals("patch")?"patch":"zip";
            String mime=ext.equals("zip")?"application/zip":ext.equals("json")?"application/json":"text/plain";
            Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime).putExtra(Intent.EXTRA_TITLE,"heliu-"+path.substring(6,14)+"-"+kind+"."+ext);
            export=bytes;
            try{startActivityForResult(intent,SAVE);}
            catch(Exception e){export=null;toast(UiText.choose("找不到文件保存器", "Can’t open the file saver."));}
        });
    }

    private boolean allowed(Uri uri){
        return uri!=null && "content".equals(uri.getScheme()) && !getPackageName().equals(uri.getAuthority())
            && !(getPackageName()+".updates").equals(uri.getAuthority());
    }

    @Override protected void onActivityResult(int req,int code,Intent data){
        super.onActivityResult(req,code,data);
        boolean ok=code==RESULT_OK&&data!=null;
        if(req==GET_FILES&&chooser!=null){
            ArrayList<Uri> list=new ArrayList<>();
            if(ok){
                ClipData clip=data.getClipData();
                if(clip!=null){
                    for(int i=0;i<clip.getItemCount()&&i<1800;i++){
                        Uri uri=clip.getItemAt(i).getUri();
                        if(allowed(uri))list.add(uri);
                    }
                }else if(allowed(data.getData()))list.add(data.getData());
            }
            chooser.onReceiveValue(list.isEmpty()?null:list.toArray(new Uri[0]));
            chooser=null;
        }
        if(req==SAVE&&export!=null){
            byte[] bytes=export;
            export=null;
            if(ok&&allowed(data.getData()))pool.execute(()->{
                try(OutputStream out=getContentResolver().openOutputStream(data.getData(),"wt")){
                    if(out==null)throw new IllegalStateException();
                    out.write(bytes);out.flush();
                    toast(UiText.choose("已保存文件", "File saved"));
                }catch(Exception e){toast(UiText.choose("保存失败，请重新选择位置", "Save failed. Choose a different location."));}
            });
        }
    }

    private void toast(String s){runOnUiThread(()->Toast.makeText(this,s,Toast.LENGTH_LONG).show());}

    private void beginScan(String id){
        if(scanId!=null){complete(id,409,"{}");return;}
        scanId=id;
        if(checkSelfPermission(android.Manifest.permission.CAMERA)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{android.Manifest.permission.CAMERA},CAMERA);
        else showScanner();
    }
    @Override public void onRequestPermissionsResult(int req,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(req,permissions,grants);
        if(req==CAMERA&&scanId!=null){
            if(grants.length>0&&grants[0]==android.content.pm.PackageManager.PERMISSION_GRANTED)showScanner();
            else finishScan(null);
        }
    }
    private void showScanner(){
        if(closed||isFinishing()){finishScan(null);return;}
        scanner=new Scanner(this,this::finishScan);
        scanner.show();
    }
    private void finishScan(String code){
        String id=scanId;
        scanId=null;
        scanner=null;
        if(id==null||closed)return;
        if(code==null)complete(id,400,UiText.choose("{\"error\":\"没有读取到配对码，可使用图片识别或粘贴。\"}", "{\"error\":\"No code detected. Use an image or paste the pairing code.\"}"));
        else complete(id,200,"{\"code\":"+JSONObject.quote(code)+"}");
    }
    @Override protected void onPause(){
        if(scanner!=null)scanner.cancel();
        super.onPause();
    }

    @Override public void onBackPressed(){
        if(view==null||closed||!PAGE.equals(view.getUrl())){finish();return;}
        view.evaluateJavascript("(()=>{const d=Array.from(document.querySelectorAll('dialog[open]')).pop();if(d){d.querySelector('header button').click();return true}const b=document.querySelector('.scrim,.dimmer');if(b){b.click();return true}if(document.querySelector('.chat-active,.results,.history')){document.querySelector('.mobile-nav button').click();return true}return false})()",
            used->{if("false".equals(used))moveTaskToBack(true);});
    }

    @Override protected void onDestroy(){
        closed=true;
        if(chooser!=null)chooser.onReceiveValue(null);
        if(port!=null)port.close();
        if(updates!=null)updates.stop();
        if(network!=null)network.stop();
        pool.shutdownNow();
        if(view!=null){
            if(view.getParent() instanceof android.view.ViewGroup)((android.view.ViewGroup)view.getParent()).removeView(view);
            view.stopLoading();view.destroy();
        }
        super.onDestroy();
    }
}
