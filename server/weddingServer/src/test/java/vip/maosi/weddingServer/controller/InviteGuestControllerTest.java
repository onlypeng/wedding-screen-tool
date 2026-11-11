package vip.maosi.weddingServer.controller;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.dto.PublicConfigDto;
import vip.maosi.weddingServer.service.InviteRsvpService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.util.AccessCodeCrypto;

/**
 * RSVP 宾客端控制器：身份头校验、开关服务端强制、汇总口径。
 *
 * <p><b>为什么值得单测</b>：这两个拒绝分支都是「静默失败」型 ——
 * 缺 {@code X-Guest-Key} 时若不当场拒绝，请求会带着 null 落库，
 * 表现是「提交成功但管理台看不到人」；开关不强制则客户端绕过后照收。
 * 两者在空库手动点一遍都未必撞得上，必须先钉住。
 *
 * <p>standalone MockMvc（不过 filter）：这三个端点在 jwt.white-list 里，
 * 真实链路就没有 JwtAuthFilter 这一环，测试环境如实反映。
 */
class InviteGuestControllerTest {

    private InviteRsvpService rsvpService;
    private SitePublicConfigService configService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        rsvpService = mock(InviteRsvpService.class);
        when(rsvpService.submit(any(), any(), any(), any(), any())).thenReturn(true);

        configService = mock(SitePublicConfigService.class);
        when(configService.effectiveInvite()).thenReturn(new PublicConfigDto.Invite());

        InviteGuestController controller = new InviteGuestController();
        ReflectionTestUtils.setField(controller, "inviteRsvpService", rsvpService);
        ReflectionTestUtils.setField(controller, "sitePublicConfigService", configService);

        mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    @DisplayName("POST /invite/rsvp：缺 X-Guest-Key → code -1，且不落库")
    void submit_missingGuestKey_rejected() throws Exception {
        mockMvc.perform(post("/invite/rsvp")
                        .contentType("application/json")
                        .content("{\"name\":\"张三\",\"attend\":\"yes\",\"count\":2}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
        verify(rsvpService, never()).submit(any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("POST /invite/rsvp：guest key 格式不对（太短/含非法字符/超长）→ code -1")
    void submit_badGuestKeyFormat_rejected() throws Exception {
        for (String bad : new String[] { "short", "有空格的中文key", "a".repeat(65) }) {
            mockMvc.perform(post("/invite/rsvp")
                            .header("X-Guest-Key", bad)
                            .contentType("application/json")
                            .content("{\"name\":\"张三\",\"attend\":\"yes\",\"count\":2}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(-1));
        }
        verify(rsvpService, never()).submit(any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("POST /invite/rsvp：rsvpEnabled=false → 服务端拒收（前端不渲染只是体验层）")
    void submit_disabledByConfig_rejected() throws Exception {
        when(configService.effectiveInvite()).thenReturn(new PublicConfigDto.Invite().setRsvpEnabled(false));

        mockMvc.perform(post("/invite/rsvp")
                        .header("X-Guest-Key", "guestkey12345")
                        .contentType("application/json")
                        .content("{\"name\":\"张三\",\"attend\":\"yes\",\"count\":2}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
        verify(rsvpService, never()).submit(any(), any(), any(), any(), any());
    }

    @Test
    @DisplayName("POST /invite/rsvp：合法请求 → 200 且落库（含 count 透传）")
    void submit_ok() throws Exception {
        mockMvc.perform(post("/invite/rsvp")
                        .header("X-Guest-Key", "guestkey12345")
                        .contentType("application/json")
                        .content("{\"name\":\"张三\",\"attend\":\"yes\",\"count\":2,\"note\":\"祝福\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
        verify(rsvpService).submit(eq("guestkey12345"), eq("张三"), eq("yes"), eq(2), eq("祝福"));
    }

    @Test
    @DisplayName("GET /invite/rsvp/summary：返回 confirmed/people（C 端汇总行契约）")
    void summary_shape() throws Exception {
        InviteRsvpService.InviteRsvpStat stat = new InviteRsvpService.InviteRsvpStat();
        stat.total = 5;
        stat.yes = 3;
        stat.unsure = 1;
        stat.no = 1;
        stat.people = 9;
        when(rsvpService.stat()).thenReturn(stat);

        mockMvc.perform(get("/invite/rsvp/summary"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.confirmed").value(3))
                .andExpect(jsonPath("$.data.people").value(9))
                .andExpect(jsonPath("$.data.unsure").value(1))
                .andExpect(jsonPath("$.data.absent").value(1))
                .andExpect(jsonPath("$.data.total").value(5));
    }

    @Test
    @DisplayName("GET /invite/rsvp/mine：合法 key → 查我的回执；无 key → 不查库也不报错")
    void mine_withAndWithoutKey() throws Exception {
        mockMvc.perform(get("/invite/rsvp/mine").header("X-Guest-Key", "guestkey12345"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
        verify(rsvpService).mine("guestkey12345");

        mockMvc.perform(get("/invite/rsvp/mine"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
        // 不带 key ⇒ 提前返回、不查库。用 times(1) 而不是 never()：
        // 上面合法 key 已经调用过一次，这里要钉的是「第二次没有新增调用」。
        verify(rsvpService, times(1)).mine(any());
    }
    // ---------------------------------------------------------------- 私密锁（/invite/unlock）
    //
    // ★ 每个用例带不同的 X-Forwarded-For：限流计数是进程级静态 Map，
    //   共用 127.0.0.1 会让用例之间互相消耗配额（先跑的用例把后面的限住）。

    @Test
    @DisplayName("POST /invite/unlock：没配口令 → 直接放行（页面据此不弹门）")
    void unlock_noCodeConfigured_shouldPass() throws Exception {
        // setUp 里 effectiveInvite() 的 accessCodeHash 默认 "" = 没锁
        mockMvc.perform(post("/invite/unlock")
                        .header("X-Forwarded-For", "10.1.0.1")
                        .contentType("application/json")
                        .content("{\"code\":\"whatever\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(true));
    }

    @Test
    @DisplayName("POST /invite/unlock：口令正确（含首尾空格）→ true；错误 → code -2")
    void unlock_shouldCompareAgainstStoredHash() throws Exception {
        PublicConfigDto.Invite invite = new PublicConfigDto.Invite();
        invite.setAccessCodeHash(AccessCodeCrypto.hash("5201314"));
        when(configService.effectiveInvite()).thenReturn(invite);

        mockMvc.perform(post("/invite/unlock")
                        .header("X-Forwarded-For", "10.1.0.2")
                        .contentType("application/json")
                        .content("{\"code\":\" 5201314 \"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(true));

        mockMvc.perform(post("/invite/unlock")
                        .header("X-Forwarded-For", "10.1.0.3")
                        .contentType("application/json")
                        .content("{\"code\":\"000000\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-2));
    }

    @Test
    @DisplayName("POST /invite/unlock：空口令 → code -1（不进限流计数）")
    void unlock_emptyCode_shouldReject() throws Exception {
        PublicConfigDto.Invite invite = new PublicConfigDto.Invite();
        invite.setAccessCodeHash(AccessCodeCrypto.hash("5201314"));
        when(configService.effectiveInvite()).thenReturn(invite);

        mockMvc.perform(post("/invite/unlock")
                        .header("X-Forwarded-For", "10.1.0.4")
                        .contentType("application/json")
                        .content("{\"code\":\"\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("POST /invite/unlock：同一 IP 60 秒超 6 次 → code -3（4 位口令暴力防护）")
    void unlock_rateLimited_afterSixTries() throws Exception {
        PublicConfigDto.Invite invite = new PublicConfigDto.Invite();
        invite.setAccessCodeHash(AccessCodeCrypto.hash("5201314"));
        when(configService.effectiveInvite()).thenReturn(invite);

        String ip = "10.1.0.5";
        for (int i = 0; i < 6; i++) {
            mockMvc.perform(post("/invite/unlock")
                            .header("X-Forwarded-For", ip)
                            .contentType("application/json")
                            .content("{\"code\":\"wrong\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.code").value(-2));
        }
        // 第 7 次：不管对错，先被限流挡下
        mockMvc.perform(post("/invite/unlock")
                        .header("X-Forwarded-For", ip)
                        .contentType("application/json")
                        .content("{\"code\":\"5201314\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-3));
    }
}
