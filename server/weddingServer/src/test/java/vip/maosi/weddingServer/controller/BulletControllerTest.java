package vip.maosi.weddingServer.controller;

import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import org.apache.commons.lang3.tuple.Pair;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.domain.Bullet;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.BulletService;
import vip.maosi.weddingServer.service.UserService;
import vip.maosi.weddingServer.service.wx.WXService;
import vip.maosi.weddingServer.service.wx.WeMsgCheck;
import vip.maosi.weddingServer.support.TestSecurityHelper;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.util.Date;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link BulletController} 契约测试（MockMvc + Mock Service + 真实 JwtAuthFilter）。
 *
 * @author Alex（工程师）
 */
class BulletControllerTest {

    private MockMvc mockMvc;

    private BulletService bulletService;
    private UserService userService;
    private WXService wxService;
    private SessionManagerUtils sessionManagerUtils;
    /** P1 新依赖：弹幕运行时开关（真实内存态实例，测试里可切换） */
    private vip.maosi.weddingServer.meta.SiteRuntimeState siteRuntimeState;
    /** F3 新依赖：发送预校验（长度/频率）；注入合成时钟，测试无需 sleep */
    private vip.maosi.weddingServer.service.BulletSendGuard sendGuard;
    private final java.util.concurrent.atomic.AtomicLong clock =
            new java.util.concurrent.atomic.AtomicLong(1_000_000L);

    @BeforeEach
    void setUp() {
        clock.set(1_000_000L);
        bulletService = Mockito.mock(BulletService.class);
        userService = Mockito.mock(UserService.class);
        wxService = Mockito.mock(WXService.class);
        sessionManagerUtils = Mockito.mock(SessionManagerUtils.class);
        WeMsgCheck weMsgCheck = Mockito.mock(WeMsgCheck.class);
        siteRuntimeState = new vip.maosi.weddingServer.meta.SiteRuntimeState();

        sendGuard = new vip.maosi.weddingServer.service.BulletSendGuard();
        sendGuard.setClock(clock::get);

        BulletController controller = new BulletController();
        ReflectionTestUtils.setField(controller, "bulletService", bulletService);
        ReflectionTestUtils.setField(controller, "userService", userService);
        ReflectionTestUtils.setField(controller, "wxService", wxService);
        ReflectionTestUtils.setField(controller, "sessionManagerUtils", sessionManagerUtils);
        ReflectionTestUtils.setField(controller, "weMsgCheck", weMsgCheck);
        // P1 新依赖：弹幕运行时开关（内存态，默认开放）
        ReflectionTestUtils.setField(controller, "siteRuntimeState", siteRuntimeState);
        // F3 新依赖：发送预校验（合成时钟）
        ReflectionTestUtils.setField(controller, "sendGuard", sendGuard);

        // 广播默认成功（部分用例覆写）
        when(sessionManagerUtils.sendMessageToAll(anyString(), anyString(), anyString(), any(DefinedCode.class)))
                .thenReturn(Pair.of(0, "全部发送完成"));

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    @Test
    @DisplayName("sendBullet 成功应落库并广播弹幕（code=1）")
    void sendBullet_success_shouldBroadcast() throws Exception {
        String openid = "openid-u1";
        String token = TestSecurityHelper.userToken(openid, 1);
        User user = new User().setId(1).setOpenid(openid).setNickName("张三").setAvatarUrl("http://a").setBan(false);
        when(wxService.getUser(openid)).thenReturn(user);
        when(bulletService.save(any(Bullet.class))).thenReturn(true);
        when(sessionManagerUtils.sendMessageToAll(anyString(), anyString(), anyString(), any(DefinedCode.class)))
                .thenReturn(Pair.of(0, "全部发送完成"));

        mockMvc.perform(get("/bullet/sendBullet")
                        .param("text", "新婚快乐~")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").value("发送成功"));

        verify(sessionManagerUtils).sendMessageToAll(eq("WEDDING_SHOW"), eq("发送弹幕"), anyString(), eq(DefinedCode.BULLET));
    }

    @Test
    @DisplayName("sendBullet 用户已禁用 → code = -3")
    void sendBullet_bannedUser_shouldReturnMinus3() throws Exception {
        String openid = "openid-banned";
        String token = TestSecurityHelper.userToken(openid, 9);
        User user = new User().setId(9).setOpenid(openid).setBan(true);
        when(wxService.getUser(openid)).thenReturn(user);

        mockMvc.perform(get("/bullet/sendBullet")
                        .param("text", "hi")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-3))
                .andExpect(jsonPath("$.msg").value("用户已禁用"));
    }

    @Test
    @DisplayName("getBulletsByOpenid 用户不存在 → code = -1")
    void getBulletsByOpenid_userNotFound_shouldReturnMinus1() throws Exception {
        String openid = "openid-none";
        String token = TestSecurityHelper.userToken(openid, 99);
        when(wxService.getUser(openid)).thenReturn(null);

        mockMvc.perform(get("/bullet/getBulletsByOpenid")
                        .param("pageNum", "1")
                        .param("pageSize", "10")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value("用户不存在"));
    }

    @Test
    @DisplayName("getBulletsByOpenid 成功返回分页 records/total")
    void getBulletsByOpenid_success_shouldReturnPage() throws Exception {
        String openid = "openid-u1";
        String token = TestSecurityHelper.userToken(openid, 1);
        User user = new User().setId(1).setOpenid(openid);
        when(wxService.getUser(openid)).thenReturn(user);

        Bullet bullet = new Bullet().setId(1).setDate(new Date()).setUid(1).setText("新婚快乐~");
        Page<Bullet> page = new Page<>(1, 10);
        page.setRecords(List.of(bullet));
        page.setTotal(1);
        when(bulletService.page(any(), any())).thenReturn(page);

        mockMvc.perform(get("/bullet/getBulletsByOpenid")
                        .param("pageNum", "1")
                        .param("pageSize", "10")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.records[0].text").value("新婚快乐~"))
                .andExpect(jsonPath("$.data.total").value(1));
    }

    @Test
    @DisplayName("sendBullet 运行态弹幕开关关闭 → 拒收 code = -5（docs/06 §4.7，Q12）")
    void sendBullet_switchOff_shouldReject() throws Exception {
        String openid = "openid-u1";
        String token = TestSecurityHelper.userToken(openid, 1);
        User user = new User().setId(1).setOpenid(openid).setNickName("张三").setBan(false);
        when(wxService.getUser(openid)).thenReturn(user);
        // 关闭运行态开关后，即使用户正常也应拒收，且不落库、不广播
        siteRuntimeState.setBulletEnabled(false);

        mockMvc.perform(get("/bullet/sendBullet")
                        .param("text", "新婚快乐~")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-5))
                .andExpect(jsonPath("$.msg").value("弹幕已关闭"));

        Mockito.verifyNoInteractions(bulletService);
    }

    // ------------------------------------------------------------------
    //  F3：长度 / 频率预校验（服务端强制）
    // ------------------------------------------------------------------

    @Test
    @DisplayName("sendBullet 超长（>60 字）→ 拒收 code = -6，不落库不广播")
    void sendBullet_overLength_shouldReject() throws Exception {
        String openid = "openid-long";
        String token = TestSecurityHelper.userToken(openid, 2);
        User user = new User().setId(2).setOpenid(openid).setNickName("张三").setBan(false);
        when(wxService.getUser(openid)).thenReturn(user);

        String text = "新".repeat(61); // 61 字，超过 60 上限
        mockMvc.perform(get("/bullet/sendBullet")
                        .param("text", text)
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-6))
                .andExpect(jsonPath("$.msg").value("内容最多 60 字"));

        Mockito.verify(bulletService, Mockito.never()).save(any(Bullet.class));
        Mockito.verify(sessionManagerUtils, Mockito.never())
                .sendMessageToAll(anyString(), anyString(), any(), any(DefinedCode.class));
    }

    @Test
    @DisplayName("sendBullet 2 秒内连发 → 第二次拒收 code = -7")
    void sendBullet_tooFast_shouldReject() throws Exception {
        String openid = "openid-fast";
        String token = TestSecurityHelper.userToken(openid, 3);
        User user = new User().setId(3).setOpenid(openid).setNickName("张三").setBan(false);
        when(wxService.getUser(openid)).thenReturn(user);
        when(bulletService.save(any(Bullet.class))).thenReturn(true);

        // 第一次：放行并落库
        mockMvc.perform(get("/bullet/sendBullet")
                        .param("text", "第一句祝福")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        // 只过了 1.5 秒 → 第二次拒绝
        clock.set(1_000_000L + 1500L);
        mockMvc.perform(get("/bullet/sendBullet")
                        .param("text", "第二句祝福")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-7))
                .andExpect(jsonPath("$.msg").value("发得太快啦，歇一下~"));

        // 只成功落库一次
        Mockito.verify(bulletService, Mockito.times(1)).save(any(Bullet.class));
    }

    @Test
    @DisplayName("sendBullet 间隔 ≥ 2 秒 → 放行")
    void sendBullet_enoughInterval_shouldPass() throws Exception {
        String openid = "openid-slow";
        String token = TestSecurityHelper.userToken(openid, 4);
        User user = new User().setId(4).setOpenid(openid).setNickName("张三").setBan(false);
        when(wxService.getUser(openid)).thenReturn(user);
        when(bulletService.save(any(Bullet.class))).thenReturn(true);

        mockMvc.perform(get("/bullet/sendBullet")
                        .param("text", "第一句祝福")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        // 过了 2.5 秒 → 第二次放行
        clock.set(1_000_000L + 2500L);
        mockMvc.perform(get("/bullet/sendBullet")
                        .param("text", "第二句祝福")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        Mockito.verify(bulletService, Mockito.times(2)).save(any(Bullet.class));
    }
}
