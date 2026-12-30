package dev.heliu.room;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;
import java.io.File;
import java.io.FileInputStream;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Iterator;
import java.util.concurrent.Executor;
import org.json.JSONObject;

final class AndroidUpdates implements Network.Updates {
    private final Activity activity;
    private final Executor executor;
    private UpdateChannel.Offer release;
    private UpdateChannel transfer,check;
    private String state="idle",error;
    private volatile boolean closed;
    AndroidUpdates(Activity activity,Executor executor){this.activity=activity;this.executor=executor;}
    synchronized void stop(){
        closed=true;
        if(transfer!=null)transfer.cancel();
        if(check!=null)check.cancel();
    }
    private synchronized JSONObject status()throws Exception{
        JSONObject progress=new JSONObject().put("state",state).put("received",transfer==null?
                ("ready".equals(state)?release.size:0):transfer.received);
        if(release!=null)progress.put("version",release.version).put("file",UpdateChannel.APK);
        if(error!=null)progress.put("error",error);
        return new JSONObject().put("progress",progress).put("offer",release==null?null:release.info());
    }
    private JSONObject checkLatest()throws Exception{
        UpdateChannel operation;
        synchronized(this){
            if(closed||check!=null)throw new IllegalStateException();
            if(transfer!=null)return release.info();
            check=operation=new UpdateChannel();
        }
        try{
            UpdateChannel.Offer offer=operation.check();
            // Android can restart the app while the owner grants install access.
            // Never trust a cache hit until the live manifest AND the APK pass again.
            boolean cached=false;
            File file=UpdateProvider.path(activity,offer.sha);
            if(file.isFile()){
                if(UpdateChannel.newer(offer.version,Profile.VERSION)){
                    try{verifyPackage(file,offer);cached=true;}
                    catch(Exception invalid){file.delete();}
                }else file.delete();
            }
            synchronized(this){
                if(closed)throw new IllegalStateException();
                state=cached?"ready":"idle";
                error=null;
                release=offer;
                return offer.info().put("progress",status().getJSONObject("progress"));
            }
        }finally{synchronized(this){check=null;}}
    }
    public JSONObject run(JSONObject request)throws Exception{
        String action=request.getString("action");
        for(Iterator<String> it=request.keys();it.hasNext();)
            if(!Arrays.asList("action","version").contains(it.next()))throw new SecurityException();
        if(action.equals("check"))return checkLatest();
        synchronized(this){
            if(closed)throw new IllegalStateException();
            if(action.equals("status"))return status();
            if(action.equals("cancel")){
                if(transfer!=null){
                    state="cancelled";
                    transfer.cancel();
                }
                return status();
            }
            if(action.equals("page")&&!request.has("version")){
                launch(new Intent(Intent.ACTION_VIEW,Uri.parse(Profile.RELEASES+"/latest")));
                return new JSONObject();
            }
            if(release==null||!release.version.equals(request.getString("version")))throw new SecurityException();
            if(action.equals("page")){
                launch(new Intent(Intent.ACTION_VIEW,Uri.parse(Profile.RELEASES+"/tag/v"+release.version)));
                return new JSONObject();
            }
            if(check!=null||transfer!=null||!UpdateChannel.newer(release.version,Profile.VERSION))throw new SecurityException();
            if(action.equals("download")){
                UpdateChannel.Offer wanted=release;
                UpdateChannel task=transfer=new UpdateChannel();
                state="downloading";error=null;
                try{executor.execute(()->download(task,wanted));}
                catch(RuntimeException ex){transfer=null;state="idle";throw ex;}
                return status();
            }
            if(!action.equals("install")||!"ready".equals(state))throw new SecurityException();
            File file=UpdateProvider.path(activity,release.sha);
            try{verifyPackage(file,release);}
            catch(Exception ex){state="failed";error=UiText.choose("已下载的安装包不可用，请重新下载。", "This package is unavailable. Download it again.");file.delete();throw new SecurityException();}
            if(!activity.getPackageManager().canRequestPackageInstalls()){
                launch(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName())));
                return new JSONObject().put("permission",true);
            }
            Intent view=new Intent(Intent.ACTION_VIEW).setDataAndType(UpdateProvider.uri(activity,release.sha),UpdateProvider.MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            launch(view);
            return new JSONObject();
        }
    }
    private void launch(Intent intent){
        activity.runOnUiThread(()->{
            if(closed||activity.isFinishing()||!activity.hasWindowFocus())return;
            try{activity.startActivity(intent);}
            catch(RuntimeException unavailable){Toast.makeText(activity,UiText.choose("无法打开系统界面，请手动访问合流的 GitHub 发布页。", "Couldn’t open system settings. Visit Heliu Releases on GitHub."),Toast.LENGTH_LONG).show();}
        });
    }
    private void download(UpdateChannel task,UpdateChannel.Offer offer){
        File tmp=null;
        boolean success=false;
        try{
            tmp=File.createTempFile("fetch-",".apk",activity.getCacheDir());
            task.download(offer,tmp);
            verifyPackage(tmp,offer);
            synchronized(this){
                if(!closed&&"downloading".equals(state)){
                    File target=UpdateProvider.path(activity,offer.sha);
                    if(!tmp.renameTo(target))throw new java.io.IOException();
                    success=true;
                    File[] files=activity.getCacheDir().listFiles();
                    if(files!=null)for(File f:files)if(!target.equals(f)&&f.getName().matches("update-[a-f0-9]{64}\\.apk"))f.delete();
                }
            }
        }catch(Exception ex){
            synchronized(this){if(!"cancelled".equals(state))error=ex instanceof SecurityException?
                UiText.choose("安装包校验未通过。请使用与本机应用同一发布者签名的升级包。", "Verification failed. Use a package signed by the same publisher as the installed app."):UiText.choose("无法下载更新，请检查网络和存储空间。", "Download failed. Check your connection and available space.");}
        }finally{
            if(tmp!=null)tmp.delete();
            synchronized(this){
                transfer=null;
                if(!"cancelled".equals(state))state=success?"ready":"failed";
            }
        }
    }
    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info){
        if(Build.VERSION.SDK_INT>=28)return info.signingInfo.getApkContentsSigners();
        return info.signatures;
    }
    @SuppressWarnings("deprecation")
    private void verifyPackage(File file,UpdateChannel.Offer offer)throws Exception{
        if(!file.isFile()||file.length()!=offer.size)throw new SecurityException();
        MessageDigest sha=MessageDigest.getInstance("SHA-256");
        try(FileInputStream in=new FileInputStream(file)){
            byte[] buf=new byte[32768];int n;
            while((n=in.read(buf))!=-1)sha.update(buf,0,n);
        }
        offer.verifyBytes(file.length(),sha.digest());
        PackageManager pm=activity.getPackageManager();
        int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo here=pm.getPackageInfo(activity.getPackageName(),flags);
        PackageInfo next=pm.getPackageArchiveInfo(file.getAbsolutePath(),flags);
        if(next==null||!here.packageName.equals(next.packageName)||!offer.version.equals(next.versionName)
           ||(Build.VERSION.SDK_INT>=28?next.getLongVersionCode()<=here.getLongVersionCode():next.versionCode<=here.versionCode)
           ||signers(here)==null||signers(here).length!=1||!Arrays.equals(signers(here),signers(next)))throw new SecurityException();
    }
}
