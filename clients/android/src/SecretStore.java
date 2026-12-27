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
    private static final String ALIAS = "dev.heliu.session.v1";
    private static final byte[] AAD = "heliu/device/v1".getBytes(StandardCharsets.US_ASCII);

    SecretStore(Context context) {
        file = new AtomicFile(new File(context.getNoBackupFilesDir(),"session.bin"));
    }
    public String load() throws Exception {
        if (!file.getBaseFile().exists() && !new File(file.getBaseFile().getPath()+".bak").exists()) return "";
        byte[] bytes=file.readFully();
        if(bytes.length<29||bytes.length>65536)throw new SecurityException();
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,bytes,0,12));
        c.updateAAD(AAD);
        return new String(c.doFinal(bytes,12,bytes.length-12),StandardCharsets.UTF_8);
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return (SecretKey)ks.getKey(ALIAS,null);
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }

    public synchronized void save(String token) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key());
        c.updateAAD(AAD);
        byte[] data = c.doFinal(token.getBytes(StandardCharsets.UTF_8));
        byte[] iv = c.getIV();
        if (iv.length!=12) throw new SecurityException();
        FileOutputStream out = file.startWrite();
        try {
            out.write(iv);
            out.write(data);
            file.finishWrite(out);
        } catch (Exception e) {
            file.failWrite(out);
            throw e;
        }
    }
}
