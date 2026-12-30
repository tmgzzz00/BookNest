package org.booknest.reader;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.FileNotFoundException;

/** Shares only the verified APK with Android's installer using a temporary read grant. */
public final class UpdateApkProvider extends ContentProvider {
    private void check(Uri uri){if(!getContext().getPackageName().concat(".updates").equals(uri.getAuthority())||!"/update.apk".equals(uri.getPath()))throw new IllegalArgumentException("Unsupported update file");}
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri uri){check(uri);return "application/vnd.android.package-archive";}
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{check(uri);if(!"r".equals(mode))throw new FileNotFoundException("Read only");return ParcelFileDescriptor.open(AppUpdates.apkFile(getContext()),ParcelFileDescriptor.MODE_READ_ONLY);}
    @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String sort){check(uri);String[] cols=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;MatrixCursor cursor=new MatrixCursor(cols);Object[] row=new Object[cols.length];for(int i=0;i<cols.length;i++){if(OpenableColumns.DISPLAY_NAME.equals(cols[i]))row[i]="BookNest-update.apk";if(OpenableColumns.SIZE.equals(cols[i]))row[i]=AppUpdates.apkFile(getContext()).length();}cursor.addRow(row);return cursor;}
    @Override public Uri insert(Uri uri,ContentValues values){throw new UnsupportedOperationException();}
    @Override public int delete(Uri uri,String selection,String[] args){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues values,String selection,String[] args){throw new UnsupportedOperationException();}
}
