package vip.maosi.weddingServer.service;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.Locale;
import java.util.stream.Stream;

/**
 * 宾客头像存储：**独立落盘，不进媒体库**。
 *
 * <p><b>为什么不复用 {@link ImageService}（图片库）：</b>图片库在管理台上就是「媒体库」，
 * 而媒体库的语义是「婚礼方自己的照片资产」——宾客头像混进去会出现两个问题：
 * ① 现场在媒体库里翻照片时，一屏的宾客自拍头像夹在婚礼照片中间，挑图慢且容易选错；
 * ② 头像每次换一张就新增一行、永不清空，婚礼结束回看时库里大半是头像。
 * 头像不是婚礼的展示资产，只是「这个人是谁」的标识，因此单独一份存储。
 *
 * <p><b>为什么落盘而不是建表：</b>头像只有几百 KB、且一人一张（{@code uid} 即文件名），
 * 用不着走数据库 BLOB —— 大屏与小程序取头像都是公开直链，静态文件直出最省事也最好缓存。
 *
 * <p><b>文件名为什么不带扩展名：</b>微信「头像填写能力」给的原图类型不固定
 * （jpg / png / webp 都见过），按扩展名猜 MIME 会猜错（猜错 = 图片裂）。
 * 所以字节落 {@code {uid}.bin}、真实 Content-Type 另存 {@code {uid}.type}，
 * 取图时按记录的类型回，永远和上传时一致。
 *
 * <p><b>换头像 = 覆盖</b>：同一个 uid 永远写同一对文件，不会产生垃圾；
 * 历史那批「头像进了图片库」的行由 {@code WXLoginController} 在用户下次换头像时顺手清掉。
 *
 * @author Alex（工程师）
 */
@Slf4j
@Service
public class AvatarService {

    /** 头像目录（配置项 {@code site.avatar.storage-path}，默认 {@code ./data/avatar}） */
    @Value("${site.avatar.storage-path:./data/avatar}")
    private String storagePath;

    /** Content-Type 读不出来时的兜底：微信头像绝大多数是 jpg */
    private static final String DEFAULT_TYPE = "image/jpeg";

    /** 头像目录（不自动创建：写的时候才建，避免每个环境起来都多一个空目录） */
    public Path avatarDir() {
        return Paths.get(storagePath == null || storagePath.isBlank() ? "./data/avatar" : storagePath);
    }

    private Path bytesFileOf(int uid) {
        return avatarDir().resolve(uid + ".bin");
    }

    private Path typeFileOf(int uid) {
        return avatarDir().resolve(uid + ".type");
    }

    /**
     * 存一张头像（覆盖式），返回可公开访问的直链 {@code /avatar/raw/{uid}}。
     *
     * @param uid  用户 id（同时是文件名，保证一人一张）
     * @param file 上传的头像（调用方已校验大小与类型）
     * @return 直链；失败抛 {@link IOException}
     */
    public String save(int uid, MultipartFile file) throws IOException {
        Path dir = avatarDir().normalize();
        Files.createDirectories(dir);
        Path bytes = dir.resolve(uid + ".bin").normalize();
        Path type = dir.resolve(uid + ".type").normalize();
        // 防目录穿越：uid 是 int，理论上不可能越界，但路径是拼出来的，解析后再兜一次
        if (!bytes.startsWith(dir) || !type.startsWith(dir)) {
            throw new IOException("非法的头像存储路径");
        }
        try (InputStream in = file.getInputStream()) {
            Files.copy(in, bytes, StandardCopyOption.REPLACE_EXISTING);
        }
        String contentType = file.getContentType();
        if (contentType == null || contentType.isBlank()) contentType = DEFAULT_TYPE;
        Files.write(type, contentType.trim().getBytes(StandardCharsets.UTF_8));
        return "/avatar/raw/" + uid;
    }

    /** 该 uid 的头像字节文件（不存在返回 {@code null}） */
    public Path diskFileOf(Integer uid) {
        if (uid == null) return null;
        Path dir = avatarDir().normalize();
        Path file = bytesFileOf(uid).normalize();
        if (!file.startsWith(dir)) return null;
        return Files.exists(file) ? file : null;
    }

    /** 该 uid 上传时的真实 Content-Type（读不出时兜底 jpeg） */
    public String contentTypeOf(Integer uid) {
        if (uid == null) return DEFAULT_TYPE;
        try {
            Path typeFile = typeFileOf(uid).normalize();
            if (!Files.exists(typeFile)) return DEFAULT_TYPE;
            String value = Files.readString(typeFile, StandardCharsets.UTF_8);
            if (value == null || value.isBlank()) return DEFAULT_TYPE;
            return value.trim().toLowerCase(Locale.ROOT);
        } catch (Exception e) {
            // 类型文件读不出来不该让头像取不到：按最常见的 jpeg 回
            log.warn("[头像] 读取 Content-Type 失败（uid={}）：{}", uid, e.getMessage());
            return DEFAULT_TYPE;
        }
    }

    /** 删除某人的头像文件（换头像 / 销号时用；不存在时静默） */
    public void removeOf(Integer uid) {
        if (uid == null) return;
        Path dir = avatarDir().normalize();
        for (Path file : new Path[]{bytesFileOf(uid).normalize(), typeFileOf(uid).normalize()}) {
            if (!file.startsWith(dir)) continue;
            try {
                Files.deleteIfExists(file);
            } catch (Exception e) {
                // 删不掉只是留了个小文件，不影响主流程
                log.warn("[头像] 删除失败（uid={}）：{}", uid, e.getMessage());
            }
        }
    }

    /** 该 uid 是否已有头像 */
    public boolean exists(Integer uid) {
        return diskFileOf(uid) != null;
    }

    /** 头像目录下的文件数（{@code .bin} + {@code .type} 成对，运维排查用） */
    public long fileCount() {
        Path dir = avatarDir().normalize();
        if (!Files.exists(dir)) return 0;
        try (Stream<Path> stream = Files.list(dir)) {
            return stream.count();
        } catch (Exception e) {
            return 0;
        }
    }
}
