package dev.heliu.room;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;

/** Single-activity app. A separate per-pairing key protects unsent content.
 * Never accept a filename, host id, key alias or filesystem path from the page. */
final class DraftStore implements Network.Drafts {
    private final Context context;
    private static final Object LOCK=new Object();
    private static final long TTL=72L*60*60*1000;
    private static final String EMPTY="0000000000000000000000000000000000000000000000000000000000000000";

    DraftStore(Context context){this.context=context;}

    public JSONObject run(HostBook.Entry host,JSONObject input)throws Exception{
        synchronized(LOCK){
            String action=input.getString("action");
            boolean clear="clear".equals(action);
            String scope=clear?EMPTY:input.getString("scope");
            SecretStore store=SecretStore.drafts(context,host.id,scope);
            if(clear){store.eraseDrafts();return new JSONObject();}
            if(!action.equals("read")&&!action.equals("write"))throw new IllegalArgumentException();
            boolean read=action.equals("read");
            String original=read?store.load():input.getString("text");
            if(original.isEmpty()&&read)return new JSONObject();
            if(original.getBytes(StandardCharsets.UTF_8).length>4*1024*1024)throw new IllegalArgumentException();
            long now=System.currentTimeMillis();
            JSONArray list=new JSONArray(original),kept=new JSONArray();
            if(list.length()>60)throw new IllegalArgumentException();
            for(int i=0;i<list.length();i++){
                JSONObject item=list.getJSONObject(i);
                long at=item.getJSONObject("value").getLong("at");
                if(at>now-TTL&&at<=now+60000L)kept.put(item);
            }
            String data=kept.length()==list.length()?original:kept.toString();
            if(!read||kept.length()!=list.length()){
                store.save(data);
                // Android's AtomicFile may only warn if a final rename fails.
                if(!data.equals(store.load()))throw new SecurityException();
            }
            return read?new JSONObject().put("text",data):new JSONObject();
        }
    }
}
