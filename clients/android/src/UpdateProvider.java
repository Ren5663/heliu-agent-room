package dev.heliu.room;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** No directory access, no writes. Only individually granted, content-addressed APKs. */
public final class UpdateProvider extends ContentProvider {
    static final String MIME="application/vnd.android.package-archive";
    static File path(Context context,String hash){
        if(!hash.matches("[a-f0-9]{64}"))throw new SecurityException();
        return new File(context.getCacheDir(),"update-"+hash+".apk");
    }
    static Uri uri(Context context,String hash){
        return Uri.parse("content://"+context.getPackageName()+".updates/"+hash+".apk");
    }
    private File file(Uri u){
        String name=u.getLastPathSegment();
        if(name==null||!name.matches("[a-f0-9]{64}\\.apk"))throw new SecurityException();
        String hash=name.substring(0,64);
        if(!uri(getContext(),hash).equals(u))throw new SecurityException();
        return path(getContext(),hash);
    }
    public boolean onCreate(){return true;}
    public String getType(Uri u){file(u);return MIME;}
    public ParcelFileDescriptor openFile(Uri u,String mode)throws FileNotFoundException{
        if(!"r".equals(mode))throw new SecurityException();
        return ParcelFileDescriptor.open(file(u),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    public Cursor query(Uri u,String[] fields,String where,String[] args,String order){
        File apk=file(u);
        if(fields==null)fields=new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor result=new MatrixCursor(fields,1);
        MatrixCursor.RowBuilder row=result.newRow();
        for(String field:fields){
            if(OpenableColumns.DISPLAY_NAME.equals(field))row.add(UpdateChannel.APK);
            else if(OpenableColumns.SIZE.equals(field))row.add(apk.length());
            else row.add(null);
        }
        return result;
    }
    public Uri insert(Uri u,ContentValues v){throw new SecurityException();}
    public int update(Uri u,ContentValues v,String w,String[] a){throw new SecurityException();}
    public int delete(Uri u,String s,String[] a){throw new SecurityException();}
}
