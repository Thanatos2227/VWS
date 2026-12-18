package com.vetri.watersolutions;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VwsDownloadNotificationPlugin.class);
        registerPlugin(VwsThermalPrintPlugin.class);
        registerPlugin(VwsCallLogPlugin.class);
        registerPlugin(VwsWhatsAppSharePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
