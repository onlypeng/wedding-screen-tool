package vip.maosi.weddingServer.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.domain.Media;
import vip.maosi.weddingServer.dto.ImageMetaDto;
import vip.maosi.weddingServer.dto.MediaMetaDto;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.AdminQueryService;
import vip.maosi.weddingServer.service.ActivityPrizeService;
import vip.maosi.weddingServer.service.ActivityService;
import vip.maosi.weddingServer.service.ActivityWinService;
import vip.maosi.weddingServer.service.BulletService;
import vip.maosi.weddingServer.service.ImageService;
import vip.maosi.weddingServer.service.MediaService;
import vip.maosi.weddingServer.service.UserService;
import vip.maosi.weddingServer.support.TestSecurityHelper;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 统一媒体库 3 新接口契约测试（docs/11 §1.3，C-1/C-2/C-3）。
 *
 * <p>三接口统一挂 {@code /admin/api/**}，由真实 {@link JwtAuthFilter} 的 ADMIN 规则拦截：
 * 覆盖 401（无 Token）/ 403（USER Token）/ ADMIN 200；并验证
 * 「省略=不动、空串=清空」的铁律在控制器层是否正确透传（未点名字段传 null）。
 *
 * <p>测试用 standaloneSetup + Mockito，不连数据库；DDL 幂等由 H2 连跑两次单独验证。
 *
 * @author Alex（工程师）
 */
class MediaLibraryControllerTest {

    private MockMvc mockMvc;

    private AdminQueryService adminQueryService;
    private ActivityService activityService;
    private ActivityPrizeService activityPrizeService;
    private ActivityWinService activityWinService;
    private BulletService bulletService;
    private ImageService imageService;
    private MediaService mediaService;
    private UserService userService;
    private SessionManagerUtils sessionManagerUtils;

    @BeforeEach
    void setUp() {
        adminQueryService = Mockito.mock(AdminQueryService.class);
        activityService = Mockito.mock(ActivityService.class);
        activityPrizeService = Mockito.mock(ActivityPrizeService.class);
        activityWinService = Mockito.mock(ActivityWinService.class);
        bulletService = Mockito.mock(BulletService.class);
        imageService = Mockito.mock(ImageService.class);
        mediaService = Mockito.mock(MediaService.class);
        userService = Mockito.mock(UserService.class);
        sessionManagerUtils = Mockito.mock(SessionManagerUtils.class);

        AdminController controller = new AdminController();
        ReflectionTestUtils.setField(controller, "adminQueryService", adminQueryService);
        ReflectionTestUtils.setField(controller, "activityService", activityService);
        ReflectionTestUtils.setField(controller, "activityPrizeService", activityPrizeService);
        ReflectionTestUtils.setField(controller, "activityWinService", activityWinService);
        ReflectionTestUtils.setField(controller, "bulletService", bulletService);
        ReflectionTestUtils.setField(controller, "imageService", imageService);
        ReflectionTestUtils.setField(controller, "mediaService", mediaService);
        ReflectionTestUtils.setField(controller, "userService", userService);
        ReflectionTestUtils.setField(controller, "sessionManagerUtils", sessionManagerUtils);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    // ------------------------------------------------------------------
    //  C-1 · POST /admin/api/image/meta
    // ------------------------------------------------------------------

    @Test
    @DisplayName("C-1 image/meta 无 Token → HTTP 401")
    void imageMeta_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(post("/admin/api/image/meta").param("id", "1"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(401));
    }

    @Test
    @DisplayName("C-1 image/meta USER Token → HTTP 403")
    void imageMeta_withUserToken_shouldReturn403() throws Exception {
        String userToken = TestSecurityHelper.userToken("openid-u1", 1);
        mockMvc.perform(post("/admin/api/image/meta").param("id", "1")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(userToken)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(403));
    }

    @Test
    @DisplayName("C-1 image/meta 只传 id（省略所有字段）→ 不动，且不触发 DB 写")
    void imageMeta_omittedFields_shouldNotTouch() throws Exception {
        when(imageService.metaOf(5)).thenReturn(new ImageMetaDto()
                .setId(5).setGroupName("原有").setTags("a,b").setScreenEnabled(false));

        mockMvc.perform(post("/admin/api/image/meta").param("id", "5")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.groupName").value("原有"))
                .andExpect(jsonPath("$.data.tags").value("a,b"));

        // 铁律「省略=不动」：三字段都没点名 → 绝不调用 updateMeta
        verify(imageService, never()).updateMeta(any(), any(), any(), any());
    }

    @Test
    @DisplayName("C-1 image/meta 传分组 → 透传（未点名字段保持 null），返回更新后元信息")
    void imageMeta_setGroup_passesThrough() throws Exception {
        when(imageService.updateMeta(eq(5), eq("婚礼仪式"), eq(null), eq(null))).thenReturn(true);
        when(imageService.metaOf(5)).thenReturn(new ImageMetaDto()
                .setId(5).setGroupName("婚礼仪式").setTags("").setScreenEnabled(true));

        mockMvc.perform(post("/admin/api/image/meta").param("id", "5").param("groupName", "婚礼仪式")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.msg").value("已更新"))
                .andExpect(jsonPath("$.data.groupName").value("婚礼仪式"));

        verify(imageService).updateMeta(5, "婚礼仪式", null, null);
    }

    @Test
    @DisplayName("C-1 image/meta 传空串 → 清空（透传空串，不是 null）")
    void imageMeta_emptyString_clears() throws Exception {
        when(imageService.updateMeta(eq(5), eq(""), eq(""), eq(null))).thenReturn(true);
        when(imageService.metaOf(5)).thenReturn(new ImageMetaDto()
                .setId(5).setGroupName("").setTags("").setScreenEnabled(false));

        mockMvc.perform(post("/admin/api/image/meta").param("id", "5")
                        .param("groupName", "").param("tags", "")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.groupName").value(""))
                .andExpect(jsonPath("$.data.tags").value(""));

        verify(imageService).updateMeta(5, "", "", null);
    }

    @Test
    @DisplayName("C-1 image/meta id 不存在 → code = -1")
    void imageMeta_idNotFound() throws Exception {
        when(imageService.updateMeta(eq(999), eq("g"), eq(null), eq(null))).thenReturn(false);
        mockMvc.perform(post("/admin/api/image/meta").param("id", "999").param("groupName", "g")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value("图片不存在"));
    }

    @Test
    @DisplayName("C-1 image/meta 省略字段但 id 不存在 → code = -1")
    void imageMeta_omittedButMissing() throws Exception {
        when(imageService.metaOf(999)).thenReturn(null);
        mockMvc.perform(post("/admin/api/image/meta").param("id", "999")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    // ------------------------------------------------------------------
    //  C-2 · POST /admin/api/image/rename
    // ------------------------------------------------------------------

    @Test
    @DisplayName("C-2 image/rename 文件名为空 → code = -1，且不触发改名")
    void imageRename_blankFilename() throws Exception {
        mockMvc.perform(post("/admin/api/image/rename").param("id", "5").param("filename", "  ")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value("文件名不能为空"));
        verify(imageService, never()).rename(any(), any());
    }

    @Test
    @DisplayName("C-2 image/rename id 不存在 → code = -1")
    void imageRename_idNotFound() throws Exception {
        when(imageService.rename(eq(999), eq("new.jpg"))).thenReturn(false);
        mockMvc.perform(post("/admin/api/image/rename").param("id", "999").param("filename", "new.jpg")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value("图片不存在"));
    }

    @Test
    @DisplayName("C-2 image/rename 成功 → code 200 + 返回更新后元信息")
    void imageRename_success() throws Exception {
        when(imageService.rename(eq(5), eq("仪式-正片.jpg"))).thenReturn(true);
        when(imageService.metaOf(5)).thenReturn(new ImageMetaDto().setId(5).setFilename("仪式-正片.jpg"));

        mockMvc.perform(post("/admin/api/image/rename").param("id", "5").param("filename", "仪式-正片.jpg")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.msg").value("已改名"))
                .andExpect(jsonPath("$.data.filename").value("仪式-正片.jpg"));
        verify(imageService).rename(5, "仪式-正片.jpg");
    }

    // ------------------------------------------------------------------
    //  C-3 · POST /admin/api/media/meta
    // ------------------------------------------------------------------

    @Test
    @DisplayName("C-3 media/meta 无 Token → HTTP 401（POST 路径与公开 GET /media/meta 互不影响）")
    void mediaMeta_noToken_shouldReturn401() throws Exception {
        mockMvc.perform(post("/admin/api/media/meta").param("id", "1"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value(401));
    }

    @Test
    @DisplayName("C-3 media/meta 传标签 → 透传（未点名字段 null），返回更新后元信息")
    void mediaMeta_setTags_passesThrough() throws Exception {
        when(mediaService.updateMeta(eq(3), eq(null), eq("开场,暖场"), eq(null))).thenReturn(true);
        Media media = new Media();
        media.setId(3);
        when(mediaService.getById(3)).thenReturn(media);
        when(mediaService.toMeta(media)).thenReturn(new MediaMetaDto()
                .setId(3).setTags("开场,暖场").setScreenEnabled(false));

        mockMvc.perform(post("/admin/api/media/meta").param("id", "3").param("tags", "开场,暖场")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.msg").value("已更新"))
                .andExpect(jsonPath("$.data.tags").value("开场,暖场"));

        verify(mediaService).updateMeta(3, null, "开场,暖场", null);
    }

    @Test
    @DisplayName("C-3 media/meta 只传 id（省略所有字段）→ 不动，且不触发 DB 写")
    void mediaMeta_omittedFields_shouldNotTouch() throws Exception {
        Media media = new Media();
        media.setId(3);
        when(mediaService.getById(3)).thenReturn(media);
        when(mediaService.toMeta(media)).thenReturn(new MediaMetaDto().setId(3).setGroupName("原组"));

        mockMvc.perform(post("/admin/api/media/meta").param("id", "3")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.groupName").value("原组"));
        verify(mediaService, never()).updateMeta(any(), any(), any(), any());
    }

    @Test
    @DisplayName("C-3 media/meta id 不存在 → code = -1")
    void mediaMeta_idNotFound() throws Exception {
        when(mediaService.updateMeta(eq(999), eq("g"), eq(null), eq(null))).thenReturn(false);
        mockMvc.perform(post("/admin/api/media/meta").param("id", "999").param("groupName", "g")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1))
                .andExpect(jsonPath("$.msg").value("资源不存在"));
    }
}
