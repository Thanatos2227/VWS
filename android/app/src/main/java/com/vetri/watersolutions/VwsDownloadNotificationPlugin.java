package com.vetri.watersolutions;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.os.Build;
import android.text.TextUtils;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

@CapacitorPlugin(
    name = "VwsDownloadNotification",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class VwsDownloadNotificationPlugin extends Plugin {
    private static final String CHANNEL_ID = "vws_pdf_downloads";
    private static final String CHANNEL_NAME = "Invoice PDF Downloads";
    private static final String NOTIFICATION_TAG = "vws_invoice_pdf";
    private static final AtomicInteger NEXT_NOTIFICATION_ID = new AtomicInteger(2800);
    private static final Set<String> DELIVERED_DOWNLOAD_KEYS = new HashSet<>();

    @PluginMethod
    public void showPdfDownloadNotification(PluginCall call) {
        String fileName = call.getString("fileName");
        String fileUriRaw = call.getString("fileUri");
        if (TextUtils.isEmpty(fileName) || TextUtils.isEmpty(fileUriRaw)) {
            JSObject invalid = new JSObject();
            invalid.put("notified", false);
            invalid.put("verified", false);
            invalid.put("error", "Missing saved PDF filename or URI.");
            call.resolve(invalid);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && getPermissionState("notifications") != PermissionState.GRANTED) {
            boolean requestIfNeeded = call.getBoolean("requestPermission", true);
            if (!requestIfNeeded) {
                JSObject skipped = new JSObject();
                skipped.put("notified", false);
                skipped.put("verified", verifyAccessible(fileUriRaw) != null);
                skipped.put("permissionGranted", false);
                skipped.put("permissionDenied", true);
                call.resolve(skipped);
                return;
            }
            requestPermissionForAlias("notifications", call, "notificationsPermissionCallback");
            return;
        }

        deliverNotification(call);
    }

    @PermissionCallback
    private void notificationsPermissionCallback(PluginCall call) {
        if (call == null) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && getPermissionState("notifications") != PermissionState.GRANTED) {
            String fileUriRaw = call.getString("fileUri");
            JSObject denied = new JSObject();
            denied.put("notified", false);
            denied.put("verified", fileUriRaw != null && verifyAccessible(fileUriRaw) != null);
            denied.put("permissionGranted", false);
            denied.put("permissionDenied", true);
            call.resolve(denied);
            return;
        }
        deliverNotification(call);
    }

    private Uri verifyAccessible(String fileUriRaw) {
        Context context = getContext();
        if (context == null || TextUtils.isEmpty(fileUriRaw)) {
            return null;
        }
        try {
            Uri parsed = Uri.parse(fileUriRaw);
            String scheme = parsed.getScheme();
            if ("file".equalsIgnoreCase(scheme)) {
                String path = parsed.getPath();
                if (TextUtils.isEmpty(path)) {
                    return null;
                }
                File file = new File(path);
                if (!file.exists() || !file.canRead() || file.length() <= 0) {
                    return null;
                }
                return FileProvider.getUriForFile(
                    context,
                    context.getPackageName() + ".fileprovider",
                    file
                );
            }
            if ("content".equalsIgnoreCase(scheme)) {
                try (AssetFileDescriptor afd = context.getContentResolver().openAssetFileDescriptor(parsed, "r")) {
                    if (afd == null || afd.getLength() == 0) {
                        return null;
                    }
                    return parsed;
                }
            }
            File plainFile = new File(fileUriRaw);
            if (plainFile.exists() && plainFile.canRead() && plainFile.length() > 0) {
                return FileProvider.getUriForFile(
                    context,
                    context.getPackageName() + ".fileprovider",
                    plainFile
                );
            }
            return null;
        } catch (Exception ignored) {
            return null;
        }
    }

    private void ensureNotificationChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null && manager.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("Notifications for downloaded VWS invoice PDFs");
                manager.createNotificationChannel(channel);
            }
        }
    }

    private void deliverNotification(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            JSObject err = new JSObject();
            err.put("notified", false);
            err.put("verified", false);
            err.put("error", "Android context unavailable.");
            call.resolve(err);
            return;
        }

        String fileName = call.getString("fileName");
        String fileUriRaw = call.getString("fileUri");
        String mimeType = call.getString("mimeType", "application/pdf");
        String title = call.getString("title", "Invoice Downloaded Successfully");
        String body = call.getString("body", "VWS invoice PDF saved: " + fileName);
        String downloadKey = call.getString("downloadKey", fileName + "::" + fileUriRaw);

        Uri viewableUri = verifyAccessible(fileUriRaw);
        if (viewableUri == null) {
            JSObject missing = new JSObject();
            missing.put("notified", false);
            missing.put("verified", false);
            missing.put("error", "Saved PDF file does not exist or is not accessible.");
            call.resolve(missing);
            return;
        }

        synchronized (DELIVERED_DOWNLOAD_KEYS) {
            if (DELIVERED_DOWNLOAD_KEYS.contains(downloadKey)) {
                JSObject deduped = new JSObject();
                deduped.put("notified", false);
                deduped.put("verified", true);
                deduped.put("deduplicated", true);
                call.resolve(deduped);
                return;
            }
            if (DELIVERED_DOWNLOAD_KEYS.size() > 100) {
                DELIVERED_DOWNLOAD_KEYS.clear();
            }
            DELIVERED_DOWNLOAD_KEYS.add(downloadKey);
        }

        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            JSObject disabled = new JSObject();
            disabled.put("notified", false);
            disabled.put("verified", true);
            disabled.put("permissionGranted", false);
            disabled.put("permissionDenied", true);
            call.resolve(disabled);
            return;
        }

        ensureNotificationChannel(context);

        Intent viewIntent = new Intent(Intent.ACTION_VIEW);
        viewIntent.setDataAndType(viewableUri, mimeType);
        viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

        Intent launchIntent = viewIntent.resolveActivity(context.getPackageManager()) != null
            ? viewIntent
            : context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());

        int notifId = NEXT_NOTIFICATION_ID.incrementAndGet();
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent tapIntent = launchIntent != null
            ? PendingIntent.getActivity(context, notifId, launchIntent, flags)
            : null;

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true);

        if (tapIntent != null) {
            builder.setContentIntent(tapIntent);
        }

        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_TAG, notifId, builder.build());
            JSObject result = new JSObject();
            result.put("notified", true);
            result.put("verified", true);
            result.put("permissionGranted", true);
            result.put("notificationId", notifId);
            call.resolve(result);
        } catch (SecurityException secErr) {
            JSObject denied = new JSObject();
            denied.put("notified", false);
            denied.put("verified", true);
            denied.put("permissionGranted", false);
            denied.put("permissionDenied", true);
            call.resolve(denied);
        }
    }
}
