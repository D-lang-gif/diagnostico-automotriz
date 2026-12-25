package mx.rmv.diagnostico;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DiagTransportPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
