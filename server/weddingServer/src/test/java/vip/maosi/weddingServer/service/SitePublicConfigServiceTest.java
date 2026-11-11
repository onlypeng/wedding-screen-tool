package vip.maosi.weddingServer.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.meta.TokenProp;

import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@link SitePublicConfigService#effectiveWithin1s()} 及其访问器
 * （{@link SitePublicConfigService#effectiveFeatures()} / {@link SitePublicConfigService#effectiveBlessEffect()}）
 * 的契约。
 *
 * <p>它存在的唯一理由是「让服务端的强制校验和下发到前端的开关同源」，
 * 所以必须锁住两件事：
 * <ol>
 *   <li><b>读的是 yaml + 管理台覆盖值</b>——管理台存的覆盖值只在这里被合并，
 *       从不回写 {@link SiteConfigProp}。只读配置对象的实现会让「管理台关掉开关」
 *       变成半失效：小程序入口没了，服务端照收上报；</li>
 *   <li><b>有短缓存</b>——{@code ShakeService} 每 500ms tick 一次，
 *       直接每次都调 {@code effective()} 等于每秒两次「读库 + 深合并 + 拼一整份配置」。</li>
 * </ol>
 *
 * <p>手法：{@code SiteSettingService} 用 {@code CALLS_REAL_METHODS} 造 ——
 * 只把 {@code rawOverride()} 换成常量，{@code mergeInto()} 跑真实实现，
 * 于是「yaml → 覆盖值」的合并顺序是被真的验证过的，而不是把桩再实现一遍。
 * （注意这种 mock 必须用 {@code doReturn().when()} 打桩：{@code when(mock.x())}
 * 会先真的执行一遍 {@code x()}，而它要去查库。）
 *
 * <p><b>读 surefire 报告时注意</b>：本类第一个跑到的用例会显示 9 秒左右，那是
 * Jackson / Mockito 的一次性类加载，不是被测代码慢 —— 稳态下 {@code effective()}
 * 只要十几到几十毫秒（同类的后两个用例就是实测值）。
 *
 * @author Alex（工程师，小程序↔大屏互动）
 */
class SitePublicConfigServiceTest {

    /** 管理台存下的覆盖值：关掉摇一摇，并把单轮时长改成 45 秒 */
    private static final String OVERRIDE =
            "{\"features\":{\"shakeGame\":false},\"mini\":{\"shake\":{\"durationSec\":45}}}";

    private SitePublicConfigService service;
    private SiteConfigProp config;
    private SiteSettingService settings;
    /** 可推进的时钟：缓存过期靠它验证，不靠 sleep */
    private final AtomicLong now = new AtomicLong(1_700_000_000_000L);

    @BeforeEach
    void setUp() {
        service = new SitePublicConfigService();
        config = new SiteConfigProp();
        // 真 mergeInto + 假 rawOverride（见类注释）
        settings = Mockito.mock(SiteSettingService.class, Mockito.CALLS_REAL_METHODS);
        Mockito.doReturn(OVERRIDE).when(settings).rawOverride();

        ReflectionTestUtils.setField(service, "siteConfigProp", config);
        ReflectionTestUtils.setField(service, "siteSettingService", settings);
        ReflectionTestUtils.setField(service, "tokenProp", new TokenProp());
        ReflectionTestUtils.setField(service, "mediaService", Mockito.mock(MediaService.class));
        service.setClock(now::get);
    }

    @Test
    @DisplayName("生效开关 = yaml 值 + 管理台覆盖值：配置对象上读不到覆盖，生效值必须读到")
    void mergesOverrideOnTopOfYaml() {
        // yaml 原值：摇一摇是开的（SiteConfigProp 的字段默认值）
        assertThat(config.getFeatures().isShakeGame()).isTrue();

        // 生效值：被管理台关掉了。其余开关不受影响（覆盖值里只写了这一个）
        PublicConfigDto.Features effective = service.effectiveFeatures();
        assertThat(effective.isShakeGame()).isFalse();
        assertThat(effective.isSendBullet()).isTrue();
        // 覆盖值里没写的开关必须保持开启：新建的游戏开关不该被别的配置改动带关
        assertThat(effective.isQuizGame()).isTrue();
        assertThat(effective.isCatchGame()).isTrue();
        assertThat(effective.isVoteGame()).isTrue();
    }

    @Test
    @DisplayName("生效的单轮时长也走覆盖值：管理台改了之后服务端轮次必须跟着变")
    void shakeDurationFollowsOverride() {
        // yaml 里是 30，生效值被管理台改成了 45
        assertThat(config.getMini().getShake().getDurationSec()).isEqualTo(30);
        assertThat(service.effectiveWithin1s().getMini().getShake().getDurationSec()).isEqualTo(45);
    }

    @Test
    @DisplayName("没有覆盖值时回落 yaml：不要把「没配过」误判成「关掉了」")
    void fallsBackToYamlWhenNoOverride() {
        Mockito.doReturn(null).when(settings).rawOverride();

        assertThat(service.effectiveFeatures().isShakeGame()).isTrue();
        assertThat(service.effectiveWithin1s().getMini().getShake().getDurationSec()).isEqualTo(30);
    }

    @Test
    @DisplayName("Ttl 内复用同一份、越过 Ttl 才重建：tick 每 500ms 都会问一次，不能每次都重拼配置")
    void cachesWithinTtl() {
        PublicConfigDto first = service.effectiveWithin1s();

        // ttl 未到：命中缓存，返回的是同一个实例
        now.addAndGet(SitePublicConfigService.EFFECTIVE_TTL_MS - 1);
        assertThat(service.effectiveWithin1s()).isSameAs(first);

        // 越过 ttl：重建（值可以一样，但必须是新的一份，否则管理台的改动永远读不到）
        now.addAndGet(1);
        assertThat(service.effectiveWithin1s()).isNotSameAs(first);
    }

    /**
     * 占位密钥必须判成「未配置」。
     *
     * <p>前科：`application-test.yaml` 里写的是 `test-mini-appid` —— 非空串让
     * `isNotBlank` 一路放行，于是**启动自检不报**、`wechatEnabled` 还被置成 true，
     * 直到小程序真去登录才由微信回 `errcode 40013 invalid appid`，
     * 而小程序侧只看到「静默登录失败，请重试」，从现象完全看不出是配置问题。
     */
    @Test
    @DisplayName("占位密钥不算已配置：test- 前缀 / 全 x 模板都判 false，真值形态必须判 true")
    void placeholderCredentialsAreNotConfigured() {
        TokenProp tp = new TokenProp();
        TokenProp.Wechat wechat = new TokenProp.Wechat();
        tp.setWechat(wechat);
        ReflectionTestUtils.setField(service, "tokenProp", tp);

        // ① 占位：非空，但一眼不是真值
        wechat.miniProgram = mini("test-mini-appid", "test-mini-secret");
        wechat.publicProgram = publicProgram("test-public-appid", "test-public-secret");
        assertThat(service.isWechatConfigured()).isFalse();

        // ② 模板填充：全 x
        wechat.miniProgram = mini("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
        wechat.publicProgram = publicProgram("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
        assertThat(service.isWechatConfigured()).isFalse();

        // ③ 真值形态（wx 开头 + 32 位 secret）：必须判 true —— 别把真值误判成占位
        wechat.miniProgram = mini("wx1234567890abcdef", "0123456789abcdef0123456789abcdef");
        wechat.publicProgram = publicProgram("wxabcdef1234567890", "fedcba9876543210fedcba9876543210");
        assertThat(service.isWechatConfigured()).isTrue();

        // ④ 只配好一边也不算：登录用小程序那套，分享用公众号那套
        wechat.publicProgram = publicProgram("test-public-appid", "test-public-secret");
        assertThat(service.isWechatConfigured()).isFalse();
    }

    @Test
    @DisplayName("小程序凭证判定独立于公众号：只配小程序时，登录可用但四件套仍算未配齐")
    void miniProgramConfiguredIsIndependentOfPublicProgram() {
        TokenProp tp = new TokenProp();
        TokenProp.Wechat wechat = new TokenProp.Wechat();
        tp.setWechat(wechat);
        ReflectionTestUtils.setField(service, "tokenProp", tp);

        // 只配小程序真值、公众号还是占位：登录（/wx/silentLogin）是能通的
        wechat.miniProgram = mini("wx1234567890abcdef", "0123456789abcdef0123456789abcdef");
        wechat.publicProgram = publicProgram("test-public-appid", "test-public-secret");
        assertThat(service.isMiniProgramConfigured()).isTrue();
        assertThat(service.isWechatConfigured()).isFalse();

        // 反过来：只有公众号，小程序登录必须判不可用
        wechat.miniProgram = mini("test-mini-appid", "test-mini-secret");
        wechat.publicProgram = publicProgram("wxabcdef1234567890", "fedcba9876543210fedcba9876543210");
        assertThat(service.isMiniProgramConfigured()).isFalse();
        assertThat(service.isWechatConfigured()).isFalse();

        // 两边都没配（tokenProp 里根本没有 wechat）也不能 NPE
        ReflectionTestUtils.setField(service, "tokenProp", new TokenProp());
        assertThat(service.isMiniProgramConfigured()).isFalse();
    }

    private static TokenProp.Wechat.MiniProgram mini(String appId, String appSecret) {
        TokenProp.Wechat.MiniProgram m = new TokenProp.Wechat.MiniProgram();
        m.appId = appId;
        m.appSecret = appSecret;
        return m;
    }

    private static TokenProp.Wechat.PublicProgram publicProgram(String appId, String appSecret) {
        TokenProp.Wechat.PublicProgram p = new TokenProp.Wechat.PublicProgram();
        p.appId = appId;
        p.appSecret = appSecret;
        return p;
    }
}
