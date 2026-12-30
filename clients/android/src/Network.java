package dev.heliu.room;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.net.Proxy;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

final class Network {
    private final HostBook book;
    private boolean switching;
    private int writes;
    private SSLSocketFactory factory;
    private String cacheKey="";
    private final ConcurrentHashMap<String,HttpsURLConnection> open = new ConcurrentHashMap<>();
    private volatile boolean stopped;

    interface Callback {
        void complete(String id, int status, String text);
        void save(String path, byte[] data);
    }

    interface Updates { JSONObject run(JSONObject input)throws Exception; }
    interface Drafts { JSONObject run(HostBook.Entry host,JSONObject input)throws Exception; }
    private final Updates updates;
    private final Drafts drafts;
    Network(HostBook source) {this(source,null,null);}
    Network(HostBook source,Updates channel) {this(source,channel,null);}
    Network(HostBook source,Updates channel,Drafts locker) { book=source;updates=channel;drafts=locker; }
    private void clearDrafts(HostBook.Entry previous){
        if(previous!=null&&drafts!=null){
            try{drafts.run(previous,new JSONObject().put("action","clear"));}
            catch(Exception ignored){/* Revocation takes priority over cache cleanup. */}
        }
    }
    private void disconnectOthers(String keep){
        for(String id:open.keySet())if(!id.equals(keep)){
            HttpsURLConnection c=open.get(id);
            if(c!=null)c.disconnect();
        }
    }
    private synchronized SSLSocketFactory factory(Peer peer) throws Exception {
        String name=peer.endpoint()+peer.pin;
        if(name.equals(cacheKey)&&factory!=null)return factory;
        X509TrustManager pin=new X509TrustManager() {
            @Override public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            @Override public void checkClientTrusted(X509Certificate[] chain,String type) throws CertificateException { throw new CertificateException(); }
            @Override public void checkServerTrusted(X509Certificate[] chain,String type) throws CertificateException {
                try{
                    if(chain==null||chain.length!=1)throw new CertificateException("wrong chain");
                    X509Certificate leaf=chain[0];
                    String digest=Peer.hex(MessageDigest.getInstance("SHA-256").digest(leaf.getEncoded()));
                    if(!peer.pin.equals(digest))throw new CertificateException("wrong identity");
                    leaf.checkValidity();
                    leaf.verify(leaf.getPublicKey());
                    boolean matches=false;
                    for(List<?> san:leaf.getSubjectAlternativeNames()){
                        if(Integer.valueOf(7).equals(san.get(0))&&peer.host.equals(san.get(1)))matches=true;
                    }
                    if(!matches||leaf.getBasicConstraints()!=-1||!leaf.getExtendedKeyUsage().contains("1.3.6.1.5.5.7.3.1"))throw new CertificateException("not a server leaf");
                    KeyStore ks=KeyStore.getInstance(KeyStore.getDefaultType());
                    ks.load(null);
                    ks.setCertificateEntry("heliu",leaf);
                    TrustManagerFactory tm=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
                    tm.init(ks);
                    ((X509TrustManager)tm.getTrustManagers()[0]).checkServerTrusted(chain,type);
                }catch(Exception e){throw new CertificateException("untrusted server",e);}
            }
        };
        SSLContext tls=SSLContext.getInstance("TLS");
        tls.init(null,new TrustManager[]{pin},null);
        factory=tls.getSocketFactory();
        cacheKey=name;
        return factory;
    }

    boolean canScan(JSONObject pkt){
        return "local/scan".equals(pkt.optString("path"))&&pkt.optString("id").matches("[0-9]{1,15}")&&
            pkt.optString("key").matches("[a-f0-9]{32}")&&book.current(pkt.optString("scope"))&&!stopped;
    }
    void stop() {
        stopped=true;
        for(HttpsURLConnection c:open.values())c.disconnect();
    }

    private static byte[] read(InputStream stream,int max) throws Exception {
        if(stream==null)return new byte[0];
        try (InputStream in=stream; ByteArrayOutputStream data=new ByteArrayOutputStream()) {
            byte[] buf=new byte[32768];
            int n;
            while((n=in.read(buf))!=-1){
                if(n>max-data.size())throw new IllegalArgumentException();
                data.write(buf,0,n);
            }
            return data.toByteArray();
        }
    }

    void handle(String text,Callback cb) {
        if(stopped || text==null || text.length()>24*1024*1024)return;
        String id="", path="", scope="";
        HttpsURLConnection connection=null;
        Peer retirement=null;
        boolean changing=false,writing=false;
        try {
            JSONObject req=new JSONObject(text);
            id=req.getString("id");
            if(!id.matches("[0-9]{1,15}"))return;
            path=req.getString("path");
            String body=req.getString("body");
            String key=req.getString("key");
            scope=req.getString("scope");
            boolean post=!body.isEmpty();
            boolean admin=post&&path.matches("(?:local/(?:select|rename|forget)|session|logout)");
            boolean directory=!post&&path.equals("local/hosts");
            boolean draft=post&&path.equals("local/drafts")&&drafts!=null&&body.length()<=5*1024*1024;
            if(updates!=null&&post&&path.equals("local/update")&&body.length()<=512&&key.matches("[a-f0-9]{32}")&&book.current(scope)){
                try{
                    JSONObject response=updates.run(new JSONObject(body));
                    if(!stopped&&book.current(scope))cb.complete(id,200,response.toString());
                    else cb.complete(id,409,"{}");
                }catch(SecurityException invalid){
                    cb.complete(id,400,UiText.choose("{\"error\":\"更新签名、应用身份或版本校验失败，已停止更新。\"}", "{\"error\":\"Update stopped. Couldn’t verify the signature, app identity or version.\"}"));
                }catch(Exception unavailable){
                    cb.complete(id,503,UiText.choose("{\"error\":\"无法从 GitHub 获取更新，请检查网络后重试。\"}", "{\"error\":\"Couldn’t reach GitHub. Check your connection and try again.\"}"));
                }
                return;
            }
            if(path.length()>220||scope.length()>64||!key.matches("[a-f0-9]{32}")||
                (admin&&body.length()>2048)||(!admin&&!directory&&!draft&&!path.matches(post?Profile.POST:Profile.GET)))
                throw new SecurityException();
            if(directory){cb.complete(id,200,new JSONObject(book.publicInfo()).put("updates",updates!=null).toString());return;}
            synchronized(this){
                if(!book.current(scope)||switching||admin&&writes!=0){
                    cb.complete(id,409,UiText.choose("{\"error\":\"连接已切换或正在提交其他操作，请重试。\"}", "{\"error\":\"The connection changed or another action is in progress. Try again.\"}"));return;
                }
                if(admin){changing=true;switching=true;}
                if(post||path.contains("/download?")){writing=true;writes++;}
            }
            JSONObject input=admin?new JSONObject(body):null;
            HostBook.Entry selected=book.selected();
            if(draft){
                if(selected==null||selected.viewer||selected.expires<=System.currentTimeMillis()){
                    cb.complete(id,403,"{}");return;
                }
                try{
                    JSONObject value=drafts.run(selected,new JSONObject(body));
                    if(!stopped&&book.current(scope)&&selected==book.selected())cb.complete(id,200,value.toString());
                    else cb.complete(id,409,"{}");
                }catch(Exception e){cb.complete(id,503,UiText.choose("{\"error\":\"无法保存或读取本机的加密草稿。\"}", "{\"error\":\"Couldn’t read or save encrypted drafts on this device.\"}"));}
                return;
            }
            if(path.equals("local/select")){
                book.select(input.getString("id"));
                disconnectOthers(id);
                cb.complete(id,200,"{}");
                return;
            }
            if(path.equals("local/rename")){
                book.rename(input.getString("id"),input.getString("name"));
                cb.complete(id,200,"{}");return;
            }
            if(path.equals("local/forget")){
                selected=book.find(input.getString("id"));
                if(selected==null)throw new IllegalArgumentException();
                if(!input.optBoolean("revoke",false)){
                    book.forget(selected);
                clearDrafts(selected);
                    if(!book.current(scope))disconnectOthers(id);
                    cb.complete(id,200,"{}");return;
                }
                path="logout";
                body="{}";
            }
            boolean pairing=path.equals("session");
            if(!pairing&&selected==null){cb.complete(id,401,"{}");return;}
            Peer peer;
            String alias=pairing?input.optString("alias","").trim():"";
            if(pairing){
                try{peer=Peer.pair(input.getString("ticket"));}
                catch(Exception e){cb.complete(id,400,UiText.choose("{\"error\":\"配对码无效或过期，请核对设备时间并重新生成。\"}", "{\"error\":\"The pairing code is invalid or expired. Check the device clock and generate a new code.\"}"));return;}
                if(!book.canPair(peer,alias)){
                    cb.complete(id,409,UiText.choose("{\"error\":\"最多保存 12 台主机，请先移除不用的连接。\"}", "{\"error\":\"You can save up to 12 hosts. Remove an unused connection first.\"}"));return;
                }
                body=new JSONObject().put("ticket",peer.secret).put("name",UiText.choose("Android 客户端", "Android app")).put("persist",true).toString();
            }else peer=selected.peer;
            URL url=new URL(peer.endpoint()+path);
            if(!peer.host.equals(url.getHost())||peer.port!=url.getPort()||!"https".equals(url.getProtocol())||path.startsWith("local/"))
                throw new SecurityException();
            connection=(HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
            open.put(id,connection);
            if(!book.current(scope)||stopped)return;
            connection.setSSLSocketFactory(factory(peer));
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(8500);
            connection.setReadTimeout(32000);
            connection.setRequestProperty("X-Heliu-Client","1");
            connection.setRequestProperty("Accept-Language",UiText.header(req.optString("lang")));
            connection.setRequestProperty("Cache-Control","no-store");
            connection.setRequestProperty("Connection","close");
            if(!pairing)connection.setRequestProperty("Authorization","Bearer "+peer.secret);
            if(post){
                byte[] data=body.getBytes(StandardCharsets.UTF_8);
                if(data.length>(pairing?2048:20*1024*1024))throw new IllegalArgumentException();
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(data.length);
                connection.setRequestProperty("Content-Type","application/json");
                connection.setRequestProperty("Idempotency-Key",key);
                try(OutputStream out=connection.getOutputStream()){out.write(data);}
            }
            int status=connection.getResponseCode();
            if(status<200||status>=300&&status<400||status>599)throw new SecurityException();
            byte[] response=read(status>=400?connection.getErrorStream():connection.getInputStream(),pairing?4096:28*1024*1024);
            if(status==200&&pairing){
                JSONObject result=new JSONObject(new String(response,StandardCharsets.UTF_8));
                retirement=Peer.stored(peer.credential(result.getString("key")));
            }
            if(stopped)return;
            if(!book.current(scope)){cb.complete(id,409,"{}");return;}
            if(status==200&&pairing){
                HostBook.Entry old=book.previous(peer);
                try{book.pair(peer,alias,new JSONObject(new String(response,StandardCharsets.UTF_8)));}
                catch(Exception e){
                    cb.complete(id,503,UiText.choose("{\"error\":\"Android 密钥库保存失败，请在主机上撤销刚创建的设备，再重新配对。\"}", "{\"error\":\"Android Keystore couldn’t save this device. Revoke it on the host, then pair again.\"}"));
                    return;
                }
                clearDrafts(old);
                retirement=old==null?null:old.peer;
                disconnectOthers(id);
                cb.complete(id,200,"{}");
            }else if(pairing){
                cb.complete(id,status,status==429?UiText.choose("{\"error\":\"尝试次数过多，一分钟后再试。\"}", "{\"error\":\"Too many attempts. Try again in a minute.\"}"):UiText.choose("{\"error\":\"配对码无效、过期或设备不匹配。\"}", "{\"error\":\"The code is invalid, has expired or belongs to another device.\"}"));
            }else if(status==401||path.equals("logout")&&status==200){
                book.forget(selected);
                clearDrafts(selected);
                if(!book.current(scope))disconnectOthers(id);
                cb.complete(id,path.equals("logout")?200:401,"{}");
            }else if(status==200&&path.contains("/download?type=")){
                cb.save(path,response);cb.complete(id,200,"{}");
            }else{
                String value=new String(response,StandardCharsets.UTF_8);
                if(status==200&&path.equals("info")&&selected.expires==0)book.refresh(selected,new JSONObject(value));
                cb.complete(id,status,value);
            }
        } catch(javax.net.ssl.SSLException error) {
            cb.complete(id,503,UiText.choose("{\"error\":\"服务器证书校验或 TLS 握手失败，连接已拒绝。请核对设备时间和主机证书。\"}", "{\"error\":\"Connection refused. Certificate verification or the TLS handshake failed. Check the device clock and host certificate.\"}"));
        } catch(IllegalArgumentException|SecurityException error){
            cb.complete(id,400,UiText.choose("{\"error\":\"设备请求不受支持或参数不正确。\"}", "{\"error\":\"This device request is unsupported or contains invalid values.\"}"));
        } catch(Exception error){
            cb.complete(id,503,UiText.choose("{\"error\":\"无法连接合流，请检查 Tailscale、主机和共享状态。\"}", "{\"error\":\"Can’t connect to Heliu. Check Tailscale, the host and sharing.\"}"));
        } finally {
            if(connection!=null){open.remove(id);connection.disconnect();}
            synchronized(this){
                if(changing)switching=false;
                if(writing)writes--;
            }
            // Release the host switch before attempting to retire the obsolete grant.
            if(retirement!=null)retire(retirement);
        }
    }
    private void retire(Peer old){
        HttpsURLConnection c=null;
        try{
            c=(HttpsURLConnection)new URL(old.endpoint()+"logout").openConnection(Proxy.NO_PROXY);
            c.setSSLSocketFactory(factory(old));c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(3500);c.setReadTimeout(3500);
            c.setRequestMethod("POST");c.setRequestProperty("X-Heliu-Client","1");
            c.setRequestProperty("Content-Type","application/json");c.setUseCaches(false);
            c.setRequestProperty("Authorization","Bearer "+old.secret);
            c.setDoOutput(true);c.setFixedLengthStreamingMode(2);
            try(OutputStream out=c.getOutputStream()){out.write(new byte[]{123,125});}
            c.getResponseCode();
        }catch(Exception ignored){}finally{if(c!=null)c.disconnect();}
    }
}
