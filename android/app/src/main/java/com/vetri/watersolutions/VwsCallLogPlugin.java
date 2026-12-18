package com.vetri.watersolutions;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CallLog;
import android.provider.ContactsContract;
import android.text.TextUtils;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(
    name = "VwsCallLog",
    permissions = {
        @Permission(strings = { Manifest.permission.READ_CALL_LOG }, alias = "callLog")
    }
)
public class VwsCallLogPlugin extends Plugin {

    @PluginMethod
    public void getCallLogPermissionStatus(PluginCall call) {
        PermissionState state = getPermissionState("callLog");
        JSObject result = new JSObject();
        result.put("permissionState", state.toString().toLowerCase());
        result.put("granted", state == PermissionState.GRANTED);
        call.resolve(result);
    }

    @PluginMethod
    public void getRecentCalls(PluginCall call) {
        boolean requestPermission = Boolean.TRUE.equals(call.getBoolean("requestPermission", false));
        PermissionState state = getPermissionState("callLog");

        if (state != PermissionState.GRANTED) {
            if (!requestPermission) {
                JSObject needed = new JSObject();
                needed.put("status", "permission_required");
                needed.put("permissionGranted", false);
                needed.put("permissionState", state.toString().toLowerCase());
                needed.put("entries", new JSArray());
                call.resolve(needed);
                return;
            }
            requestPermissionForAlias("callLog", call, "callLogPermissionCallback");
            return;
        }

        queryRecentCalls(call);
    }

    @PermissionCallback
    private void callLogPermissionCallback(PluginCall call) {
        if (call == null) {
            return;
        }
        PermissionState state = getPermissionState("callLog");
        if (state != PermissionState.GRANTED) {
            JSObject denied = new JSObject();
            denied.put("status", "denied");
            denied.put("permissionGranted", false);
            denied.put("permissionState", state.toString().toLowerCase());
            denied.put("entries", new JSArray());
            denied.put("message", "Call log permission was denied. You can still pick from Contacts or enter details manually.");
            call.resolve(denied);
            return;
        }
        queryRecentCalls(call);
    }

    private void queryRecentCalls(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            JSObject unavailable = new JSObject();
            unavailable.put("status", "unavailable");
            unavailable.put("permissionGranted", true);
            unavailable.put("entries", new JSArray());
            unavailable.put("message", "Android context unavailable.");
            call.resolve(unavailable);
            return;
        }

        int requestedLimit = call.getInt("limit", 30);
        int maxEntries = Math.max(1, Math.min(50, requestedLimit));
        String typeFilter = call.getString("callType", "ALL");

        JSArray entries = new JSArray();
        Set<String> seenNormalized = new HashSet<>();

        String[] projection = new String[] {
            CallLog.Calls.NUMBER,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.DATE,
            CallLog.Calls.TYPE
        };

        try (Cursor cursor = context.getContentResolver().query(
            CallLog.Calls.CONTENT_URI,
            projection,
            null,
            null,
            CallLog.Calls.DATE + " DESC"
        )) {
            if (cursor != null) {
                int idxNumber = cursor.getColumnIndex(CallLog.Calls.NUMBER);
                int idxName = cursor.getColumnIndex(CallLog.Calls.CACHED_NAME);
                int idxDate = cursor.getColumnIndex(CallLog.Calls.DATE);
                int idxType = cursor.getColumnIndex(CallLog.Calls.TYPE);

                while (cursor.moveToNext() && entries.length() < maxEntries) {
                    String rawNumber = idxNumber >= 0 ? cursor.getString(idxNumber) : "";
                    if (TextUtils.isEmpty(rawNumber)) {
                        continue;
                    }
                    String trimmedNumber = rawNumber.trim();
                    String digitsOnly = trimmedNumber.replaceAll("\\D+", "");
                    if (digitsOnly.length() < 6) {
                        continue;
                    }

                    int rawType = idxType >= 0 ? cursor.getInt(idxType) : CallLog.Calls.OUTGOING_TYPE;
                    String mappedType = mapCallType(rawType);
                    if ("OUTGOING".equalsIgnoreCase(typeFilter) && !"OUTGOING".equals(mappedType)) {
                        continue;
                    }

                    String dedupeKey = digitsOnly.length() >= 10
                        ? digitsOnly.substring(digitsOnly.length() - 10)
                        : digitsOnly;
                    if (seenNormalized.contains(dedupeKey)) {
                        continue;
                    }
                    seenNormalized.add(dedupeKey);

                    String cachedName = idxName >= 0 ? cursor.getString(idxName) : "";
                    long timestampMs = idxDate >= 0 ? cursor.getLong(idxDate) : 0L;

                    JSObject item = new JSObject();
                    item.put("phoneNumber", trimmedNumber);
                    item.put("displayName", cachedName != null ? cachedName.trim() : "");
                    item.put("callType", mappedType);
                    item.put("timestampMs", timestampMs);
                    entries.put(item);
                }
            }

            JSObject ok = new JSObject();
            ok.put("status", entries.length() > 0 ? "ok" : "empty");
            ok.put("permissionGranted", true);
            ok.put("permissionState", "granted");
            ok.put("entries", entries);
            call.resolve(ok);
        } catch (SecurityException secEx) {
            JSObject restricted = new JSObject();
            restricted.put("status", "restricted");
            restricted.put("permissionGranted", false);
            restricted.put("entries", new JSArray());
            restricted.put("message", "Call log access is restricted by this Android device. Please use Device Contacts instead.");
            call.resolve(restricted);
        } catch (Exception ex) {
            JSObject failed = new JSObject();
            failed.put("status", "unavailable");
            failed.put("permissionGranted", true);
            failed.put("entries", new JSArray());
            failed.put("message", "Unable to read recent calls from this device.");
            call.resolve(failed);
        }
    }

    private String mapCallType(int rawType) {
        switch (rawType) {
            case CallLog.Calls.OUTGOING_TYPE:
                return "OUTGOING";
            case CallLog.Calls.INCOMING_TYPE:
                return "INCOMING";
            case CallLog.Calls.MISSED_TYPE:
                return "MISSED";
            default:
                return "OTHER";
        }
    }

    @PluginMethod
    public void pickPhoneContact(PluginCall call) {
        try {
            Intent intent = new Intent(
                Intent.ACTION_PICK,
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI
            );
            startActivityForResult(call, intent, "handleContactPickResult");
        } catch (Exception ex) {
            JSObject unavailable = new JSObject();
            unavailable.put("cancelled", true);
            unavailable.put("unavailable", true);
            unavailable.put("message", "No compatible Contacts app is available to pick a contact.");
            call.resolve(unavailable);
        }
    }

    @ActivityCallback
    private void handleContactPickResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        Context context = getContext();
        if (result == null
            || result.getResultCode() != Activity.RESULT_OK
            || result.getData() == null
            || result.getData().getData() == null
            || context == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            cancelled.put("phoneNumber", "");
            cancelled.put("displayName", "");
            call.resolve(cancelled);
            return;
        }

        Uri contactUri = result.getData().getData();
        String[] projection = new String[] {
            ContactsContract.CommonDataKinds.Phone.NUMBER,
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME
        };

        try (Cursor cursor = context.getContentResolver().query(contactUri, projection, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idxNumber = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                int idxName = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);
                String number = idxNumber >= 0 ? cursor.getString(idxNumber) : "";
                String name = idxName >= 0 ? cursor.getString(idxName) : "";

                JSObject picked = new JSObject();
                picked.put("cancelled", false);
                picked.put("phoneNumber", number != null ? number.trim() : "");
                picked.put("displayName", name != null ? name.trim() : "");
                call.resolve(picked);
                return;
            }
        } catch (Exception ignored) {
            // Fall through cleanly below
        }

        JSObject empty = new JSObject();
        empty.put("cancelled", true);
        empty.put("phoneNumber", "");
        empty.put("displayName", "");
        call.resolve(empty);
    }
}
