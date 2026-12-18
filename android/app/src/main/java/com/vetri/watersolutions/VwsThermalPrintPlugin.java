package com.vetri.watersolutions;

import android.content.Context;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.FileOutputStream;
import java.io.IOException;

@CapacitorPlugin(name = "VwsThermalPrint")
public class VwsThermalPrintPlugin extends Plugin {

  @PluginMethod
  public void printPdf(PluginCall call) {
    String fileName = call.getString("fileName", "VWS_Invoice.pdf");
    String base64Pdf = call.getString("base64Pdf", "");
    String paperSize = call.getString("paperSize", "80mm");
    String layout = call.getString("layout", "thermal");

    if (base64Pdf == null || base64Pdf.trim().isEmpty()) {
      call.reject("Thermal print failed: PDF payload is empty.");
      return;
    }

    final byte[] pdfBytes;
    try {
      pdfBytes = Base64.decode(base64Pdf, Base64.DEFAULT);
    } catch (IllegalArgumentException ex) {
      call.reject("Thermal print failed: Invalid PDF data.", ex);
      return;
    }

    if (pdfBytes == null || pdfBytes.length == 0) {
      call.reject("Thermal print failed: Decoded PDF is empty.");
      return;
    }

    final String safeJobName = (fileName == null || fileName.trim().isEmpty())
        ? "VWS_Thermal_Invoice"
        : fileName.trim().replaceAll("[^A-Za-z0-9_.-]", "_");
    final boolean isMinimal = "minimal".equalsIgnoreCase(layout);
    final boolean is58mm = "58mm".equalsIgnoreCase(paperSize);

    getBridge().executeOnMainThread(() -> {
      try {
        Context context = getActivity() != null ? getActivity() : getContext();
        PrintManager printManager = (PrintManager) context.getSystemService(Context.PRINT_SERVICE);
        if (printManager == null) {
          call.reject("Android PrintManager service is unavailable on this device.");
          return;
        }

        PrintAttributes.MediaSize mediaSize = isMinimal
            ? PrintAttributes.MediaSize.ISO_A4
            : is58mm
                ? new PrintAttributes.MediaSize("VWS_THERMAL_58MM", "Thermal 58mm", 2283, 11693)
                : new PrintAttributes.MediaSize("VWS_THERMAL_80MM", "Thermal 80mm", 3150, 11693);

        PrintAttributes attributes = new PrintAttributes.Builder()
            .setMediaSize(mediaSize)
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
            .setColorMode(isMinimal ? PrintAttributes.COLOR_MODE_COLOR : PrintAttributes.COLOR_MODE_MONOCHROME)
            .build();

        PrintDocumentAdapter adapter = new PrintDocumentAdapter() {
          @Override
          public void onLayout(
              PrintAttributes oldAttributes,
              PrintAttributes newAttributes,
              CancellationSignal cancellationSignal,
              LayoutResultCallback callback,
              Bundle extras) {
            if (cancellationSignal != null && cancellationSignal.isCanceled()) {
              callback.onLayoutCancelled();
              return;
            }
            PrintDocumentInfo info = new PrintDocumentInfo.Builder(safeJobName)
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                .setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN)
                .build();
            callback.onLayoutFinished(info, true);
          }

          @Override
          public void onWrite(
              PageRange[] pages,
              ParcelFileDescriptor destination,
              CancellationSignal cancellationSignal,
              WriteResultCallback callback) {
            if (cancellationSignal != null && cancellationSignal.isCanceled()) {
              callback.onWriteCancelled();
              return;
            }
            try (FileOutputStream out = new FileOutputStream(destination.getFileDescriptor())) {
              out.write(pdfBytes);
              out.flush();
              callback.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES });
            } catch (IOException ioEx) {
              callback.onWriteFailed(ioEx.getMessage());
            }
          }
        };

        printManager.print(safeJobName, adapter, attributes);

        JSObject result = new JSObject();
        result.put("started", true);
        result.put("jobName", safeJobName);
        result.put("layout", isMinimal ? "minimal" : "thermal");
        result.put("paperSize", is58mm ? "58mm" : "80mm");
        call.resolve(result);
      } catch (Exception ex) {
        call.reject("Unable to launch Android print job.", ex);
      }
    });
  }
}
