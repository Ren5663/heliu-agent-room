package dev.heliu.room;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.security.MessageDigest;
import java.util.UUID;
import java.util.Map;
import java.util.Hashtable;
import org.json.JSONObject;
import com.google.zxing.*;
import com.google.zxing.common.*;
import com.google.zxing.qrcode.*;

public final class AndroidCheck implements Network.Callback {
    private static final class Memory implements HostBook.Storage {
        String text="";
        boolean fail;
        public String load(){return text;}
        public void save(String data) throws Exception{if(fail)throw new Exception();text=data;}
    }
    private static void check(boolean test){if(!test)throw new AssertionError();}
    private static String read(String file)throws Exception{return new String(Files.readAllBytes(Paths.get(file)),"UTF-8");}
    private int i,status;
    private String scope="",text="";
    private Network network;
    private void send(String path,JSONObject body,int expected) throws Exception {
        text="";status=0;
        network.handle(new JSONObject().put("id",String.valueOf(++i)).put("scope",scope)
            .put("lang","zh").put("key",UUID.randomUUID().toString().replace("-","")).put("path",path)
            .put("body",body==null?"":body.toString()).toString(),this);
        if(status!=expected)throw new AssertionError(path+" returned "+status+", expected "+expected);
    }
    public void complete(String id,int status,String data){this.text=data;this.status=status;}
    public void save(String name,byte[] data){throw new AssertionError();}
    private JSONObject directory() throws Exception {
        send("local/hosts",null,200);
        JSONObject o=new JSONObject(text);
        scope=o.getString("scope");
        return o;
    }
    private static void qrTest(String code)throws Exception{
        BitMatrix matrix=new QRCodeWriter().encode(code,BarcodeFormat.QR_CODE,410,410);
        int w=matrix.getWidth();
        byte[] frame=new byte[w*w];
        for(int y=0;y<w;y++)for(int x=0;x<w;x++)frame[y*w+x]=(byte)(matrix.get(x,y)?0:255);
        PlanarYUVLuminanceSource image=new PlanarYUVLuminanceSource(frame,w,w,0,0,w,w,false);
        check(new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(image))).getText().equals(code));
    }
    private void suite(String[] argv) throws Exception{
        java.nio.file.Path temp=Paths.get(argv[0]).getParent();
        byte[] release=Files.readAllBytes(temp.resolve("release.json"));
        String pub=java.util.Base64.getEncoder().encodeToString(Files.readAllBytes(temp.resolve("release.pub")));
        UpdateChannel.Offer found=UpdateChannel.verify(release,pub);
        check(found.version.equals("27.10.1")&&found.notes.length()==1&&found.size>0);
        check(found.notesEn.getString(0).equals("Sample release"));
        byte[] sample=Files.readAllBytes(temp.resolve("release.sample"));
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        byte[] valid=hash.digest(sample);
        check(!found.sha.equals(Peer.hex(valid))); // Covers upper/lower case representation.
        found.verifyBytes(sample.length,valid);
        try{found.verifyBytes(sample.length-1,valid);throw new AssertionError();}catch(SecurityException expected){}
        sample[0]^=1;
        try{found.verifyBytes(sample.length,hash.digest(sample));throw new AssertionError();}catch(SecurityException expected){}
        try{UpdateChannel.verify(release,Profile.UPDATE_KEY);throw new AssertionError();}catch(SecurityException expected){}
        check(UpdateChannel.newer("2.10.1","2.9.10")&&!UpdateChannel.newer("01.1.1","1.1.1"));
        String tag=Profile.RELEASES+"/download/v1.3.0/"+Profile.MANIFEST;
        check(UpdateChannel.redirect(new java.net.URL(tag),Profile.MANIFEST,0));
        check(!UpdateChannel.redirect(new java.net.URL(tag.replace("github.com","github.com.example")),Profile.MANIFEST,0));
        check(!UpdateChannel.redirect(new java.net.URL(tag.replace("/v1.3.0","/v1.3.0-beta")),Profile.MANIFEST,0));
        check(!UpdateChannel.redirect(new java.net.URL("https://127.0.0.1/test"),Profile.MANIFEST,1));
        check(UpdateChannel.redirect(new java.net.URL("https://release-assets.githubusercontent.com/github-production-release-asset/1/a"),Profile.MANIFEST,1));
        network=new Network(new HostBook(new Memory()),request->found.info());
        check(directory().getBoolean("updates"));
        send("local/update",new JSONObject().put("action","check"),200);
        check(new JSONObject(text).getString("version").equals("27.10.1"));
        scope=UUID.randomUUID().toString();
        send("local/update",new JSONObject().put("action","check"),400);
        network.stop();
        System.out.println("Android signed updates, redirect policy, isolated scope and version selection passed");
        JSONObject v=new JSONObject(read(argv[0]));
        String code=v.getString("first");
        qrTest(code);
        Peer a=Peer.pair(code);
        check(a.secret.equals(v.getString("a"))&&a.pin.equals(v.getString("pin"))&&a.port==47831);
        Peer b=Peer.pair(v.getString("second"));
        for(String name:Arrays.asList("corrupt","publicHost","expired")){
            try{Peer.pair(v.getString(name));throw new AssertionError();}catch(IllegalArgumentException expected){}
        }
        Memory m=new Memory();
        m.text=a.credential(v.getString("key1"));
        HostBook book=new HostBook(m);
        check(book.selected().peer.secret.equals(v.getString("key1")));
        String first=book.selected().id;
        book.refresh(book.selected(),new JSONObject().put("deviceExpires",2100000000000L).put("viewer",false));
        book=new HostBook(m);
        check(!book.selected().viewer&&book.selected().id.equals(first));
        book.pair(b,"开发 VPS",new JSONObject().put("key",v.getString("key2")).put("expires",2100000000000L).put("viewer",true));
        check(book.selected().viewer);
        m.fail=true;
        try{book.select(first);throw new AssertionError();}catch(Exception expected){}
        check(book.selected().viewer);
        m.fail=false;
        final int[] draftOps={0};
        network=new Network(book,null,(entry,input)->{
            check(input.getString("action").equals("clear")||entry.id.equals(first));
            draftOps[0]++;
            return new JSONObject().put("text","[]");
        });
        check(directory().getJSONArray("hosts").length()==2);
        check(!text.contains(v.getString("key1"))&&!text.contains(v.getString("key2")));
        String second=book.selected().id;
        JSONObject readDraft=new JSONObject().put("action","read");
        send("local/drafts",readDraft,403);
        check(draftOps[0]==0);
        send("local/select",new JSONObject().put("id",first),200);
        send("local/drafts",readDraft,409);
        send("rooms",new JSONObject(),409);
        send("assistant",new JSONObject().put("text","过期主机"),409);
        check(directory().getString("active").equals(first));
        send("local/drafts",readDraft,200);
        check(draftOps[0]==1&&new JSONObject(text).getString("text").equals("[]"));
        send("local/rename",new JSONObject().put("id",first).put("name","工作 Mac"),200);
        send("local/forget",new JSONObject().put("id",second),200);
        check(draftOps[0]==2);
        check(new HostBook(m).selected().name.equals("工作 Mac"));
        for(String p:Arrays.asList("devices","link","local/share","local/cli","stop","../info","https://invalid","local/stop"))send(p,new JSONObject(),400);
        for(String path:Arrays.asList("assistant?after=-1","assistant?before=2&after=1","assistant?after=1234567890123456","assistant/other")){
            send(path,null,400);
            send(path,new JSONObject(),400);
        }
        send("assistant?before=15",new JSONObject(),400);
        network.stop();
        System.out.println("Android JVM · QR, negative vectors, old credential migration, switching, stale writes, storage failure, revoke policy passed");
        if(argv.length>1){
            JSONObject data=new JSONObject(read(argv[1]));
            Memory storage=new Memory();
            Network n=new Network(new HostBook(storage));
            network=n;
            directory();
            send("session",new JSONObject().put("ticket",data.getString("wrongPin")),503);
            if(argv.length==3){
                storage.fail=true;
                send("session",new JSONObject().put("ticket",data.getString("invite")),503);
                check(directory().getJSONArray("hosts").length()==0);
                n.stop();
                System.out.println("Android transport · failed persistence retires the uncommitted grant");
                return;
            }
            send("session",new JSONObject().put("ticket",data.getString("invite")).put("alias","私有桌面"),200);
            String host=directory().getString("active");
            check(!host.isEmpty()&&!text.contains("\"secret\""));
            send("info",null,200);check(new JSONObject(text).getBoolean("viewer"));
            send("rooms",new JSONObject(),403);
            send("rooms",null,200);
            for(String path:Arrays.asList("assistant","assistant?before=15","assistant?after=3"))send(path,null,403);
            send("assistant",new JSONObject().put("text","只读"),403);
            send("local/forget",new JSONObject().put("id",host).put("revoke",true),200);
            check(directory().getJSONArray("hosts").length()==0);
            n.stop();
            System.out.println("Android transport · HTTPS pin, read-only desktop host, list, write denial and logout passed");
        }
    }
    public static void main(String[] argv)throws Exception{
        UiText.select("en");
        check(UiText.header("en").equals("en-US") && UiText.choose("中文", "English").equals("English"));
        UiText.select("zh");
        check(UiText.header("en\nHost: test").equals("zh-CN") && UiText.choose("中文", "English").equals("中文"));
        new AndroidCheck().suite(argv);
    }
}
