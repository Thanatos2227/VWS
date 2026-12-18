package com.vetri.watersolutions;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

@CapacitorPlugin(name = "VwsWhatsAppShare")
public class VwsWhatsAppSharePlugin extends Plugin {

  private boolean isPackageInstalled(PackageManager pm, String packageName) {
    try {
      pm.getPackageInfo(packageName, 0);
      return true;
    } catch (Exception ignored) {
      return false;
    }
  }

  private String resolveInstalledWhatsAppPackage(PackageManager pm) {
    if (isPackageInstalled(pm, "com.whatsapp")) {
      return "com.whatsapp";
    }
    if (isPackageInstalled(pm, "com.whatsapp.w4b")) {
      return "com.whatsapp.w4b";
    }
    return null;
  }

  @PluginMethod
  public void sharePdfToWhatsApp(PluginCall call) {
    String rawFileName = call.getString("fileName", "VWS_Service_Bill.pdf");
    String base64Pdf = call.getString("base64Pdf", "");
    String phoneDigits = call.getString("phoneDigits", "");
    String text = call.getString("text", "");
    String chooserTitle = call.getString("chooserTitle", "Share Service Bill PDF");

    if (base64Pdf == null || base64Pdf.trim().isEmpty()) {
      call.reject("Cannot share PDF: payload is empty.");
      return;
    }

    final byte[] pdfBytes;
    try {
      pdfBytes = Base64.decode(base64Pdf, Base64.DEFAULT);
    } catch (IllegalArgumentException ex) {
      call.reject("Cannot share PDF: invalid Base64 payload.", ex);
      return;
    }

    if (pdfBytes == null || pdfBytes.length == 0) {
      call.reject("Cannot share PDF: decoded PDF is empty.");
      return;
    }

    String safeName = (rawFileName == null || rawFileName.trim().isEmpty())
        ? "VWS_Service_Bill.pdf"
        : rawFileName.trim().replaceAll("[^A-Za-z0-9_.-]", "_");
    if (!safeName.toLowerCase().endsWith(".pdf")) {
      safeName = safeName + ".pdf";
    }

    Context context = getActivity() != null ? getActivity() : getContext();
    if (context == null) {
      call.reject("Android context unavailable for PDF share.");
      return;
    }

    File billsDir = new File(context.getCacheDir(), "VWS_Bills");
    if (!billsDir.exists() && !billsDir.mkdirs()) {
      call.reject("Failed to create cache directory for PDF share.");
      return;
    }

    File pdfFile = new File(billsDir, safeName);
    try (FileOutputStream fos = new FileOutputStream(pdfFile, false)) {
      fos.write(pdfBytes);
      fos.flush();
    } catch (IOException ex) {
      call.reject("Failed to write temporary PDF for sharing: " + ex.getMessage(), ex);
      return;
    }

    Uri contentUri;
    try {
      contentUri = FileProvider.getUriForFile(
          context,
          context.getPackageName() + ".fileprovider",
          pdfFile
      );
    } catch (Exception ex) {
      call.reject("Failed to generate FileProvider URI for PDF share: " + ex.getMessage(), ex);
      return;
    }

    final String normalizedDigits = phoneDigits == null
        ? ""
        : phoneDigits.replaceAll("[^0-9]", "");
    final String finalText = text == null ? "" : text;
    final String finalChooserTitle = chooserTitle == null ? "Share Service Bill PDF" : chooserTitle;

    getBridge().executeOnMainThread(() -> {
      try {
        PackageManager pm = context.getPackageManager();
        String waPkg = resolveInstalledWhatsAppPackage(pm);

        Intent sendIntent = new Intent(Intent.ACTION_SEND);
        sendIntent.setType("application/pdf");
        sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
        if (!finalText.isEmpty()) {
          sendIntent.putExtra(Intent.EXTRA_TEXT, finalText);
        }
        sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

        if (waPkg != null) {
          Intent waIntent = new Intent(sendIntent);
          waIntent.setPackage(waPkg);
          if (!normalizedDigits.isEmpty()) {
            waIntent.putExtra("jid", normalizedDigits + "@s.whatsapp.net");
          }
          try {
            if (getActivity() != null) {
              getActivity().startActivity(waIntent);
            } else {
              waIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
              context.startActivity(waIntent);
            }
            JSObject result = new JSObject();
            result.put("opened", true);
            result.put("whatsappAvailable", true);
            result.put("method", "WHATSAPP_DIRECT");
            result.put("targetPackage", waPkg);
            result.put("fileUri", contentUri.toString());
            call.resolve(result);
            return;
          } catch (ActivityNotFoundException ignored) {
            // Fall through to generic Android Share chooser below
          }
        }

        Intent chooser = Intent.createChooser(sendIntent, finalChooserTitle);
        if (getActivity() != null) {
          getActivity().startActivity(chooser);
        } else {
          chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
          context.startActivity(chooser);
        }

        JSObject result = new JSObject();
        result.put("opened", true);
        result.put("whatsappAvailable", false);
        result.put("method", "ANDROID_SHARE_CHOOSER");
        result.put("fileUri", contentUri.toString());
        call.resolve(result);
      } catch (Exception ex) {
        call.reject("Unable to launch WhatsApp or Android share sheet: " + ex.getMessage(), ex);
      }
    });
  }
}
