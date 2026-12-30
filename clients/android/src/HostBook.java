package dev.heliu.room;

import java.util.UUID;
import java.util.ArrayList;
import org.json.JSONObject;
import org.json.JSONArray;

/** Only publicInfo() crosses the WebView boundary. The old single-device store is migrated in memory. */
final class HostBook {
    interface Storage { String load() throws Exception; void save(String value) throws Exception; }
    private final Storage storage;
    private ArrayList<Entry> entries = new ArrayList<>();
    private String active = "";
    private String scope = uuid();
    private static String uuid(){return UUID.randomUUID().toString();}

    static final class Entry {
        final Peer peer;
        final String id,name;
        final boolean viewer;
        final long expires;
        Entry(String id,String name,Peer peer,boolean viewer,long expires){
            UUID.fromString(id);
            this.id=id;this.name=label(name);this.peer=peer;this.viewer=viewer;this.expires=expires;
        }
        JSONObject publicInfo() throws Exception {
            JSONObject info=new JSONObject().put("id",id).put("name",name).put("address",peer.host+":"+peer.port)
                .put("pin",peer.pin.replaceAll("(.{2})(?!$)","$1:")).put("viewer",viewer);
            if(expires>0)info.put("expires",expires);
            return info;
        }
    }
    HostBook(Storage backend) throws Exception {
        storage=backend;
        String data=backend.load();
        if(data.isEmpty())return;
        if(!data.startsWith("{")){
            Peer peer=Peer.stored(data);
            active=uuid();
            entries.add(new Entry(active,peer.host+":"+peer.port,peer,true,0));
            return;
        }
        JSONObject root=new JSONObject(data);
        JSONArray rows=root.getJSONArray("hosts");
        if(rows.length()>12||root.getInt("version")!=2)throw new SecurityException();
        for(int i=0;i<rows.length();i++){
            JSONObject r=rows.getJSONObject(i);
            Entry item=new Entry(r.getString("id"),r.getString("name"),Peer.stored(r.getString("token")),r.getBoolean("viewer"),r.getLong("expires"));
            if(find(item.id)!=null)throw new SecurityException();
            entries.add(item);
        }
        active=root.getString("active");
        if(!active.isEmpty()&&find(active)==null)throw new SecurityException();
    }
    private static String label(String value){
        String text=value.trim();
        if(text.length()==0||text.length()>32||text.equals("本机")||text.equals("这台电脑")||text.equalsIgnoreCase("this computer")||text.equalsIgnoreCase("local")||
                text.matches("(?s).*[\\p{Cntrl}\\u202a-\\u202e\\u2066-\\u2069].*"))throw new IllegalArgumentException();
        return text;
    }
    synchronized String publicInfo() throws Exception {
        JSONArray hosts=new JSONArray();
        for(Entry item:entries)hosts.put(item.publicInfo());
        return new JSONObject().put("active",active).put("scope",scope).put("platform","Android")
            .put("vault",true).put("hosts",hosts).toString();
    }
    synchronized boolean current(String value){return scope.equals(value);}
    synchronized Entry selected(){return find(active);}
    synchronized Entry find(String id){
        for(Entry e:entries)if(e.id.equals(id))return e;
        return null;
    }
    synchronized Entry previous(Peer peer){
        for(Entry h:entries)if(h.peer.endpoint().equals(peer.endpoint())&&h.peer.pin.equals(peer.pin))return h;
        return null;
    }
    synchronized boolean canPair(Peer peer,String alias){
        if(!alias.isEmpty())label(alias);
        return entries.size()<12||previous(peer)!=null;
    }
    private void commit(ArrayList<Entry> next,String selected,boolean rotate) throws Exception {
        if(next.size()>12)throw new SecurityException();
        JSONArray rows=new JSONArray();
        for(Entry item:next)rows.put(item.publicInfo().put("token",item.peer.credential(item.peer.secret)).put("expires",item.expires));
        String value=new JSONObject().put("version",2).put("active",selected).put("hosts",rows).toString();
        storage.save(value);
        active=selected;
        entries=next;
        if(rotate)scope=uuid();
    }
    synchronized void pair(Peer peer,String alias,JSONObject response) throws Exception {
        Entry old=previous(peer);
        String id=old==null?uuid():old.id;
        String name=alias.isEmpty()?(old!=null?old.name:peer.host+":"+peer.port):alias;
        Entry item=new Entry(id,name,Peer.stored(peer.credential(response.getString("key"))),response.getBoolean("viewer"),response.getLong("expires"));
        ArrayList<Entry> next=new ArrayList<>(entries);
        if(old!=null)next.remove(old);
        next.add(0,item);
        commit(next,id,true);
    }
    synchronized void refresh(Entry old,JSONObject info) throws Exception {
        if(find(old.id)!=old||old.expires!=0)return;
        Entry entry=new Entry(old.id,old.name,old.peer,info.getBoolean("viewer"),info.getLong("deviceExpires"));
        ArrayList<Entry> next=new ArrayList<>(entries);
        next.set(entries.indexOf(old),entry);
        commit(next,active,false);
    }
    synchronized void select(String id) throws Exception {
        if(find(id)==null)throw new IllegalArgumentException();
        commit(entries,id,true);
    }
    synchronized void rename(String id,String name) throws Exception {
        Entry old=find(id);
        if(old==null)throw new IllegalArgumentException();
        ArrayList<Entry> next=new ArrayList<>(entries);
        next.set(entries.indexOf(old),new Entry(id,name,old.peer,old.viewer,old.expires));
        commit(next,active,false);
    }
    synchronized void forget(Entry old) throws Exception {
        Entry latest=find(old.id);
        if(latest==null||!latest.peer.secret.equals(old.peer.secret))return;
        ArrayList<Entry> next=new ArrayList<>(entries);
        next.remove(latest);
        boolean rotate=active.equals(latest.id);
        commit(next,rotate?"":active,rotate);
    }
}
