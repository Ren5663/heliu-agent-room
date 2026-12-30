package dev.heliu.room;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/** Isolated, fixed public update channel. No host directory, credentials or caller supplied URL. */
final class UpdateChannel {
    static final String APK="Heliu-Android.apk";
    private static final int LIMIT=32768;
    static final class Offer {
        final String version,sha;
        final int size;
        final JSONArray notes,notesEn;
        Offer(JSONObject release)throws Exception{
            require(Profile.PROJECT.equals(release.get("project"))&&Integer.valueOf(1).equals(release.get("schema")));
            version=release.getString("version");
            require(version.matches(Profile.VERSION_PATTERN));
            notes=checkedNotes(release.getJSONArray("notes"));
            notesEn=release.has("notesEn")?checkedNotes(release.getJSONArray("notesEn")):null;
            JSONObject file=release.getJSONObject("files").getJSONObject(APK);
            require(file.length()==2&&file.get("size") instanceof Integer);
            size=file.getInt("size");sha=file.getString("sha256");
            require(size>0&&size<=512*1024*1024&&sha.matches("[a-f0-9]{64}"));
        }
        private static JSONArray checkedNotes(JSONArray notes)throws Exception{
            require(notes.length()>0&&notes.length()<=8);
            for(int i=0;i<notes.length();i++){
                require(notes.get(i) instanceof String);
                String note=notes.getString(i);
                require(note.length()>0&&note.length()<=200&&!note.matches("(?s).*[\\x00-\\x1f\\x7f\\u202a-\\u202e\\u2066-\\u2069].*"));
            }
            return notes;
        }
        void verifyBytes(long bytes,byte[] digest){
            // Certificate pins use uppercase hex. The release manifest requires lowercase.
            require(bytes==size&&sha.equals(Peer.hex(digest).toLowerCase(Locale.ROOT)));
        }
        JSONObject info()throws Exception{
            return new JSONObject().put("version",version).put("file",APK).put("size",size).put("notes",notes).put("notesEn",notesEn).put("sha256",sha);
        }
    }
    private static void require(boolean ok){if(!ok)throw new SecurityException();}
    static boolean newer(String version,String base){
        if(!version.matches(Profile.VERSION_PATTERN)||!base.matches(Profile.VERSION_PATTERN))return false;
        String[] a=version.split("\\."),b=base.split("\\.");
        for(int i=0;i<3;i++){
            int diff=Integer.parseInt(a[i])-Integer.parseInt(b[i]);
            if(diff!=0)return diff>0;
        }
        return false;
    }
    private static byte[] bytes(String s){
        byte[] b=Base64.getDecoder().decode(s);
        require(Base64.getEncoder().encodeToString(b).equals(s));
        return b;
    }
    static Offer verify(byte[] data,String key)throws Exception{
        require(data.length>0&&data.length<=LIMIT);
        JSONObject envelope=new JSONObject(new String(data,StandardCharsets.UTF_8));
        byte[] payload=bytes(envelope.getString("payload"));
        Signature check=Signature.getInstance("SHA256withECDSA");
        check.initVerify(KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(bytes(key))));
        check.update(payload);
        require(check.verify(bytes(envelope.getString("signature"))));
        return new Offer(new JSONObject(new String(payload,StandardCharsets.UTF_8)));
    }
    static boolean redirect(URL url,String file,int step){
        if(!"https".equals(url.getProtocol())||url.getPort()!=-1||url.getUserInfo()!=null||url.getRef()!=null)return false;
        if("github.com".equals(url.getHost())){
            String prefix="/"+Profile.PROJECT+"/releases/download/v";
            String path=url.getPath();
            int end=path.lastIndexOf('/');
            return step==0&&Profile.MANIFEST.equals(file)&&url.getQuery()==null&&path.startsWith(prefix)&&end>prefix.length()
                &&path.substring(prefix.length(),end).matches(Profile.VERSION_PATTERN)&&path.substring(end+1).equals(file);
        }
        return step<2&&Arrays.asList("release-assets.githubusercontent.com","objects.githubusercontent.com").contains(url.getHost())&&
            url.getPath().matches("/github-production-release-asset[/-].+");
    }
    private volatile HttpsURLConnection active;
    private volatile boolean cancelled;
    volatile int received;
    void cancel(){cancelled=true;HttpsURLConnection c=active;if(c!=null)c.disconnect();}
    private String read(String file,String version,int limit,OutputStream out,MessageDigest digest)throws Exception{
        URL url=new URL(Profile.RELEASES+(version==null?"/latest/download/":"/download/v"+version+"/")+file);
        received=0;
        long deadline=System.nanoTime()+(version==null?18L:900L)*1000000000L;
        String tag=null;
        for(int step=0;step<=2;step++){
            require(!cancelled&&System.nanoTime()<deadline);
            HttpsURLConnection c=(HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
            active=c;
            try{
                c.setInstanceFollowRedirects(false);
                c.setUseCaches(false);
                c.setConnectTimeout(8000);c.setReadTimeout(version==null?10000:25000);
                c.setRequestProperty("User-Agent","Heliu-Updater");
                c.setRequestProperty("Accept","application/octet-stream");
                c.setRequestProperty("Accept-Encoding","identity");
                if(cancelled)throw new java.io.IOException();
                int code=c.getResponseCode();
                if(code==301||code==302||code==303||code==307||code==308){
                    URL next=new URL(url,c.getHeaderField("Location"));
                    require("github.com".equals(url.getHost())&&redirect(next,file,step));
                    if("github.com".equals(next.getHost())){
                        String path=next.getPath();
                        tag=path.substring(path.lastIndexOf("/v")+2,path.lastIndexOf('/'));
                    }
                    url=next;continue;
                }
                if(code!=200)throw new java.io.IOException();
                require(c.getContentLengthLong()<=limit);
                try(InputStream input=c.getInputStream()){
                    byte[] buf=new byte[32768];
                    int n;
                    while((n=input.read(buf))!=-1){
                        if(cancelled||System.nanoTime()>deadline)throw new java.io.IOException();
                        require(n<=limit-received);
                        out.write(buf,0,n);
                        if(digest!=null)digest.update(buf,0,n);
                        received+=n;
                    }
                }
                return tag;
            }finally{active=null;c.disconnect();}
        }
        throw new java.io.IOException();
    }
    Offer check()throws Exception{
        ByteArrayOutputStream data=new ByteArrayOutputStream();
        String tag=read(Profile.MANIFEST,null,LIMIT,data,null);
        Offer offer=verify(data.toByteArray(),Profile.UPDATE_KEY);
        require(tag==null||offer.version.equals(tag));
        return offer;
    }
    void download(Offer offer,File target)throws Exception{
        require(newer(offer.version,Profile.VERSION));
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        try(FileOutputStream out=new FileOutputStream(target)){
            read(APK,offer.version,offer.size,out,hash);
            out.getFD().sync();
        }
        require(!cancelled);
        offer.verifyBytes(received,hash.digest());
    }
}
