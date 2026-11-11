package vip.maosi.weddingServer.security;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * JWT 白名单「跨 profile 一致性」校验。
 *
 * <p><b>为什么需要这个测试</b>：{@code jwt.white-list} 在 4 份 yaml 里各写了一遍
 * （基准 {@code application.yaml} + {@code application-dev/prod/test.yaml}），
 * 而 Spring 对 <b>list 类型不做合并、只做整体覆盖</b> —— 激活某个 profile 后，
 * 基准文件里的清单会被整份替换掉。于是「在基准文件里加了一条、忘了同步到 profile」
 * 这类改动<b>编译不报错、启动不报错、原有单测也不报错</b>，
 * 只在运行时表现为该接口莫名 401，且代码里看不出问题
 * （Controller 注释写着「公开读」、客户端也确实按 {@code auth:false} 调用）。
 *
 * <p>前科：新增 {@code /shake/state}（公开读，大屏与小程序首屏/重连都要用）与
 * {@code /bless/styles}（公开读）时只改了基准文件，test / dev / prod 三份全漏。
 * 现象是小程序拉摇一摇状态恒 401，且在控制台里只是一行不起眼的网络错误。
 *
 * <p>因此这里把「4 份必须完全一致」钉成断言：任何一份漏了或多了一条都会红。
 *
 * @author Alex（工程师）
 */
class JwtWhiteListConsistencyTest {

    /** 基准配置：其余 profile 以它为准。 */
    private static final String BASE = "application.yaml";

    /** 各环境 profile 配置（main/resources 两份 + test/resources 一份）。 */
    private static final List<String> PROFILES = List.of(
            "application-dev.yaml",
            "application-prod.yaml",
            "application-test.yaml");

    @SuppressWarnings("unchecked")
    private static List<String> whiteListOf(String resource) {
        try (InputStream in = JwtWhiteListConsistencyTest.class.getResourceAsStream("/" + resource)) {
            assertNotNull(in, "classpath 上读不到 " + resource);
            final Map<String, Object> root = new Yaml().load(in);
            final Map<String, Object> jwt = (Map<String, Object>) root.get("jwt");
            assertNotNull(jwt, resource + " 缺少 jwt 段");
            final List<String> list = (List<String>) jwt.get("white-list");
            assertNotNull(list, resource + " 缺少 jwt.white-list");
            return list;
        } catch (Exception e) {
            throw new IllegalStateException("解析 " + resource + " 失败", e);
        }
    }

    @Test
    @DisplayName("各 profile 不得漏掉基准 application.yaml 里的白名单条目")
    void profiles_shouldNotMissBaseEntries() {
        final List<String> base = whiteListOf(BASE);
        for (String profile : PROFILES) {
            final List<String> actual = whiteListOf(profile);
            final List<String> missing = new ArrayList<>();
            for (String entry : base) {
                if (!actual.contains(entry)) {
                    missing.add(entry);
                }
            }
            assertTrue(missing.isEmpty(),
                    profile + " 缺少白名单条目 " + missing
                            + "（yaml 的 list 是整体覆盖而非合并：基准里加了一条就必须同步到每个 profile）");
        }
    }

    @Test
    @DisplayName("各 profile 也不得比基准多出白名单条目（放行范围各环境必须一致）")
    void profiles_shouldNotHaveExtraEntries() {
        final List<String> base = whiteListOf(BASE);
        for (String profile : PROFILES) {
            final List<String> extra = new ArrayList<>();
            for (String entry : whiteListOf(profile)) {
                if (!base.contains(entry)) {
                    extra.add(entry);
                }
            }
            assertTrue(extra.isEmpty(),
                    profile + " 多出白名单条目 " + extra
                            + "（放行范围必须与基准一致，否则测试环境通过了、生产仍可能 401）");
        }
    }

    @Test
    @DisplayName("基准白名单含各互动玩法的公开读状态端点")
    void base_shouldContainPublicReadEndpoints() {
        final List<String> base = whiteListOf(BASE);
        // 这些端点都是「首屏 / 重连后据此对齐」的公开读，漏一条就恒 401
        for (String path : List.of("/shake/state", "/quiz/state", "/catch/state", "/vote/state")) {
            assertTrue(base.contains(path),
                    "基准配置缺少 " + path + " —— 它是公开读状态端点，"
                            + "大屏与小程序都要在首屏/重连后据此对齐");
        }
    }

    @Test
    @DisplayName("基准白名单含公众号域名校验文件（匿名 GET，不放行 = 校验永远失败）")
    void base_shouldContainMpVerifyFile() {
        final List<String> base = whiteListOf(BASE);
        assertTrue(base.contains("/MP_verify_*.txt"),
                "基准配置缺少 /MP_verify_*.txt —— 公众号「JS接口安全域名」的校验文件是匿名 GET，"
                        + "不放行会被 JwtAuthFilter 挡成 401，后台点保存永远提示校验失败");
    }

    @Test
    @DisplayName("基准白名单含宾客头像直读（大屏与小程序都无 USER Token）")
    void base_shouldContainAvatarRaw() {
        final List<String> base = whiteListOf(BASE);
        for (String path : List.of("/avatar/raw/**")) {
            assertTrue(base.contains(path),
                    "基准配置缺少 " + path + " —— 大屏弹幕与小程序「我的」都按直链取头像，"
                            + "两端都没有 USER Token，漏了就是满屏裂头像");
            assertTrue(base.contains(path),
                    "基准配置缺少 " + path + " —— 它是公开读状态端点，"
                            + "大屏与小程序都要在首屏/重连后据此对齐");
        }
    }
}
