package vip.maosi.weddingServer.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import vip.maosi.weddingServer.domain.Media;
import vip.maosi.weddingServer.dto.MediaMetaDto;
import vip.maosi.weddingServer.mapper.MediaMapper;
import vip.maosi.weddingServer.meta.SiteConfigProp;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 曲库：婚礼现场要用的背景音乐都存这里（移植自主仓库，按 Q11 简化——音频一律落盘）。
 *
 * <p>DB 只存元数据，{@code file_data} 保留同构列但恒为空：绕开
 * {@code max_allowed_packet}，也避免把几 MB 音频读进堆。播放走
 * {@code /media/raw/{id}}（磁盘直读，支持 Range），浏览器自行缓存。
 *
 * @author Alex（工程师，移植）
 */
@Service
public class MediaService extends ServiceImpl<MediaMapper, Media> {

    /** 允许上传的音频扩展名（部分浏览器给 m4a 上传 application/octet-stream，须按扩展名兜底） */
    private static final Set<String> AUDIO_EXTENSIONS =
            Set.of("mp3", "wav", "m4a", "aac", "ogg", "oga", "flac", "opus");

    /** 允许上传的视频扩展名（仅浏览器原生能播的容器；本轮只消费 audio） */
    private static final Set<String> VIDEO_EXTENSIONS = Set.of("mp4", "webm");

    /** 扩展名 → MIME 兜底表 */
    private static final Map<String, String> EXT_MIME = Map.ofEntries(
            Map.entry("mp3", "audio/mpeg"), Map.entry("wav", "audio/wav"),
            Map.entry("m4a", "audio/mp4"), Map.entry("aac", "audio/aac"),
            Map.entry("ogg", "audio/ogg"), Map.entry("oga", "audio/ogg"),
            Map.entry("flac", "audio/flac"), Map.entry("opus", "audio/opus"),
            Map.entry("mp4", "video/mp4"), Map.entry("webm", "video/webm"));

    @Autowired
    SiteConfigProp siteConfigProp;

    // ------------------------------------------------------------------
    //  落盘层：data/media/{id}.{ext}
    // ------------------------------------------------------------------

    /** 媒体文件目录（配置项 site.media.storage-path，默认 ./data/media） */
    public Path mediaDir() {
        return Paths.get(siteConfigProp.getMedia().getStoragePath());
    }

    /** 取扩展名：优先原始文件名的，MIME 兜底猜一个 */
    public String extOf(Media m) {
        String e = extensionOf(m.getFilename());
        if (!e.isBlank() && EXT_MIME.containsKey(e)) return e;
        String t = m.getFileType() == null ? "" : m.getFileType().toLowerCase(Locale.ROOT);
        if (t.contains("wav")) return "wav";
        if (t.contains("webm")) return "webm";
        if (t.contains("mp4")) return "mp4";
        return "mp3";
    }

    /** 某条媒体对应的磁盘文件（不一定存在） */
    public Path diskFileOf(Media m) {
        return mediaDir().resolve(m.getId() + "." + extOf(m));
    }

    /** 磁盘文件是否存在 */
    public boolean diskFileExists(Media m) {
        return Files.exists(diskFileOf(m));
    }

    /** 删除时把磁盘文件一并清掉（不存在时静默） */
    public void removeDiskFile(Integer id) {
        try {
            Path dir = mediaDir();
            if (!Files.exists(dir)) return;
            try (var stream = Files.list(dir)) {
                stream.filter(p -> p.getFileName().toString().startsWith(id + "."))
                        .forEach(p -> {
                            try {
                                Files.deleteIfExists(p);
                            } catch (IOException ignored) {
                            }
                        });
            }
        } catch (IOException ignored) {
            // 目录都不存在说明从未落盘，无需清理
        }
    }

    /** 按扩展名猜 MIME */
    public static String mimeOfExt(String ext) {
        return EXT_MIME.getOrDefault(ext, "application/octet-stream");
    }

    /** 是否是能接受的媒体文件（音频或视频） */
    public boolean isAcceptableAudio(String filename, String contentType) {
        String ext = extensionOf(filename);
        if (contentType == null) {
            return AUDIO_EXTENSIONS.contains(ext) || VIDEO_EXTENSIONS.contains(ext);
        }
        String mime = contentType.toLowerCase(Locale.ROOT);
        if (mime.startsWith("audio/")) return true;
        if (mime.startsWith("video/")) return VIDEO_EXTENSIONS.contains(ext);
        return AUDIO_EXTENSIONS.contains(ext) || VIDEO_EXTENSIONS.contains(ext);
    }

    /**
     * 存一首歌 / 一段视频（落盘 + 元数据入库；{@code file_data} 恒空——Q11）。
     *
     * @param name       展示名；留空时退化为原始文件名
     * @param durationMs 媒体时长（毫秒，前端经 Audio 元数据计算）；null/非正 = 未探测到
     * @return 新记录 id；失败返回 null
     */
    public Integer saveAudio(MultipartFile file, String name, Long durationMs) throws IOException {
        val original = StringUtils.defaultIfBlank(file.getOriginalFilename(), "未命名音频");
        val isVideo = VIDEO_EXTENSIONS.contains(extensionOf(original));
        val media = new Media();
        media.setName(StringUtils.defaultIfBlank(name, original));
        media.setFilename(original);
        media.setFileType(StringUtils.defaultIfBlank(file.getContentType(),
                isVideo ? "video/mp4" : "audio/mpeg"));
        media.setFileSize(file.getSize());
        media.setMediaKind(isVideo ? Media.KIND_VIDEO : Media.KIND_AUDIO);
        // 负数/0 显然是探测失败，按未知处理（0 会让播放器以为立刻播完）
        media.setDurationMs(durationMs != null && durationMs > 0 ? durationMs : null);
        // 新上传一律不进「大屏专用库」：库是全站仓库，大屏只认显式加进去的那批
        media.setScreenEnabled(false);
        media.setGroupName("");
        media.setTags("");
        // 音频一律落盘，BLOB 存空值（Q11）
        media.setFileData(null);
        val id = save(media) ? media.getId() : null;
        if (id == null) return null;
        try {
            streamToDisk(file, media);
        } catch (IOException diskFailed) {
            // 落盘失败 = 压根没存下来：清掉半条记录并明确报错，别让管理台以为传成功
            removeById(id);
            throw new IOException("媒体落盘失败，请检查磁盘空间后重试", diskFailed);
        }
        return id;
    }

    /**
     * 流式落盘：从上传流直接复制到目标文件，全程不进 byte[]。
     * 先写 {@code .uploading} 临时名再改名——中途断网不会留下半截文件。
     */
    private void streamToDisk(MultipartFile file, Media m) throws IOException {
        Path dir = mediaDir();
        Files.createDirectories(dir);
        Path target = diskFileOf(m);
        Path tmp = dir.resolve(m.getId() + ".uploading");
        try (InputStream in = file.getInputStream()) {
            Files.copy(in, tmp, StandardCopyOption.REPLACE_EXISTING);
        }
        try {
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException atomicUnsupported) {
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    /**
     * 音乐库 / 视频库列表（仅元信息，按新→旧）。
     *
     * @param kind       只列某一类（audio / video）；null/空 = 全都要
     * @param screenOnly true 时只返回已加入「大屏专用库」的资源
     */
    public List<MediaMetaDto> listMeta(String kind, boolean screenOnly) {
        val query = Wrappers.<Media>lambdaQuery()
                .select(Media::getId, Media::getName, Media::getFilename, Media::getFileType,
                        Media::getFileSize, Media::getMediaKind,
                        Media::getGroupName, Media::getTags, Media::getScreenEnabled,
                        Media::getDurationMs)
                .orderByDesc(Media::getId);
        if (StringUtils.isNotBlank(kind)) {
            query.eq(Media::getMediaKind, kind.trim().toLowerCase(Locale.ROOT));
        }
        if (screenOnly) query.eq(Media::getScreenEnabled, true);
        val rows = list(query);
        val list = new ArrayList<MediaMetaDto>(rows.size());
        for (Media media : rows) {
            list.add(toMeta(media));
        }
        return list;
    }

    /** 元信息转换：已落盘给带扩展名的 URL，否则兜底 /media/raw/{id} */
    public MediaMetaDto toMeta(Media media) {
        val onDisk = diskFileExists(media);
        val url = onDisk
                ? "/media/raw/" + media.getId() + "." + extOf(media)
                : "/media/raw/" + media.getId();
        return new MediaMetaDto()
                .setId(media.getId())
                .setName(media.getName())
                .setFilename(media.getFilename())
                .setFileType(media.getFileType())
                .setFileSize(media.getFileSize())
                .setMediaKind(media.getMediaKind())
                .setUrl(url)
                .setGroupName(media.getGroupName() == null ? "" : media.getGroupName())
                .setTags(media.getTags() == null ? "" : media.getTags())
                .setScreenEnabled(Boolean.TRUE.equals(media.getScreenEnabled()))
                .setDurationMs(media.getDurationMs());
    }

    /** 改展示名 */
    public boolean rename(Integer id, String name) {
        if (StringUtils.isBlank(name)) return false;
        val media = getById(id);
        if (media == null) return false;
        media.setName(name.trim());
        return updateById(media);
    }

    /**
     * 改分组 / 标签 / 「大屏专用库」标记；参数传 null 表示「这次不动这一项」。
     * 只点名要改的列，避免整实体回写。
     */
    public boolean updateMeta(Integer id, String groupName, String tags, Boolean screenEnabled) {
        if (getById(id) == null) return false;
        val update = Wrappers.<Media>lambdaUpdate().eq(Media::getId, id);
        if (groupName != null) update.set(Media::getGroupName, groupName);
        if (tags != null) update.set(Media::getTags, tags);
        if (screenEnabled != null) update.set(Media::getScreenEnabled, screenEnabled);
        return update(update);
    }

    /** 批量加入 / 移出「大屏专用库」，返回受影响条数 */
    public int setScreenEnabled(List<Integer> ids, boolean enabled) {
        if (ids == null || ids.isEmpty()) return 0;
        val update = Wrappers.<Media>lambdaUpdate()
                .in(Media::getId, ids)
                .set(Media::getScreenEnabled, enabled);
        return update(update) ? ids.size() : 0;
    }

    /**
     * 记录 / 覆盖媒体时长（毫秒）。null 或非正值不写（避免 0 让播放器以为立刻播完）。
     *
     * <p>上传时浏览器探测得到就带上；漏探测的（老客户端、探测失败）事后由管理台打开
     * 音乐库时用 {@code HTMLMediaElement.duration} 探测后经 {@code POST /media/duration}
     * 补报（docs/08 §2.3）。
     *
     * @return 是否真的更新了（false = 值非法或记录不存在）
     */
    public boolean setDurationMs(Integer id, Long durationMs) {
        if (id == null || durationMs == null || durationMs <= 0) return false;
        if (getById(id) == null) return false;
        return update(Wrappers.<Media>lambdaUpdate()
                .eq(Media::getId, id)
                .set(Media::getDurationMs, durationMs));
    }

    /** 一次性取出所有「尚未探测到时长」的媒体 id（只取 id，不带 BLOB；供管理台批量补报） */
    public List<Integer> listMissingDurationIds(String kind) {
        val query = Wrappers.<Media>lambdaQuery()
                .select(Media::getId)
                .isNull(Media::getDurationMs)
                .orderByAsc(Media::getId);
        if (StringUtils.isNotBlank(kind)) {
            query.eq(Media::getMediaKind, kind.trim().toLowerCase(Locale.ROOT));
        }
        val rows = list(query);
        val ids = new ArrayList<Integer>(rows.size());
        for (Media m : rows) ids.add(m.getId());
        return ids;
    }

    /** 取原始文件名的扩展名（小写；无扩展名返回空串） */
    static String extensionOf(String filename) {
        if (filename == null) return "";
        int dot = filename.lastIndexOf('.');
        if (dot < 0 || dot == filename.length() - 1) return "";
        return filename.substring(dot + 1).toLowerCase(Locale.ROOT);
    }
}
