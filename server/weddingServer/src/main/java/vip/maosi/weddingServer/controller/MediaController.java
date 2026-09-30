package vip.maosi.weddingServer.controller;

import jakarta.validation.constraints.NotNull;
import lombok.val;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.StringUtils;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import vip.maosi.weddingServer.domain.Media;
import vip.maosi.weddingServer.dto.MediaMetaDto;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.MediaService;

import java.io.IOException;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/**
 * 曲库接口（docs/06 §4.4，7 端点）—— 大屏与邀请函的背景音乐都从这里选。
 *
 * <p>分成七条：
 * <ul>
 *     <li>{@code GET  /media/list} —— 曲目列表，只有元信息（公开）</li>
 *     <li>{@code POST /media/upload} —— 上传，音频落盘（ADMIN，主仓库公开、worktree 按 R1 收紧）</li>
 *     <li>{@code GET  /media/raw/{id}} —— 媒体字节（公开，支持 Range，进度条可拖）</li>
 *     <li>{@code POST /media/rename} —— 改展示名（ADMIN）</li>
 *     <li>{@code POST /media/delete} —— 删除（ADMIN）</li>
 *     <li>{@code GET  /media/meta?id=} —— 单条元信息（公开）</li>
 *     <li>{@code POST /media/screen-batch} —— 批量标记大屏专用库（ADMIN）</li>
 * </ul>
 *
 * <p>列表与音频本身刻意不鉴权：大屏 / 邀请函是浏览器直接引用 {@code <audio src>} 的，
 * 没法带管理 token；而这两样本来就是给宾客听的，不构成信息泄露。
 *
 * @author Alex（工程师，移植）
 */
@Validated
@RestController
@RequestMapping("/media")
public class MediaController {

    @Autowired
    MediaService mediaService;

    /**
     * 音乐库 / 视频库列表：只有元信息，不含音视频字节。
     *
     * @param kind       audio / video；不传表示全都要
     * @param screenOnly 只列出已加入「大屏专用库」的资源
     */
    @GetMapping("/list")
    public ResEntity<List<MediaMetaDto>> list(
            @RequestParam(value = "kind", required = false) String kind,
            @RequestParam(value = "screenOnly", defaultValue = "false") Boolean screenOnly) {
        return RGenerator.resSuccess(mediaService.listMeta(kind, Boolean.TRUE.equals(screenOnly)));
    }

    /**
     * 上传音乐 / 视频。落盘到 {@code site.media.storage-path}，DB 只存元数据
     * （{@code file_data} 恒空，Q11 定案）。
     *
     * @param durationMs 浏览器经 Audio 元数据探测到的时长（毫秒）。不传 / 传 0 表示没探到，
     *                   一律不拒绝上传（docs/06 P1-12：不移植 /media/duration 补报端点）
     */
    @PostMapping("/upload")
    public ResEntity<MediaMetaDto> upload(
            @RequestParam("file") @NotNull(message = "音频不能为空") MultipartFile file,
            @RequestParam(value = "name", required = false) String name,
            @RequestParam(value = "durationMs", required = false) Long durationMs) throws IOException {
        if (file.isEmpty()) return RGenerator.resCustom(-1, "音频不能为空");
        if (!mediaService.isAcceptableAudio(file.getOriginalFilename(), file.getContentType())) {
            return RGenerator.resCustom(-2, "只支持音频（mp3 / wav / m4a / aac / ogg / flac）或视频（mp4 / webm）");
        }
        val id = mediaService.saveAudio(file, name, durationMs);
        if (id == null) return RGenerator.resCustom(-3, "上传失败");
        return RGenerator.resSuccess("上传成功", mediaService.toMeta(mediaService.getById(id)));
    }

    /**
     * 待回填时长的媒体 id 清单（docs/08 §2.3 #16）。
     *
     * <p>管理台打开音乐库时拉一次，逐个静默探测 {@code HTMLMediaElement.duration}
     * 再走 {@code /media/duration} 补报。之所以让管理台做而不是服务端：服务端探测要读
     * 整个媒体字节（大文件库里没有副本，读它等于把几百兆拉进堆）。
     *
     * @param kind audio / video；不传表示全都要
     */
    @GetMapping("/duration/pending")
    public ResEntity<List<Integer>> pendingDuration(
            @RequestParam(value = "kind", required = false) String kind) {
        return RGenerator.resSuccess(mediaService.listMissingDurationIds(kind));
    }

    /**
     * 补报时长（docs/08 §2.3 #17，前端用 {@code <audio>/<video>} 元数据探测后回填）。
     *
     * <p><b>幂等且只增不改</b>：已经有时长就不覆盖，避免浏览器抖出来的脏值把正确的值冲掉。
     *
     * @param id         媒体 id
     * @param durationMs 探测到的时长（毫秒）
     */
    @PostMapping("/duration")
    public ResEntity<Boolean> reportDuration(@RequestParam Integer id,
                                             @RequestParam Long durationMs) {
        val current = mediaService.getById(id);
        if (current == null) return RGenerator.resCustom(-1, "资源不存在");
        if (current.getDurationMs() != null && current.getDurationMs() > 0) {
            return RGenerator.resSuccess("已有时长，忽略本次上报", false);
        }
        return RGenerator.resSuccess(mediaService.setDurationMs(id, durationMs)
                ? "已记录时长" : "时长非法，已忽略", false);
    }

    /**
     * 媒体字节。路径两种形态：
     * <ul>
     *   <li>{@code /raw/{id}.{ext}} —— 列表接口生成的 URL，磁盘直读；</li>
     *   <li>{@code /raw/{id}} —— 兜底形态：按记录的扩展名推断盘上文件。</li>
     * </ul>
     *
     * <p>Range 必须支持：浏览器播放音视频前都会先发 {@code Range: bytes=0-} 探测，
     * 服务端不回 206 进度条就拖不动。返回 {@code ResponseEntity<Resource>}，
     * Range 切片由 Spring 的 {@code HttpEntityMethodProcessor} 自动处理（206 + Content-Range），
     * 文件流不进 JVM 内存。
     */
    @GetMapping("/raw/{name}")
    public ResponseEntity<?> raw(@PathVariable String name) {
        // 1) 带扩展名的直读形态：{id}.{ext}
        val dot = name.lastIndexOf('.');
        if (dot > 0) {
            val id = parseId(name.substring(0, dot));
            val ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
            if (id != null && ext.length() <= 8 && ext.matches("[a-z0-9]+")) {
                // 目录本身先 normalize：默认 storage-path 是相对路径 "./data/media"，
                // 不归一化的话 startsWith 会因 "." 段永远为 false，直读形态会恒 404
                val dir = mediaService.mediaDir().normalize();
                val file = dir.resolve(id + "." + ext).normalize();
                // 防目录穿越：解析后的路径必须仍在媒体目录内
                if (file.startsWith(dir) && java.nio.file.Files.exists(file)) {
                    val headers = new HttpHeaders();
                    headers.setContentType(MediaType.parseMediaType(MediaService.mimeOfExt(ext)));
                    headers.set(HttpHeaders.ACCEPT_RANGES, "bytes");
                    headers.setCacheControl(CacheControl.maxAge(7, TimeUnit.DAYS).cachePublic().getHeaderValue());
                    return new ResponseEntity<>(new org.springframework.core.io.FileSystemResource(file),
                            headers, HttpStatus.OK);
                }
            }
            return ResponseEntity.notFound().build();
        }

        // 2) 无扩展名的兜底形态：{id} —— 按记录推断盘上文件（音频一律落盘，Q11）
        val id = parseId(name);
        if (id == null) return ResponseEntity.notFound().build();
        val media = mediaService.getById(id);
        if (media == null) return ResponseEntity.notFound().build();
        val disk = mediaService.diskFileOf(media);
        if (!java.nio.file.Files.exists(disk)) return ResponseEntity.notFound().build();

        val headers = new HttpHeaders();
        headers.setContentType(resolveMediaType(media));
        headers.set(HttpHeaders.ACCEPT_RANGES, "bytes");
        headers.setCacheControl(CacheControl.maxAge(7, TimeUnit.DAYS).cachePublic().getHeaderValue());
        return new ResponseEntity<>(new org.springframework.core.io.FileSystemResource(disk),
                headers, HttpStatus.OK);
    }

    /** 改展示名 */
    @PostMapping("/rename")
    public ResEntity<MediaMetaDto> rename(@RequestParam Integer id,
                                          @RequestParam String name) {
        if (!mediaService.rename(id, name)) return RGenerator.resCustom(-1, "改名失败，请检查曲目是否存在");
        return RGenerator.resSuccess("已改名", mediaService.toMeta(mediaService.getById(id)));
    }

    /** 删除：盘上文件与记录一并清掉 */
    @PostMapping("/delete")
    public ResEntity<String> delete(@RequestParam Integer id) {
        val media = mediaService.getById(id);
        if (media == null) return RGenerator.resCustom(-1, "曲目不存在");
        if (mediaService.removeById(id)) {
            mediaService.removeDiskFile(id);
            return RGenerator.resSuccess("删除成功");
        }
        return RGenerator.resCustom(-2, "删除失败");
    }

    /** 单条元信息（公开）：大屏按 url 精确引用某条资源时用 */
    @GetMapping("/meta")
    public ResEntity<MediaMetaDto> meta(@RequestParam Integer id) {
        val media = mediaService.getById(id);
        if (media == null) return RGenerator.resCustom(-1, "资源不存在");
        return RGenerator.resSuccess(mediaService.toMeta(media));
    }

    /** 批量加入 / 移出「大屏专用库」 */
    @PostMapping("/screen-batch")
    public ResEntity<Integer> screenBatch(@RequestParam String ids,
                                          @RequestParam(defaultValue = "true") Boolean enabled) {
        val idList = parseIds(ids);
        val affected = mediaService.setScreenEnabled(idList, Boolean.TRUE.equals(enabled));
        return RGenerator.resSuccess(Boolean.TRUE.equals(enabled)
                ? "已把 " + affected + " 条加入大屏专用库"
                : "已把 " + affected + " 条移出大屏专用库", affected);
    }

    // ------------------------------------------------------------------
    //  内部工具
    // ------------------------------------------------------------------

    private static Integer parseId(String s) {
        try {
            return Integer.valueOf(s);
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static List<Integer> parseIds(String raw) {
        if (raw == null || raw.isBlank()) return List.of();
        val out = new java.util.ArrayList<Integer>();
        for (String part : raw.split(",")) {
            try {
                out.add(Integer.valueOf(part.trim()));
            } catch (NumberFormatException ignored) {
                // 前端传了脏数据就跳过这一项，不整批失败
            }
        }
        return out;
    }

    private static MediaType resolveMediaType(Media media) {
        val type = media.getFileType();
        if (StringUtils.hasText(type)) {
            try {
                return MediaType.parseMediaType(type);
            } catch (Exception ignored) {
                // 浏览器给了个解析不了的 MIME，下面按扩展名兜底
            }
        }
        if (media.getFilename() != null && media.getFilename().toLowerCase(Locale.ROOT).endsWith(".wav")) {
            return MediaType.parseMediaType("audio/wav");
        }
        return MediaType.parseMediaType("audio/mpeg");
    }
}
