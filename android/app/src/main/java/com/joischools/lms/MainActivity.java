package com.joischools.lms;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(JoisAlertsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
