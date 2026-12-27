package dev.heliu.room;

import java.util.Base64;
import java.nio.ByteBuffer;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;

/** Pairing information must come from the owner's own host. Never learn the pin from the network. */
final class Peer {
    final String host, pin, secret;
    final int port;


    private Peer(String host,int port,String pin,String secret,boolean pairing) {
        if(!host.matches("100\\.[0-9]{2,3}\\.[0-9]{1,3}\\.[0-9]{1,3}")||port<1024||port>65535||!pin.matches("[A-F0-9]{64}"))throw new IllegalArgumentException();
        String[] parts=host.split("\\.");
        for(int i=1;i<4;i++){
            int v=Integer.parseInt(parts[i]);
            if(!Integer.toString(v).equals(parts[i])||v<0||v>255||(i==1&&(v<64||v>127)))throw new IllegalArgumentException();
        }
        if(!secret.matches(pairing?"[A-Za-z0-9_-]{27}":"[A-Za-z0-9_-]{43}"))throw new IllegalArgumentException();
        this.host=host;this.port=port;this.pin=pin;this.secret=secret;
    }

    static String hex(byte[] bytes) {
        StringBuilder text=new StringBuilder();
        for(byte b:bytes)text.append(String.format(Locale.US,"%02X",b&255));
        return text.toString();
    }
    static Peer pair(String input) throws Exception {
        if(!input.matches("HL1-[A-Za-z0-9_-]{88}"))throw new IllegalArgumentException();
        byte[] bytes=Base64.getUrlDecoder().decode(input.substring(4));
        if(bytes.length!=66)throw new IllegalArgumentException();
        byte[] sum=MessageDigest.getInstance("SHA-256").digest(Arrays.copyOfRange(bytes,0,62));
        if(!MessageDigest.isEqual(Arrays.copyOf(sum,4),Arrays.copyOfRange(bytes,62,66)))throw new IllegalArgumentException();
        ByteBuffer b=ByteBuffer.wrap(bytes);
        String host=(b.get()&255)+"."+(b.get()&255)+"."+(b.get()&255)+"."+(b.get()&255);
        int port=b.getShort()&65535;
        long expires=(b.getInt()&0xffffffffL)*1000L;
        if(expires<System.currentTimeMillis()-15000L)throw new IllegalArgumentException();
        String pin=hex(Arrays.copyOfRange(bytes,10,42));
        String code=Base64.getUrlEncoder().withoutPadding().encodeToString(Arrays.copyOfRange(bytes,42,62));
        return new Peer(host,port,pin,code,true);
    }
    static Peer stored(String record) {
        String[] v=record.split("\\|",-1);
        if(v.length!=4)throw new IllegalArgumentException();
        return new Peer(v[0],Integer.parseInt(v[1]),v[2],v[3],false);
    }
    String endpoint(){return "https://"+host+":"+port+"/api/";}
    String credential(String key){return host+"|"+port+"|"+pin+"|"+key;}
}
