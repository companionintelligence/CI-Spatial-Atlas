package com.companionintelligence.atlas;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Opens the optional in-package driving screen. Only a tap in that screen starts GPS. */
@CapacitorPlugin(name = "OfflineDrive")
public final class DrivePlugin extends Plugin {
    private Intent target() {
        return new Intent().setClassName(getActivity(), "com.companionintelligence.navigation.DriveActivity");
    }

    @PluginMethod
    public void available(PluginCall call) {
        JSObject result = new JSObject();
        result.put("enabled", target().resolveActivity(getContext().getPackageManager()) != null);
        call.resolve(result);
    }

    @PluginMethod
    public void open(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            String url = getBridge().getWebView().getUrl();
            Uri page = url == null ? Uri.EMPTY : Uri.parse(url);
            if (!"https".equals(page.getScheme()) || !"localhost".equals(page.getHost()) ||
                page.getPort() != -1 || !getActivity().hasWindowFocus()) {
                call.reject("Open from the local app");
                return;
            }
            Intent intent = target();
            for (String name : new String[]{"origin", "destination"}) {
                String value = call.getString(name);
                if (value != null && value.length() <= 160) intent.putExtra(name, value);
            }
            try {
                getActivity().startActivity(intent);
                call.resolve();
            } catch (RuntimeException unavailable) {
                call.reject("No installed driving map");
            }
        });
    }
}
