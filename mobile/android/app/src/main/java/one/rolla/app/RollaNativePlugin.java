package one.rolla.app;

import android.content.pm.ActivityInfo;
import android.os.Build;
import android.provider.Settings;
import android.view.OrientationEventListener;
import android.view.Window;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;
import java.security.GeneralSecurityException;
import org.json.JSONObject;

/** What Rolla's interface asks of the phone (the RollaNative interface in mobile/src/main.ts). */
@CapacitorPlugin(name = "RollaNative")
public class RollaNativePlugin extends Plugin {

    /** Waits for the phone to be held upright after full screen. */
    private OrientationEventListener upright;

    @PluginMethod
    public void deviceName(PluginCall call) {
        // The name the person gave the phone, or its model.
        String name = Settings.Global.getString(getContext().getContentResolver(), Settings.Global.DEVICE_NAME);
        call.resolve(new JSObject().put("name", name == null || name.isEmpty() ? Build.MODEL : name));
    }

    @PluginMethod
    public void loadPairing(PluginCall call) {
        String value = new PairingStore(getContext()).load();
        call.resolve(new JSObject().put("value", value == null ? JSONObject.NULL : value));
    }

    @PluginMethod
    public void savePairing(PluginCall call) {
        try {
            new PairingStore(getContext()).save(call.getString("value"));
            call.resolve();
        } catch (GeneralSecurityException | java.io.IOException error) {
            call.reject("The pairing couldn't be saved on this phone.", error);
        }
    }

    @PluginMethod
    public void scan(PluginCall call) {
        GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).enableAutoZoom().build();
        GmsBarcodeScanning.getClient(getActivity(), options)
            .startScan()
            .addOnSuccessListener(code -> {
                if (code.getRawValue() == null) call.reject("That code couldn't be read. Type the code instead.");
                else call.resolve(new JSObject().put("text", code.getRawValue()));
            })
            .addOnCanceledListener(() -> call.resolve(new JSObject().put("cancelled", true)))
            // No Google Play services, or it is still getting the scanner.
            .addOnFailureListener(error -> call.reject("The scanner isn't ready on this phone. Try again in a minute, or type the code instead.", error));
    }

    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    /**
     * A video over the whole screen is sideways. Capacitor's SystemBars hides the bars (mobile/src/main.ts).
     * Leaving it turns the screen upright, even with the phone still held sideways, and lets the
     * phone's own rotation decide again once it is held upright.
     */
    @PluginMethod
    public void fullScreen(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (upright == null) upright = new OrientationEventListener(getContext()) {
                @Override
                public void onOrientationChanged(int degrees) {
                    if (degrees == ORIENTATION_UNKNOWN || (degrees > 20 && degrees < 340)) return;
                    disable();
                    getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                }
            };
            upright.disable();
            if (on) getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            else if (!upright.canDetectOrientation()) getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            else {
                getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
                upright.enable();
            }
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (upright != null) upright.disable();
    }
}
