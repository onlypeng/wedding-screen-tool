package vip.maosi.weddingServer.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mockito;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import vip.maosi.weddingServer.domain.Media;
import vip.maosi.weddingServer.dto.MediaMetaDto;
import vip.maosi.weddingServer.meta.SiteConfigProp;
import vip.maosi.weddingServer.security.JwtAuthFilter;
import vip.maosi.weddingServer.security.JwtProp;
import vip.maosi.weddingServer.security.JwtTokenService;
import vip.maosi.weddingServer.service.MediaService;
import vip.maosi.weddingServer.support.TestSecurityHelper;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@link MediaController} 契约测试（docs/06 §4.4）。
 * 覆盖：/media/list 白名单放行、/media/upload 鉴权收紧（401/403/ADMIN 200）、
 * /media/raw 磁盘直读 + Range 206 + 防目录穿越、/media/meta、rename/delete 语义。
 *
 * @author Alex（工程师，移植）
 */
class MediaControllerTest {

    @TempDir
    Path tempDir;

    private MockMvc mockMvc;

    private MediaService mediaService;

    @BeforeEach
    void setUp() {
        mediaService = Mockito.mock(MediaService.class);
        // mediaDir() 指向 @TempDir：raw 直读测试落在真实磁盘文件上
        when(mediaService.mediaDir()).thenReturn(tempDir);

        MediaController controller = new MediaController();
        ReflectionTestUtils.setField(controller, "mediaService", mediaService);

        JwtProp jwtProp = TestSecurityHelper.jwtProp();
        JwtAuthFilter filter = new JwtAuthFilter(jwtProp, new JwtTokenService(jwtProp));
        mockMvc = MockMvcBuilders.standaloneSetup(controller).addFilters(filter).build();
    }

    // ------------------------------------------------------------------
    //  列表与鉴权边界
    // ------------------------------------------------------------------

    @Test
    @DisplayName("/media/list 无 Token → 白名单放行 200")
    void list_whitelisted_shouldReturn200() throws Exception {
        when(mediaService.listMeta(any(), eq(false))).thenReturn(java.util.List.of());
        mockMvc.perform(get("/media/list"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").isArray());
    }

    @Test
    @DisplayName("/media/list kind=audio&screenOnly=true → 透传过滤参数")
    void list_passThroughFilters() throws Exception {
        when(mediaService.listMeta(eq("audio"), eq(true))).thenReturn(java.util.List.of());
        mockMvc.perform(get("/media/list").param("kind", "audio").param("screenOnly", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
        Mockito.verify(mediaService).listMeta("audio", true);
    }

    @Test
    @DisplayName("/media/upload 无 Token → HTTP 401（主仓库公开、worktree 按 R1 收紧为 ADMIN）")
    void upload_noToken_shouldReturn401() throws Exception {
        MockMultipartFile file = new MockMultipartFile("file", "a.mp3",
                "audio/mpeg", new byte[]{1, 2, 3});
        mockMvc.perform(multipart("/media/upload").file(file))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("/media/upload USER Token → HTTP 403")
    void upload_withUserToken_shouldReturn403() throws Exception {
        MockMultipartFile file = new MockMultipartFile("file", "a.mp3",
                "audio/mpeg", new byte[]{1, 2, 3});
        String userToken = TestSecurityHelper.userToken("openid-u1", 1);
        mockMvc.perform(multipart("/media/upload").file(file)
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(userToken)))
                .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("/media/upload ADMIN Token + 合法音频 → 200 返回 MediaMetaDto")
    void upload_withAdminToken_shouldSucceed() throws Exception {
        MockMultipartFile file = new MockMultipartFile("file", "theme.mp3",
                "audio/mpeg", new byte[]{1, 2, 3, 4, 5});
        when(mediaService.isAcceptableAudio(eq("theme.mp3"), anyString())).thenReturn(true);
        when(mediaService.saveAudio(any(), any(), eq(5000L))).thenReturn(11);
        Media media = new Media();
        media.setId(11);
        media.setName("主题曲");
        media.setFilename("theme.mp3");
        media.setFileType("audio/mpeg");
        media.setMediaKind(Media.KIND_AUDIO);
        media.setDurationMs(5000L);
        when(mediaService.getById(11)).thenReturn(media);
        when(mediaService.toMeta(media)).thenReturn(new MediaMetaDto()
                .setId(11).setName("主题曲").setUrl("/media/raw/11.mp3")
                .setMediaKind(Media.KIND_AUDIO).setDurationMs(5000L).setScreenEnabled(false));

        mockMvc.perform(multipart("/media/upload")
                        .file(file)
                        .param("name", "主题曲")
                        .param("durationMs", "5000")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.id").value(11))
                .andExpect(jsonPath("$.data.url").value("/media/raw/11.mp3"))
                .andExpect(jsonPath("$.data.durationMs").value(5000));
    }

    @Test
    @DisplayName("/media/upload ADMIN Token + 非音频 → code = -2")
    void upload_badType_shouldReject() throws Exception {
        MockMultipartFile file = new MockMultipartFile("file", "evil.exe",
                "application/octet-stream", new byte[]{1});
        when(mediaService.isAcceptableAudio(eq("evil.exe"), anyString())).thenReturn(false);
        mockMvc.perform(multipart("/media/upload").file(file)
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-2));
    }

    // ------------------------------------------------------------------
    //  raw 直读：Range 206 与防目录穿越
    // ------------------------------------------------------------------

    @Test
    @DisplayName("/media/raw/{id}.{ext} 磁盘直读：无 Range → 200 全量 + Accept-Ranges")
    void raw_withoutRange_shouldReturn200Full() throws Exception {
        byte[] content = "0123456789ABCDEFGHIJ".getBytes(StandardCharsets.UTF_8);
        Files.write(tempDir.resolve("7.mp3"), content);

        mockMvc.perform(get("/media/raw/7.mp3"))
                .andExpect(status().isOk())
                .andExpect(result -> assertThat(result.getResponse()
                        .getHeader("Accept-Ranges")).isEqualTo("bytes"))
                .andExpect(result -> assertThat(result.getResponse()
                        .getContentAsByteArray()).isEqualTo(content));
    }

    @Test
    @DisplayName("/media/raw/{id}.{ext} 带 Range → 206 Partial + Content-Range（进度条可拖）")
    void raw_withRange_shouldReturn206() throws Exception {
        Files.write(tempDir.resolve("7.mp3"), "0123456789ABCDEFGHIJ".getBytes(StandardCharsets.UTF_8));

        mockMvc.perform(get("/media/raw/7.mp3").header("Range", "bytes=5-9"))
                .andExpect(status().isPartialContent())
                .andExpect(result -> assertThat(result.getResponse()
                        .getHeader("Content-Range")).isEqualTo("bytes 5-9/20"))
                .andExpect(result -> assertThat(result.getResponse()
                        .getContentAsString(StandardCharsets.UTF_8)).isEqualTo("56789"));
    }

    @Test
    @DisplayName("/media/raw/{id}（无扩展名兜底形态）按记录推断盘上文件")
    void raw_noExtension_fallbackToDisk() throws Exception {
        Media media = new Media();
        media.setId(8);
        media.setFilename("song.wav");
        media.setFileType("audio/wav");
        when(mediaService.getById(8)).thenReturn(media);
        when(mediaService.diskFileOf(media)).thenReturn(tempDir.resolve("8.wav"));
        Files.write(tempDir.resolve("8.wav"), "WAVDATA".getBytes(StandardCharsets.UTF_8));

        mockMvc.perform(get("/media/raw/8"))
                .andExpect(status().isOk())
                .andExpect(result -> assertThat(result.getResponse()
                        .getContentAsByteArray()).isEqualTo("WAVDATA".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    @DisplayName("/media/raw 不存在的 id 与非法扩展名 → 404（防目录穿越兜底）")
    void raw_missingOrIllegal_shouldReturn404() throws Exception {
        mockMvc.perform(get("/media/raw/999.mp3")).andExpect(status().isNotFound());
        // 非纯字母数字扩展名拒绝，杜绝 ../ 与特殊字符
        mockMvc.perform(get("/media/raw/1.a.b")).andExpect(status().isNotFound());
        mockMvc.perform(get("/media/raw/abc!.mp3")).andExpect(status().isNotFound());
    }

    // ------------------------------------------------------------------
    //  其它端点
    // ------------------------------------------------------------------

    @Test
    @DisplayName("/media/meta?id= 公开返回单条元信息；不存在 → code = -1")
    void meta_endpoint() throws Exception {
        Media media = new Media();
        media.setId(11);
        when(mediaService.getById(11)).thenReturn(media);
        when(mediaService.toMeta(media)).thenReturn(new MediaMetaDto().setId(11));
        mockMvc.perform(get("/media/meta").param("id", "11"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(11));

        when(mediaService.getById(404)).thenReturn(null);
        mockMvc.perform(get("/media/meta").param("id", "404"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("/media/rename 无 Token → 401；ADMIN + 名字为空 → code = -1")
    void rename_authAndValidation() throws Exception {
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .post("/media/rename").param("id", "1").param("name", "x"))
                .andExpect(status().isUnauthorized());

        when(mediaService.rename(eq(1), eq("  "))).thenReturn(false);
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .post("/media/rename").param("id", "1").param("name", "  ")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(-1));
    }

    @Test
    @DisplayName("/media/delete 删除成功同步清理盘上文件")
    void delete_removesDiskFile() throws Exception {
        Media media = new Media();
        media.setId(12);
        when(mediaService.getById(12)).thenReturn(media);
        when(mediaService.removeById(12)).thenReturn(true);
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .post("/media/delete").param("id", "12")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("删除成功"));
        Mockito.verify(mediaService).removeDiskFile(12);
    }

    @Test
    @DisplayName("/media/screen-batch 逗号分隔 ids 批量标记")
    void screenBatch() throws Exception {
        when(mediaService.setScreenEnabled(eq(java.util.List.of(1, 2, 3)), eq(true))).thenReturn(3);
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .post("/media/screen-batch").param("ids", "1,2,3").param("enabled", "true")
                        .header(JwtAuthFilter.HEADER, TestSecurityHelper.bearer(TestSecurityHelper.adminToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(3));
    }
}
