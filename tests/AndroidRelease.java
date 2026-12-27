package dev.heliu.room;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;

/** Run the Android updater's own checks against the exact APK and manifest being shipped. */
public final class AndroidRelease {
    public static void main(String[] args) throws Exception {
        Path root=Path.of("dist");
        byte[] signed=Files.readAllBytes(root.resolve(Profile.MANIFEST));
        UpdateChannel.Offer offer=UpdateChannel.verify(signed,Profile.UPDATE_KEY);
        if(!Profile.VERSION.equals(offer.version))throw new AssertionError("Release version mismatch");
        Path apk=root.resolve("clients").resolve(UpdateChannel.APK);
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        long length=0;
        try(InputStream input=Files.newInputStream(apk)){
            byte[] buffer=new byte[32768];
            int count;
            while((count=input.read(buffer))!=-1){
                hash.update(buffer,0,count);
                length+=count;
            }
        }
        byte[] digest=hash.digest();
        offer.verifyBytes(length,digest);
        digest[0]^=1;
        try {
            offer.verifyBytes(length,digest);
            throw new AssertionError("Changed APK digest accepted");
        } catch(SecurityException expected) {}
        System.out.println("Android updater verified the signed manifest and final APK, rejected a changed digest.");
    }
}
