package com.dsdemo.shell;

import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.dsdemo.shell.voice.VoiceCallPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VoiceCallPlugin.class);
        super.onCreate(savedInstanceState);
        // 开发/局域网阶段允许从 https://localhost 页面连接 ws:// 网关（生产应使用 wss）。
        // 仅放开 WebView 混合内容，不影响 Android 系统网络配置。
        WebView webView = getBridge().getWebView();
        if (webView != null) {
            webView.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
    }
}
