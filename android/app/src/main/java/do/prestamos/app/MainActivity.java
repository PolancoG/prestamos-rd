package do.prestamos.app;

import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Financial records: block screenshots, screen recording and the
        // snapshot shown in the app switcher. Files can still be shared
        // through the normal share/download flow.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }
}
