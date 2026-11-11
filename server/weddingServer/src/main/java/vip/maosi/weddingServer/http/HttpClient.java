package vip.maosi.weddingServer.http;

import lombok.extern.slf4j.Slf4j;
import okhttp3.*;
import org.springframework.lang.NonNull;
import org.springframework.lang.Nullable;
import vip.maosi.weddingServer.util.JsonUtils;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.time.Duration;
import java.util.Collections;
import java.util.Map;

@Slf4j
public class HttpClient {
    public static final MediaType JSON = MediaType.get("application/json;charset=utf-8");
    public static final MediaType FORM = MediaType.get("application/x-www-form-urlencoded");

    private static final HttpClient INSTANCE = new HttpClient();

    /**
     * 出站客户端。★ 2026-11-05：支持走**固定出口 IP 的 HTTP 代理**，专治「家宽动态 IP + 公众号」。
     *
     * <p>微信的 IP 白名单校验的是「调用接口那台机器的**出口 IP**」，与域名解析无关。
     * 家庭宽带 IP 一天变几次，白名单里填的 IP 隔天就失效；而公众号后台改白名单
     * 要管理员扫码、也没有开放 API ⇒ 动态 IP 直连这条路是死的。
     *
     * <p>但微信只要求「出口 IP 固定」，不要求「你自己就是那个 IP」。所以只要有一台
     * 带固定公网 IP 的云主机跑 squid/tinyproxy，本机所有微信请求走它出去，
     * 白名单只登记那台机器的 IP —— 家里 IP 怎么变都无所谓。
     *
     * <p>配置（任一，环境变量优先）：
     * <pre>
     *   WX_API_PROXY=http://1.2.3.4:3128      # 可省略 http://
     *   WX_API_PROXY_AUTH=user:pass           # 代理要认证时才填
     *   或 -Dwx.api.proxy=… / -Dwx.api.proxy.auth=…
     * </pre>
     *
     * <p>只影响微信接口：这个客户端全仓只被 {@code service/wx/*} 使用，
     * 不会把图片上传、静态图那些流量也绕进代理。
     */
    public final OkHttpClient client = buildClient();

    private static OkHttpClient buildClient() {
        OkHttpClient.Builder builder = new OkHttpClient.Builder()
                .callTimeout(Duration.ofSeconds(60));

        String raw = firstNonBlank(System.getProperty("wx.api.proxy"), System.getenv("WX_API_PROXY"));
        if (raw == null) return builder.build();

        String auth = firstNonBlank(System.getProperty("wx.api.proxy.auth"), System.getenv("WX_API_PROXY_AUTH"));
        try {
            HttpUrl url = HttpUrl.get(raw.contains("://") ? raw : "http://" + raw);
            if (url.host() == null || url.port() <= 0) throw new IllegalArgumentException("缺少 host/port");
            /*
              支持 http:// 与 socks5:// 两种。
              **socks5 是为了 `ssh -D` 这条路**：云主机上什么都不用装，本机跑
              `ssh -f -N -D 1080 root@<云主机>`，再设 `WX_API_PROXY=socks5://127.0.0.1:1080`，
              微信看到的出口 IP 就是那台云主机 —— 比装 squid/tinyproxy 省事得多。
            */
            boolean socks = url.scheme().toLowerCase().startsWith("socks");
            builder.proxy(new Proxy(socks ? Proxy.Type.SOCKS : Proxy.Type.HTTP,
                    new InetSocketAddress(url.host(), url.port())));
            // SOCKS 的认证不走 Proxy-Authorization，这里只对 HTTP 代理生效
            if (!socks && auth != null && auth.contains(":")) {
                String user = auth.substring(0, auth.indexOf(':'));
                String pass = auth.substring(auth.indexOf(':') + 1);
                builder.proxyAuthenticator((route, response) -> response.request().newBuilder()
                        .header("Proxy-Authorization", Credentials.basic(user, pass))
                        .build());
            }
            // 只打 host:port，不打完整串（代理地址也可能带凭证）
            log.warn("微信接口将经出口代理 {} 发出 —— 公众号 IP 白名单请登记**该代理**的出口 IP，而不是本机 IP",
                    url.host() + ":" + url.port());
        } catch (Exception e) {
            log.error("WX_API_PROXY 无法解析（{}），已忽略，按直连处理", raw);
        }
        return builder.build();
    }

    private static String firstNonBlank(String a, String b) {
        if (a != null && !a.isBlank()) return a.trim();
        if (b != null && !b.isBlank()) return b.trim();
        return null;
    }

    public static HttpClient get() {
        return INSTANCE;
    }

    @Nullable
    public String jsonPost(String url, @NonNull Map<String, ? extends Object> params) throws IOException {
        RequestBody requestBody = RequestBody.create(JsonUtils.toJson(params), JSON);
        Request request = new Request.Builder()
                .url(url)
                .post(requestBody)
                .build();
        try (Response response = client.newCall(request).execute()) {
            if (response.code() == HttpURLConnection.HTTP_OK) {
                ResponseBody responseBody = response.body();
                return responseBody != null ? responseBody.string() : null;
            }
        }
        return null;
    }

    @Nullable
    public String get(String url) throws IOException {
        return get(url, Collections.emptyMap());
    }

    @Nullable
    public String get(String url, @NonNull Map<String, ? extends Object> params) throws IOException {
        HttpUrl.Builder urlBuilder = HttpUrl.get(url).newBuilder();
        params.forEach((k, v) -> urlBuilder.setQueryParameter(k, v.toString()));
        HttpUrl httpUrl = urlBuilder.build();
        Request request = new Request.Builder()
                .url(httpUrl)
                .get()
                .build();
        try (Response response = client.newCall(request).execute()) {
            if (response.code() == HttpURLConnection.HTTP_OK) {
                ResponseBody responseBody = response.body();
                return responseBody != null ? responseBody.string() : null;
            }
        }
        return null;
    }
}
