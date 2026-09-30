package vip.maosi.weddingServer.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.domain.Media;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.MediaService;
import vip.maosi.weddingServer.support.TestSecurityHelper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link MediaController} 时长回填契约测试（docs/08 §2.3 #16/#17 + §8.2 SC2-BE-1）。
 * 覆盖：/media/duration/pending 与 /media/duration 的鉴权（401/403/ADMIN 200）、
 * 待回填清单、幂等只增不改语义。
 *
 * @author Alex（工程师，SC2-BE-1）
 */
class MediaDurationTest {

    private MockMvc mockMvc;

    private MediaService mediaService;

    @BeforeEach
    void setUp() {
        mediaService = Mockito.mock(MediaService.class);
        MediaController controller = new MediaController();
        ReflectionTestUtils.setField(controller, "mediaService", mediaService);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    private String admin() {
        return TestSecurityHelper.bearer(TestSecurityHelper.adminToken());
    }

    // ------------------------------------------------------------------
    //  待回填清单
    // ------------------------------------------------------------------

    @Test
    @DisplayName("/media/duration/pending 无 Token → HTTP 401")
    void pending_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(get("/media/duration/pending")).andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("/media/duration/pending USER Token → HTTP 403（需 ADMIN）")
    void pending_userToken_shouldReturn403() throws Exception {
        String userToken = TestSecurityHelper.userToken("openid-u1", 1);
        mockMvc.perform(get("/media/duration/pending")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(userToken)))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("/media/duration/pending ADMIN → 200 返回待回填 id 清单")
    void pending_admin_returnsIds() throws Exception {
        when(mediaService.listMissingDurationIds(null)).thenReturn(java.util.List.of(5, 6));
        mockMvc.perform(get("/media/duration/pending").header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data[0]").value(5))
                .andExpect(jsonPath("$.data[1]").value(6));
    }

    // ------------------------------------------------------------------
    //  补报时长
    // ------------------------------------------------------------------

    @Test
    @DisplayName("/media/duration 无 Token → HTTP 401")
    void report_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(post("/media/duration").param("id", "5").param("durationMs", "3000"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("/media/duration：资源不存在 → code = -1")
    void report_missing_shouldReject() throws Exception {
        when(mediaService.getById(404)).thenReturn(null);
        mockMvc.perform(post("/media/duration").param("id", "404").param("durationMs", "3000")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("/media/duration：已有时长 → 幂等忽略（不覆盖）")
    void report_existingDuration_isIdempotent() throws Exception {
        Media media = new Media();
        media.setId(5);
        media.setDurationMs(9000L);
        when(mediaService.getById(5)).thenReturn(media);

        mockMvc.perform(post("/media/duration").param("id", "5").param("durationMs", "3000")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已有时长，忽略本次上报"));

        Mockito.verify(mediaService, Mockito.never()).setDurationMs(eq(5), Mockito.anyLong());
    }

    @Test
    @DisplayName("/media/duration：无时长 → 记录成功")
    void report_setsDuration() throws Exception {
        Media media = new Media();
        media.setId(5);
        media.setDurationMs(null);
        when(mediaService.getById(5)).thenReturn(media);
        when(mediaService.setDurationMs(5, 3000L)).thenReturn(true);

        mockMvc.perform(post("/media/duration").param("id", "5").param("durationMs", "3000")
                        .header(JwtAuthFilter.HEADER, admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.msg").value("已记录时长"));

        assertThat(media.getDurationMs()).isNull();
        Mockito.verify(mediaService).setDurationMs(5, 3000L);
    }
}
