package dev.heliu.room;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** A separate key per app installation. The session key never enters the WebView. */
final class SecretStore implements HostBook.Storage {
    private final AtomicFile file;
    private final String alias;
    private final byte[] aad;
    private final int maxBytes;

    SecretStore(Context context) {
        this(context,"session.bin","dev.heliu.session.v1","heliu/device/v1",65536);
    }
    private SecretStore(Context context,String name,String identifier,String bind,int cap) {
        file = new AtomicFile(new File(context.getNoBackupFilesDir(),name));
        alias=identifier;
        aad=bind.getBytes(StandardCharsets.US_ASCII);
        maxBytes=cap;
    }
    static SecretStore drafts(Context context,String id,String scope){
        if(!id.matches("[a-f0-9-]{36}")||!scope.matches("[a-f0-9]{64}"))throw new IllegalArgumentException();
        return new SecretStore(context,"draft-"+id+".bin","dev.heliu.draft.v1."+id,
                "heliu/unsent/v1/"+id+"/"+scope,5*1024*1024);
    }
    void eraseDrafts()throws Exception{
        if(!alias.startsWith("dev.heliu.draft."))throw new SecurityException();
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        ks.deleteEntry(alias);
        file.delete();
        if(file.getBaseFile().exists()||new File(file.getBaseFile().getPath()+".bak").exists())throw new SecurityException();
    }
    public String load() throws Exception {
        if (!file.getBaseFile().exists() && !new File(file.getBaseFile().getPath()+".bak").exists()) return "";
        byte[] bytes=file.readFully();
        if(bytes.length<29||bytes.length>maxBytes)throw new SecurityException();
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,bytes,0,12));
        c.updateAAD(aad);
        return new String(c.doFinal(bytes,12,bytes.length-12),StandardCharsets.UTF_8);
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(alias)) return (SecretKey)ks.getKey(alias,null);
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }

    public synchronized void save(String token) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key());
        c.updateAAD(aad);
        byte[] data = c.doFinal(token.getBytes(StandardCharsets.UTF_8));
        if(data.length+12>maxBytes)throw new IllegalArgumentException();
        byte[] iv = c.getIV();
        if (iv.length!=12) throw new SecurityException();
        FileOutputStream out = file.startWrite();
        try {
            out.write(iv);
            out.write(data);
            out.getFD().sync();
            file.finishWrite(out);
        } catch (Exception e) {
            file.failWrite(out);
            throw e;
        }
    }
}
