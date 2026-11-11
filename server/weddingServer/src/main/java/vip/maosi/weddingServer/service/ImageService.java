package vip.maosi.weddingServer.service;

import lombok.extern.slf4j.Slf4j;
import lombok.val;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import org.springframework.web.multipart.MultipartFile;
import vip.maosi.weddingServer.mapper.ImageMapper;
import vip.maosi.weddingServer.mapper.UserMapper;
import vip.maosi.weddingServer.domain.Image;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.ImageMetaDto;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 图片库：全站相册都存这里（{@code file_data} 为整图 longblob）。
 *
 * <p>统一媒体库（docs/11）为图片补齐与 {@code media} 同构的分组/标签元信息，
 * 并新增单条元信息维护方法；所有写操作**只 set 点名的列**，
 * 绝不整实体回写 {@code file_data}（否则等于把整张图读进堆再写回，内存灾难）。
 *
 * @author Alex（工程师，移植）
 */
@Slf4j
@Service
public class ImageService extends ServiceImpl<ImageMapper, Image> {

    /** 删图时用它回头清理「历史头像」引用，见 {@link #detachAvatarReferences} */
    @Autowired
    private UserMapper userMapper;

    /**
     * 分组保留字：宾客头像（**仅历史数据**）。
     *
     * <p>早期头像复用本站图片库（为了让大屏能直接按 {@code /image/raw/{id}} 取到），
     * 但它们不该出现在任何人浏览相册的列表里 —— 相册类查询一律先过 {@link #excludeInternalGroups}。
     *
     * <p><b>新头像已不再写这里</b>：现在走 {@link AvatarService} 的独立目录
     * （{@code ./data/avatar}，直链 {@code /avatar/raw/{uid}}）。这个分组只为两个目的保留：
     * ① 历史行的直链仍然可用（老用户头像不裂）；② 媒体库分页据此把历史头像挡在外面
     * （用户下次换头像时，旧的那一行会被顺手删掉，见 {@code WXLoginController#uploadAvatar}）。
     */
    public static final String GROUP_AVATAR = "avatar";

    /**
     * 分组保留字：宾客自助上传的照片。
     *
     * <p>它们与婚礼方自己放进来的照片<b>同等上墙</b>（这正是「实时上墙」的意义），
     * 但分组单独标出来，管理台上可以一眼筛出「哪些是宾客拍的」并按需下墙。
     */
    public static final String GROUP_GUEST = "guest";

    /**
     * 分组保留字：**分享封面的裁切产物**。
     *
     * <p>它进这张表只是为了复用 {@code /image/raw/{id}} 这条可缓存直链（微信要抓的
     * 就是它），但它<b>不是婚礼方的照片</b> —— 一张 300×300、压到 28KB 的小图夹在
     * 相册里只会碍事：挑照片时误选、看着像重复文件、还跟原图同名不同内容。
     * 所以与头像同一套待遇：落在库里，但相册类查询一律挡在外面（{@link #excludeInternalGroups}）。
     *
     * <p>并且<b>全站只留当前用的那一张</b>：每次裁出新封面就顺手删掉上一张
     * （{@link #dropPreviousCovers}），不留历史版本。
     */
    public static final String GROUP_SHARE_COVER = "share-cover";

    // ==================================================================
    //  上传治理：入库前夹体积 / 边长
    // ==================================================================

    /**
     * 入库前允许的最长边像素：超过就等比缩到它。
     *
     * <p><b>为什么是 1920</b>：手机原图 4000×3000 是常态（库里 id=41 就是 2.1MB 的
     * 直存原图，id=49 更是一张 21MB 的 PNG）；而这个站最大的看图场景是邀请函 H5
     * （手机屏，3 倍 DPR 也只要 ~1290）与大屏轮播（现场 1080p 屏幕）。
     * 1920 同时覆盖两者，再大就是纯浪费——每张图都要为它付一次「首屏全尺寸加载」。
     */
    public static final int UPLOAD_MAX_EDGE = 1920;

    /**
     * 入库 JPEG 的字节上限：超过按质量阶梯下调（复用封面的 {@link #toJpegUnder}）。
     *
     * <p>1920 边、质量 0.85 的照片通常 300–700KB，1MB 这条线只为极端细节图兜底，
     * 正常照片根本碰不到它。
     */
    public static final int UPLOAD_MAX_BYTES = 1024 * 1024;

    /**
     * {@link #clampForStorage} 的产物：可能被夹过的字节，以及**应与之一致**的
     * Content-Type 与文件名（PNG 转 JPEG 时扩展名跟着换，否则媒体库里
     * 「一张叫 .png 的 jpeg」能让人怀疑人生）。
     */
    public static final class StoredImage {
        private final byte[] data;
        private final String contentType;
        private final String filename;

        private StoredImage(byte[] data, String contentType, String filename) {
            this.data = data;
            this.contentType = contentType;
            this.filename = filename;
        }

        public static StoredImage of(byte[] data, String contentType, String filename) {
            return new StoredImage(data, contentType, filename);
        }

        public byte[] getData() { return data; }

        public String getContentType() { return contentType; }

        public String getFilename() { return filename; }
    }

    /**
     * 「排除头像」条件。
     *
     * <p>历史行的 {@code group_name} 可能是 NULL（统一媒体库之前入库的图），
     * 只写 {@code != 'avatar'} 会把这批 NULL 行整批排除掉 ——
     * 是个「改完储蓄了一批老照片全部消失」的坑，所以 NULL 也要算进来。
     */
    /**
     * 排除「内部用途」分组：历史头像 {@link #GROUP_AVATAR} + 分享封面 {@link #GROUP_SHARE_COVER}。
     *
     * <p>两者都只是<b>借这张表存字节、复用 {@code /image/raw/{id}} 直链</b>，并不是婚礼方的
     * 照片。相册、照片墙、媒体库分页三个入口必须共用这一道过滤 —— 只要有一处漏掉，
     * 就会出现「这边看不到、那边看得到」，而照片墙与控制台的<b>下标顺序是有契约的</b>，
     * 一漏就是「控制台高亮第 3 张、大屏在放第 4 张」。
     */
    private void excludeInternalGroups(LambdaQueryWrapper<Image> q) {
        q.and(w -> w.ne(Image::getGroupName, GROUP_AVATAR).or().isNull(Image::getGroupName));
        q.and(w -> w.ne(Image::getGroupName, GROUP_SHARE_COVER).or().isNull(Image::getGroupName));
    }

    /**
     * 与 {@link #getImages()} 同口径的可见图片数（排除头像 / 分享封面这类内部组）。
     *
     * <p>为什么不用 {@code count()}：概览上的「图片总数」要和媒体库列表对得上，
     * 而 {@code count()} 把内部组的行也算进去（实测差 1：列表 24、count 25）。
     */
    public long countVisible() {
        val q = Wrappers.<Image>lambdaQuery();
        excludeInternalGroups(q);
        return count(q);
    }

    /** 可见图片里「进大屏照片墙」的张数（同口径，供概览用） */
    public long countVisibleOnScreen() {
        val q = Wrappers.<Image>lambdaQuery().eq(Image::getScreenEnabled, true);
        excludeInternalGroups(q);
        return count(q);
    }

    /** 现存「分享封面产物」的 id（用于更换时清理上一张） */
    public List<Integer> coverIds() {
        val q = Wrappers.<Image>lambdaQuery()
                .eq(Image::getGroupName, GROUP_SHARE_COVER)
                .select(Image::getId);
        val ids = new ArrayList<Integer>();
        for (Image it : list(q)) {
            if (it != null && it.getId() != null) ids.add(it.getId());
        }
        return ids;
    }

    /**
     * 删掉**其它**分享封面产物，只留 {@code keepId} 这一张。
     *
     * <p><b>为什么要按文件名再扫一遍</b>：{@code GROUP_SHARE_COVER} 这个分组保留字是后来才有的，
     * 在它之前裁出来的封面（以及拿探针脚本造出来的）{@code group_name} 是空的 ——
     * 只按分组删，这些老产物会永远躺在库里、混进相册（实测 id=62/77/78 三张 15KB 小图
     * 就是这么来的）。封面产物的文件名都带 {@code share-cover} 前缀，按形态补扫一次。
     *
     * <p>失败只记日志：清理是顺手做的事，不该让「换封面」这个主动作失败。
     * 最坏结果是库里多留一张 28KB 的小图，而它本来也不出现在任何列表里。
     */
    public void dropPreviousCovers(Integer keepId) {
        try {
            // 全列名 + apply 参数化片段，不用 SFunction、不套嵌套 and、不走 lambdaQuery：
            // 与 existsByIdLite 同一套理由 —— 本工程的 MP 版本在拿不到实体列缓存
            // （TableInfo）时解析不了 SFunction，LambdaQueryWrapper 上又没有字符串版
            // 的 select/eq。apply 的 {0}/{1} 是参数化占位，不是字符串拼接，没有注入面。
            val q = Wrappers.<Image>query()
                    .apply("group_name = {0} OR filename LIKE {1}",
                            GROUP_SHARE_COVER, GROUP_SHARE_COVER + "%")
                    .select("id");
            if (keepId != null) q.ne("id", keepId);
            for (Image it : list(q)) {
                if (it == null || it.getId() == null) continue;
                // 双保险：SQL 里已经排除了 keepId，循环里再拦一次 ——
                // 删掉的必须是「其它」封面，keepId 这一张无论如何不能碰
                if (keepId != null && keepId.equals(it.getId())) continue;
                removeById(it.getId());
            }
        } catch (Exception e) {
            log.warn("[图片] 清理旧分享封面失败：{}", e.getMessage());
        }
    }

    /**
     * 这张图还在不在（**只查 id 列**，不碰 {@code file_data} 大字段）。
     *
     * <p><b>为什么不用 {@code getById} 判断存在性</b>：它按实体全列查询，
     * 会把整图 BLOB 一起读进堆 —— 现场照片动辄 2MB，只是为了问一句「在不在」
     * 就付这个代价不值得。
     *
     * <p><b>为什么用列名而不是 {@code Image::getId}</b>：与
     * {@link #detachAvatarReferences(int)} 同一套理由 —— 本工程的 MP 版本在拿不到
     * 实体列缓存（TableInfo）时会拒绝解析 SFunction，而「在不在」这种后台判断
     * 不值得为它引入实体上下文依赖（单测里也跑得起来）。
     */
    public boolean existsByIdLite(Integer id) {
        if (id == null) return false;
        val q = Wrappers.<Image>query()
                .eq("id", id)
                .select("id");
        return !list(q).isEmpty();
    }

    /**
     * 已带「排除头像」条件的空查询构造器。
     *
     * <p>为什么把私有过滤器开成公共入口：媒体库分页（{@code AdminQueryService#imagePage}）
     * 自己拼查询语句，此前没过这道过滤 —— 于是「相册里看不到头像、媒体库里看得到」，
     * 同一个库两个入口结果不一致。所有「给人看图片列表」的查询都必须从这里起手，
     * 别再各拼一份（规则漂移的代价就是某处又漏掉）。
     */
    public LambdaQueryWrapper<Image> queryExcludingAvatar() {
        val q = Wrappers.<Image>lambdaQuery();
        excludeInternalGroups(q);
        return q;
    }

    /**
     * 删除一张图片后，把还指着它的那些「历史头像」引用摘掉。
     *
     * <p><b>为什么必须有这一步</b>：早期头像复用的就是本站图片库（{@code /image/raw/{id}}），
     * 而「删除一张图片」这个管理动作并不会回头审视用户表 —— 于是留下了
     * <b>指向已删图片的头像</b>。它不带任何报错：请求回来 404，界面上是透明方块，
     * 看着像「头像功能坏了」，实际只是这张图没了。
     *
     * <p><b>为什么只是置空，而不是替一张默认图</b>：置空后由渲染侧（管理台
     * {@code AvatarCell} / 小程序）统一退回首字母占位 ——
     * 「没有头像」是一个明确的、各处表现一致的状态；让后端挑默认图只会多一处口径。
     *
     * <p>只精确匹配 {@code /image/raw/{id}}：新头像走 {@link AvatarService} 的
     * {@code /avatar/raw/{uid}}，与图片表无关，不受这里影响。
     *
     * @param imageId 被删除的图片 id
     * @return 被摘掉头像的用户条数（0 = 没人引用）
     */
    public int detachAvatarReferences(int imageId) {
        val link = "/image/raw/" + imageId;
        try {
            // 用列名而不是 lambda：本工程的 MP 版本在拿不到实体列缓存时会拒绝解析 SFunction，
            // 而「清引用」这种后台收尾动作不值得为它引入实体上下文依赖。
            val updated = userMapper.update(null,
                    Wrappers.<User>update()
                            .eq("avatar_url", link)
                            .setSql("avatar_url = NULL"));
            if (updated > 0) {
                log.info("删除图片 {} 时顺手清掉 {} 条悬空头像引用", imageId, updated);
            }
            return updated;
        } catch (Exception e) {
            // 清理失败不能反过来挡住删除：图片此刻已经删了，
            // 报错只会让人以为没删掉，而重复点击也救不回这条路。
            log.warn("清理悬空头像引用失败（图片 {}）：{}", imageId, e.getMessage());
            return 0;
        }
    }

    public boolean saveImage(MultipartFile file) throws IOException {
        return saveImageEntity(file, "") != null;
    }

    /**
     * 存图并返回落库实体（含自增 id）。
     *
     * <p>与 {@link #saveImage(MultipartFile)} 唯一的差别是<b>回 id</b>：宾客头像上传要把 id
     * 拼成 {@code /image/raw/{id}} 写回 {@code user.avatar_url}，布尔值不够用。
     *
     * @param groupName 分组；传 {@link #GROUP_AVATAR} 表示这是头像
     * @return 落库实体（含 id）；失败返回 {@code null}
     */
    public Image saveImageEntity(MultipartFile file, String groupName) throws IOException {
        // 入库前先「治理」：超限的图夹到 1920 边 / 1MB 以内（见 clampForStorage）。
        // 夹不动（解不了的格式）按原样进，绝不因为治理把上传搞失败。
        val stored = clampForStorage(file);
        Image image = new Image();
        image.setFilename(stored.getFilename());
        image.setFileType(stored.getContentType());
        image.setFileSize((long) stored.getData().length);
        image.setFileData(stored.getData());
        // 新上传一律不进大屏照片墙：库是全站相册，大屏只轮播显式勾选的那批（Q3）
        image.setScreenEnabled(false);
        // 统一媒体库（docs/11）：groupName 传空串 = 未分组
        image.setGroupName(groupName == null ? "" : groupName);
        image.setTags("");
        return save(image) ? image : null;
    }

    /**
     * 上传治理：把超过上限的图片夹到 {@link #UPLOAD_MAX_EDGE} 边 / {@link #UPLOAD_MAX_BYTES} 以内。
     *
     * <p><b>只治 JPEG 与 PNG</b>：这两种占了这个库的绝大多数（手机照片 + 截图/素材）。
     * GIF 动图、BMP、以及 ImageIO 解不了的格式（HEIC 等）一律原样入库 ——
     * 治理不能把「能动的小猪 GIF」治成一张静态图，也不能把解不了的图搞丢。
     *
     * <p><b>PNG 分两条路</b>：缩完逐像素看有没有真用上的透明区 —— 有就保持 PNG
     * （转 JPEG 会把透明压成白块，装饰素材直接毁掉），没有就转 JPEG
     * （照片存 PNG 是纯浪费，一张能差 20 倍）。
     *
     * <p><b>格式判定按魔数而不是客户端 Content-Type</b>：浏览器给的
     * {@code image/jpg}、空串、甚至 {@code application/octet-stream} 都见过，
     * 按它分流会把该治的图漏掉；文件头四个字节骗不了人。
     *
     * <p><b>本来就合规的图不重编码</b>：≤1920 边的图原样进，避免「上传即二次压缩」
     * 的累积质量损失——治理针对的是超限，不是所有上传。
     *
     * @return 夹取后的字节与一致的类型/文件名；任何一步出问题都<b>降级为原样入库</b>
     */
    private StoredImage clampForStorage(MultipartFile file) throws IOException {
        return clampBytes(file.getBytes(), file.getContentType(), file.getOriginalFilename());
    }

    /**
     * 治理核心（字节级）：上传链路与「存量一键治理」共用同一套规则。
     *
     * <p>规则见 {@link #clampForStorage} 的方法注释（只治 JPEG/PNG、按魔数判格式、
     * ≤1920 边不重编码、透明保 PNG、质量阶梯压到 1MB、任何失败降级原样）。
     *
     * <p><b>为什么存量治理也走这里而不是另写一套</b>：两处规则只要各写一份就会漂移——
     * 上传夹到 1920 而存量夹到 1600，宾客端就会出现「新传的图清晰、老图糊」，
     * 而这种差异没有任何测试会报错。
     */
    StoredImage clampBytes(byte[] raw, String type, String name) throws IOException {
        val format = sniffImageFormat(raw);
        if (format == null) {
            // 不是 JPEG/PNG（GIF/BMP/HEIC/伪装文件…）：原样入库。
            // thumbBytes 对解不了的图也会退回原图，两端行为一致，不会裂。
            return StoredImage.of(raw, type, name);
        }

        BufferedImage src;
        try {
            src = ImageIO.read(new ByteArrayInputStream(raw));
        } catch (Exception e) {
            log.warn("[图片] 上传图解码失败，按原样入库：{}", e.getMessage());
            return StoredImage.of(raw, type, name);
        }
        if (src == null || src.getWidth() <= 0 || src.getHeight() <= 0) {
            log.warn("[图片] 上传图解码结果为空（{}），按原样入库", format);
            return StoredImage.of(raw, type, name);
        }

        val w = src.getWidth();
        val h = src.getHeight();
        if (Math.max(w, h) <= UPLOAD_MAX_EDGE) {
            // 本来就合规：一个字节都不动，避免无谓的重新编码
            return StoredImage.of(raw, type, name);
        }

        val scale = (double) UPLOAD_MAX_EDGE / Math.max(w, h);
        val tw = Math.max(1, (int) Math.round(w * scale));
        val th = Math.max(1, (int) Math.round(h * scale));
        // 先缩到 ARGB：透明与否缩完再判（在缩好的小图上扫，比扫 8000×6000 原图快得多）
        val scaled = new BufferedImage(tw, th, BufferedImage.TYPE_INT_ARGB);
        val g = scaled.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,
                    RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.drawImage(src, 0, 0, tw, th, null);
        } finally {
            g.dispose();
        }

        if (hasAlpha(scaled)) {
            // 真用了透明区：保 PNG。字节不设阶梯——PNG 没有质量旋钮，
            // 而带透明的图在这个库里是少数（装饰素材），缩到 1920 已经砍掉大半。
            val out = new ByteArrayOutputStream();
            try {
                ImageIO.write(scaled, "png", out);
            } catch (IOException e) {
                log.warn("[图片] PNG 重编码失败，按原样入库：{}", e.getMessage());
                return StoredImage.of(raw, type, name);
            }
            val bytes = out.toByteArray();
            log.info("[图片] 上传 PNG 超限（{}x{} → {}x{}，保透明），{}KB → {}KB",
                    w, h, tw, th, raw.length / 1024, bytes.length / 1024);
            return StoredImage.of(bytes, "image/png", name);
        }

        // 不透明（含「PNG 存照片」）：铺白转 JPEG，质量阶梯压到上限以内
        val rgb = new BufferedImage(tw, th, BufferedImage.TYPE_INT_RGB);
        val g2 = rgb.createGraphics();
        try {
            g2.setColor(Color.WHITE);
            g2.fillRect(0, 0, tw, th);
            g2.drawImage(scaled, 0, 0, tw, th, null);
        } finally {
            g2.dispose();
        }
        try {
            val bytes = toJpegUnder(rgb, UPLOAD_MAX_BYTES);
            log.info("[图片] 上传图超限，已夹取（{}x{} → {}x{}，{}→{}，{}KB → {}KB）",
                    w, h, tw, th, format, "jpeg", raw.length / 1024, bytes.length / 1024);
            // 扩展名跟着格式走：PNG 转 JPEG 后还叫 .png，媒体库里就是「一张叫 png 的 jpg」
            return StoredImage.of(bytes, "image/jpeg", swapExt(name, "jpg"));
        } catch (IOException e) {
            log.warn("[图片] 夹取后 JPEG 编码失败，按原样入库：{}", e.getMessage());
            return StoredImage.of(raw, type, name);
        }
    }

    /**
     * 存量一键治理（P0-2 收尾）：把库里已存在的超限图按 {@link #clampBytes}
     * **原地重编码**。
     *
     * <p><b>为什么是原地改字节、而不是删了重传</b>：这张表里的 id 被三处引用——
     * {@code share.imageUrl}（分享封面）、{@code invite.photos[].url}（邀请函照片）、
     * 大屏勾选（{@code screen_enabled}）。删了重传会拿到新 id，三处引用全部悬空
     * （404 裂图且界面不报错，正是「删旧封面前先看配置指向谁」那个坑的放大版）。
     * 原地更新 {@code file_data/file_type/file_size/filename}，id 不动，引用全不断。
     *
     * <p><b>幂等</b>：治理过的图再跑一次，{@code clampBytes} 原样返回、字节没变小
     * 就不写库 —— 可以反复点，不会「越压越糊」。
     *
     * <p><b>只治 JPEG/PNG、只治超边长的</b>：与上传链路同一套规则（见
     * {@link #clampBytes}）。本来就合规的图（≤1920 边）一个字节都不动 ——
     * 存量治理不是「全库重压缩」，没必要为已经合规的图付累积质量损失。
     *
     * <p><b>失败不影响其它图</b>：逐张独立 try，单张解不动/写不动只计入 skipped，
     * 剩下的照常治。
     */
    public ExistingClampReport clampExisting() {
        val report = new ExistingClampReport();
        val all = list(Wrappers.<Image>lambdaQuery().orderByAsc(Image::getId));
        report.scanned = all.size();
        for (Image img : all) {
            if (img == null || img.getFileData() == null || img.getId() == null) continue;
            val before = img.getFileData().length;
            final StoredImage stored;
            try {
                stored = clampBytes(img.getFileData(), img.getFileType(), img.getFilename());
            } catch (Exception e) {
                // clampBytes 内部已把可预期失败降级为原样；这里是兜底 ——
                // 单张出问题只记 skipped，剩下的照常治（治理不该被一张坏图带崩）
                report.skipped += 1;
                log.warn("[图片] 存量治理跳过 id={}：{}", img.getId(), e.getMessage());
                continue;
            }
            val after = stored.getData().length;
            // 没变小就不动：合规图、夹不动的图、以及「PNG 保透明缩完反而更大」的病态图
            if (after >= before) {
                report.untouched += 1;
                continue;
            }
            val patch = new Image();
            patch.setId(img.getId());
            patch.setFileData(stored.getData());
            patch.setFileType(stored.getContentType());
            patch.setFileSize((long) after);
            patch.setFilename(stored.getFilename());
            if (updateById(patch)) {
                report.clamped += 1;
                report.savedBytes += before - after;
                report.items.add(new ExistingClampReport.Item(
                        img.getId(), img.getFilename(), before, after,
                        stored.getContentType()));
            } else {
                report.skipped += 1;
            }
        }
        log.info("[图片] 存量治理：扫描 {} 张，治理 {} 张，未动 {} 张，跳过 {} 张，节省 {}KB",
                report.scanned, report.clamped, report.untouched, report.skipped,
                report.savedBytes / 1024);
        return report;
    }

    /** {@link #clampExisting()} 的汇报：每张图治前治后多少字节（管理台要展示） */
    public static final class ExistingClampReport {
        public int scanned;
        public int clamped;
        public int untouched;
        public int skipped;
        public long savedBytes;
        public final List<Item> items = new ArrayList<>();

        public static final class Item {
            public final int id;
            public final String filename;
            public final long beforeBytes;
            public final long afterBytes;
            public final String contentType;

            Item(int id, String filename, long beforeBytes, long afterBytes, String contentType) {
                this.id = id;
                this.filename = filename;
                this.beforeBytes = beforeBytes;
                this.afterBytes = afterBytes;
                this.contentType = contentType;
            }
        }
    }

    /**
     * 按文件头魔数判 JPEG / PNG；其它格式（含解不了的）返回 {@code null}。
     *
     * <p>不信任客户端 Content-Type：见 {@link #clampForStorage} 的说明。
     */
    private static String sniffImageFormat(byte[] data) {
        if (data == null || data.length < 12) return null;
        val b0 = data[0] & 0xFF;
        val b1 = data[1] & 0xFF;
        val b2 = data[2] & 0xFF;
        val b3 = data[3] & 0xFF;
        // JPEG：FF D8 FF
        if (b0 == 0xFF && b1 == 0xD8 && b2 == 0xFF) return "jpeg";
        // PNG：89 50 4E 47 0D 0A 1A 0A
        if (b0 == 0x89 && b1 == 0x50 && b2 == 0x4E && b3 == 0x47) return "png";
        return null;
    }

    /** 逐像素扫透明通道（碰到第一个非全不透明像素即返回 true；全不透明图扫全量） */
    private static boolean hasAlpha(BufferedImage img) {
        if (!img.getColorModel().hasAlpha()) return false;
        val w = img.getWidth();
        val h = img.getHeight();
        for (var y = 0; y < h; y++) {
            for (var x = 0; x < w; x++) {
                if ((img.getRGB(x, y) >>> 24) != 0xFF) return true;
            }
        }
        return false;
    }

    /** 换扩展名（转换格式后用）；没有扩展名就补一个，点落在目录段里时不动原串 */
    private static String swapExt(String name, String ext) {
        if (name == null || name.isBlank()) return name;
        val dot = name.lastIndexOf('.');
        val slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        return dot > slash + 1 ? name.substring(0, dot + 1) + ext : name + "." + ext;
    }

    public Image getImage(Integer id) {
        val image = getById(id);
        return image;
    }

    /**
     * 全量图片（含 {@code file_data} 整图 BLOB）。
     *
     * <p><b>排序必须与 {@link #screenListMeta()} / {@code /admin/api/image/list} 一致（id 倒序）</b>：
     * 大屏按下标取第几张，控制台缩略走带显示的也是下标，两侧顺序不同就会出现
     * 「控制台高亮的当前张」与「大屏实际在放的那张」不是同一张。
     */
    public List<Image> getImages() {
        val q = Wrappers.<Image>lambdaQuery().orderByDesc(Image::getId);
        excludeInternalGroups(q);
        return list(q);
    }

    /**
     * 照片墙元信息列表：**只 select 点名的列，绝不带出 {@code file_data} 整图 BLOB**。
     *
     * <p>为什么要有它：{@link #getImages()}（{@code /image/list}）会把每张图的二进制一起
     * 序列化成 Base64 回给大屏——现场 25 张照片实测 <b>62 MB</b> 一个响应。新开一块屏要先把
     * 这 62 MB 下载完、再 JSON 解析完才出得来第一张图，表现就是「大屏同步很慢」；而且图片
     * 后面还要按 {@code /image/raw/{id}} 再取一遍，同一批字节传了两趟。
     *
     * <p>元信息列表只有几 KB，图片统一走可缓存的直链，新屏秒级对齐当前张。
     *
     * @return 全部图片的元信息（前端按 {@code screenEnabled} 自行筛「进照片墙」的那批）
     */
    public List<ImageMetaDto> screenListMeta() {
        val q = Wrappers.<Image>lambdaQuery()
                .select(Image::getId, Image::getFilename, Image::getFileType, Image::getFileSize,
                        Image::getScreenEnabled, Image::getGroupName, Image::getTags)
                // id 倒序：与 /admin/api/image/list（控制台）同一顺序，否则「第 N 张」两侧对不上
                .orderByDesc(Image::getId);
        // 与 getImages() 用同一道过滤：否则「相册少了头像」而「照片墙多了头像」，
        // 两侧下标就此错位（这两个列表的顺序是有契约的）
        excludeInternalGroups(q);
        val images = list(q);
        val out = new ArrayList<ImageMetaDto>(images.size());
        for (val image : images) {
            out.add(toMeta(image));
        }
        return out;
    }

    /**
     * 控制台用的「大屏照片墙」清单：**与 {@link #screenListMeta()} 同库、同序（id 倒序），
     * 并在这里就把「没标记就退回全部」的兜底规则做掉**。
     *
     * <p>为什么另开一个方法而不是让控制台自己 filter：兜底规则一旦在两处各写一遍就会漂移——
     * 大屏是「一张都没标记 → 退回全部」，控制台若只 filter 就会得到空列表，
     * 于是「控制台显示第 0 张、大屏在放另一张」。同一份规则由服务端给出，控制台与大屏
     * 拿到的<b>就是同一个列表</b>，下标天然对齐。
     *
     * @return 照片墙清单（已按「标记优先、无标记则全部」收敛），只含元信息
     */
    public List<ImageMetaDto> screenWallMeta() {
        val all = screenListMeta();
        val marked = new ArrayList<ImageMetaDto>(all.size());
        for (val meta : all) {
            if (Boolean.TRUE.equals(meta.getScreenEnabled())) marked.add(meta);
        }
        return marked.isEmpty() ? all : marked;
    }

    public List<Image> getImagesByIds(List<Integer> imgIds) {
        return listByIds(imgIds);
    }

    /**
     * 图片元信息转换：不含二进制，{@code url} 指向公开直链 {@code /image/raw/{id}}。
     *
     * <p>{@code groupName}/{@code tags} 统一把 null 归一为空串，与
     * {@code MediaService.toMeta} 保持一致（前端分池、筛选不受 null 干扰）。
     */
    public ImageMetaDto toMeta(Image image) {
        return new ImageMetaDto()
                .setId(image.getId())
                .setFilename(image.getFilename())
                .setFileType(image.getFileType())
                .setFileSize(image.getFileSize())
                .setUrl("/image/raw/" + image.getId())
                .setScreenEnabled(Boolean.TRUE.equals(image.getScreenEnabled()))
                .setGroupName(image.getGroupName() == null ? "" : image.getGroupName())
                .setTags(image.getTags() == null ? "" : image.getTags());
    }

    /**
     * 只取元信息（{@code select} 点名，绝不带出 {@code file_data} 整图 BLOB）。
     *
     * @return 元信息；图片不存在返回 {@code null}
     */
    public ImageMetaDto metaOf(Integer id) {
        if (id == null) return null;
        val image = getOne(Wrappers.<Image>lambdaQuery()
                .select(Image::getId, Image::getFilename, Image::getFileType, Image::getFileSize,
                        Image::getScreenEnabled, Image::getGroupName, Image::getTags)
                .eq(Image::getId, id));
        return image == null ? null : toMeta(image);
    }

    /**
     * 改文件名（统一媒体库 C-2，图片只有 {@code filename} 一个名，Q2 定案不改 {@code name}）。
     *
     * <p>只改**展示文件名**，{@code /image/raw/{id}} 地址不变，引用它的照片槽位不受影响。
     *
     * @return 是否更新成功（文件名空 或 图片不存在 → false）
     */
    public boolean rename(Integer id, String filename) {
        if (id == null || StringUtils.isBlank(filename)) return false;
        if (count(Wrappers.<Image>lambdaQuery().eq(Image::getId, id)) == 0) return false;
        return update(Wrappers.<Image>lambdaUpdate()
                .eq(Image::getId, id)
                .set(Image::getFilename, filename.trim()));
    }

    /**
     * 改分组 / 标签 / 「大屏照片墙轮播」标记（统一媒体库 C-1）。
     *
     * <p>语义铁律「**省略=不动，空串=清空**」：{@code groupName}/{@code tags} 传 null 表示
     * 这次不动这一项，传空串表示清空；{@code screenEnabled} 传 null 表示不触碰。
     * 只 set 点名列，绝不整实体回写（{@code file_data} 是整图 BLOB）。
     *
     * @return 是否更新成功（图片不存在 → false；三字段全 null → 视为空操作成功）
     */
    public boolean updateMeta(Integer id, String groupName, String tags, Boolean screenEnabled) {
        if (id == null) return false;
        if (count(Wrappers.<Image>lambdaQuery().eq(Image::getId, id)) == 0) return false;
        // 三个字段都没点名 = 无需改动，直接视作成功（也避免生成无 SET 的非法 UPDATE）
        if (groupName == null && tags == null && screenEnabled == null) return true;
        val update = Wrappers.<Image>lambdaUpdate().eq(Image::getId, id);
        if (groupName != null) update.set(Image::getGroupName, groupName);
        if (tags != null) update.set(Image::getTags, tags);
        if (screenEnabled != null) update.set(Image::getScreenEnabled, screenEnabled);
        return update(update);
    }

    /**
     * 批量把图片设 / 取消「进大屏照片墙轮播」，返回受影响条数。
     *
     * <p>与 {@code MediaService.setScreenEnabled} 对称（Q3）——只更新点名的列，
     * 绝不回写整实体（否则会把 {@code file_data} 整张图带出来重存一遍）。
     */
    public int setScreenEnabled(List<Integer> ids, boolean enabled) {
        if (ids == null || ids.isEmpty()) return 0;
        val update = Wrappers.<Image>lambdaUpdate()
                .in(Image::getId, ids)
                .set(Image::getScreenEnabled, enabled);
        return update(update) ? ids.size() : 0;
    }

    /**
     * **整墙替换**大屏照片墙：先把所有图片的「进大屏」标记清掉，再把给定的这批标上。
     *
     * <p>语义是「这一组图就是现在的照片墙」——环节 / 仪式的图片通道用它一次性换掉整面墙
     * （用户明确要「整墙替换」，而不是增量加入）。返回最终在墙上的张数。
     *
     * <p>两次都是**只 set 点名的列**，绝不整实体回写 {@code file_data}。
     */
    public int replaceScreenWall(List<Integer> ids) {
        val clear = Wrappers.<Image>lambdaUpdate().set(Image::getScreenEnabled, false);
        update(clear);
        if (ids == null || ids.isEmpty()) return 0;
        return setScreenEnabled(ids, true);
    }

    /**
     * 当前「进大屏」的图片 id（id 升序，与照片墙的展示顺序一致）。
     *
     * <p>环节开始前先取一份，结束时才能把照片墙**还原成原样**（环节快照的一部分）。
     */
    public List<Integer> screenWallIds() {
        return list(Wrappers.<Image>lambdaQuery()
                .eq(Image::getScreenEnabled, true)
                .orderByAsc(Image::getId))
                .stream().map(Image::getId).toList();
    }

    // ==================================================================
    //  缩略图（列表页专用）
    // ==================================================================

    /** 缩略图允许的边长区间（前端传什么都会夹到这里，防止被拿来当全尺寸转码器） */
    private static final int THUMB_MIN_EDGE = 64;
    private static final int THUMB_MAX_EDGE = 1280;

    /** 缩略图缓存条数上限（LRU）：一张约 20–60 KB，200 条约几 MB，够整个控制台与媒体库用 */
    private static final int THUMB_CACHE_MAX = 200;

    /** id+尺寸 → JPEG 字节。LRU：按最近使用淘汰，避免现场大图把堆吃满 */
    private final Map<String, byte[]> thumbCache = Collections.synchronizedMap(
            new LinkedHashMap<>(32, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, byte[]> eldest) {
                    return size() > THUMB_CACHE_MAX;
                }
            });

    /**
     * 生成缩略图（等比缩到最长边 {@code maxEdge} 的 JPEG）。
     *
     * <p><b>为什么必须有它</b>：控制台的三联缩略、照片列表，以及媒体库的图片格子，都在
     * 用小尺寸图位直连<b>原图</b>。现场 25 张照片里有 21 MB 的 PNG，一张列表就要下几十 MB：
     * 表现是「图片列表半天出不来 / 有的格子一直空着」，而大屏那边本来也要再取一遍原图，
     * 同一批字节传了两趟。列表要的是「认得出是哪张」，几百像素足够。
     *
     * <p>原图直链 {@code /image/raw/{id}} 保持不动：大屏全屏轮播与「本机预览」都该看原图。
     *
     * @param maxEdge 期望的最长边像素（会夹到 {@value #THUMB_MIN_EDGE}–{@value #THUMB_MAX_EDGE}）
     * @return JPEG 字节；图片不存在、或该图浏览器解不了（如 HEIC）时返回 {@code null}，
     *         由调用方退回原图，绝不因为「缩不了」就给出裂图
     */
    public byte[] thumbBytes(Integer id, int maxEdge) {
        if (id == null) return null;
        val edge = Math.min(Math.max(maxEdge, THUMB_MIN_EDGE), THUMB_MAX_EDGE);
        val key = id + "@" + edge;
        val cached = thumbCache.get(key);
        if (cached != null) return cached;

        val image = getImage(id);
        if (image == null || image.getFileData() == null) return null;

        try {
            val source = ImageIO.read(new ByteArrayInputStream(image.getFileData()));
            if (source == null) return null;
            val w = source.getWidth();
            val h = source.getHeight();
            if (w <= 0 || h <= 0) return null;
            val scale = Math.min(1.0, (double) edge / Math.max(w, h));
            val tw = Math.max(1, (int) Math.round(w * scale));
            val th = Math.max(1, (int) Math.round(h * scale));

            // TYPE_INT_RGB 没有 alpha：透明区必须先铺白，否则透明 PNG 会变黑块
            val out = new BufferedImage(tw, th, BufferedImage.TYPE_INT_RGB);
            val g = out.createGraphics();
            try {
                g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,
                        RenderingHints.VALUE_INTERPOLATION_BILINEAR);
                g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
                g.setColor(Color.WHITE);
                g.fillRect(0, 0, tw, th);
                g.drawImage(source, 0, 0, tw, th, null);
            } finally {
                g.dispose();
            }
            val bytes = new ByteArrayOutputStream();
            ImageIO.write(out, "jpg", bytes);
            val result = bytes.toByteArray();
            thumbCache.put(key, result);
            return result;
        } catch (Exception e) {
            // 解不了就交给调用方退回原图（现场可能传来 HEIC / 异常编码的图）
            log.warn("[图片] 生成缩略图失败（id={}）：{}", id, e.getMessage());
            return null;
        }
    }

    // ==================== 分享封面：真裁切 + 压到字节上限 ====================

    /** 封面默认边长（微信缩略图建议 ≥300×300） */
    public static final int COVER_DEFAULT_EDGE = 300;

    /** 封面默认字节上限：微信建议 ≤32KB，留 4KB 余量 */
    public static final int COVER_DEFAULT_MAX_BYTES = 28 * 1024;

    /**
     * 分享封面专用：按归一化矩形裁切 → 缩成方形 → 压到字节上限以内 → <b>存为新图</b>。
     *
     * <p><b>为什么必须真裁切而不是沿用焦点（focal）</b>：微信抓的是 {@code og:image}
     * 指向的那张图本身，它不认识我们的「显示哪一块」约定 —— 不真裁，卡片上就还是整张
     * 原图（现场照片动辄 2MB），而微信缩略图超过 32KB 是<b>直接不显示</b>，不是显示得慢。
     *
     * <p><b>为什么存成新图而不是覆盖原图</b>：原图还要给照片墙 / 邀请函槽位用，
     * 覆盖等于把库里那张也毁了；而分享封面往往要反复调，每次生成一张新的才不会
     * 「调坏一次就回不去」。代价是库里多几张小图（每张 ≤28KB），可以接受。
     *
     * <p><b>为什么不在这里顺手删旧封面</b>：删旧封面必须等站点配置改指新图之后
     * （先改指再删，否则配置指向一张已删除的图就是 404 裂图，且界面上不报错）。
     * 「生成」与「清理」是两个动作，调用方（{@code AdminController#imageCrop}）按
     * 这个顺序编排，本方法只负责生成。历史版本曾把两步合在一起，那正是
     * 「裁完没保存 → 封面裂了 → 重试还修不回来」的根因。
     *
     * @param sourceId 源图 id
     * @param x,y,w,h  选区（相对原图，0–1），由前端 {@code cropRectOf(1, nr, focal)} 算出
     * @param edge     目标边长（夹到 64–1280，见 {@link #clampCoverEdge(Integer)}）
     * @param maxBytes 字节上限（下限 4KB，见 {@link #clampCoverMaxBytes(Integer)}）
     * @return 落库的新图（含自增 id）；源图不存在 / 解不了 / 存失败 → {@code null}
     */
    public Image cropCover(Integer sourceId, double x, double y, double w, double h,
                           Integer edge, Integer maxBytes) {
        val target = clampCoverEdge(edge);
        val limit = clampCoverMaxBytes(maxBytes);

        val source = sourceId == null ? null : getImage(sourceId);
        if (source == null || source.getFileData() == null) return null;

        BufferedImage raw;
        try {
            raw = ImageIO.read(new ByteArrayInputStream(source.getFileData()));
        } catch (IOException e) {
            log.warn("[图片] 读取源图失败（id={}）：{}", sourceId, e.getMessage());
            return null;
        }
        if (raw == null || raw.getWidth() <= 0 || raw.getHeight() <= 0) {
            // 浏览器能传来 HEIC 之类的格式，ImageIO 解不了时返回 null 而不是抛异常
            log.warn("[图片] 源图无法解码（id={}），裁切封面失败", sourceId);
            return null;
        }

        // 归一化矩形 → 像素矩形。夹到边界内：前端算出来的理论上不会越界，
        // 但缩放过的图比例有舍入误差，越界会让 getSubimage 直接抛。
        val W = raw.getWidth();
        val H = raw.getHeight();
        val sx = clampInt((int) Math.round(clamp01(x) * W), 0, W - 1);
        val sy = clampInt((int) Math.round(clamp01(y) * H), 0, H - 1);
        val sw = clampInt((int) Math.round(clamp01(w) * W), 1, W - sx);
        val sh = clampInt((int) Math.round(clamp01(h) * H), 1, H - sy);
        BufferedImage crop = raw.getSubimage(sx, sy, sw, sh);
        // 选区不是正方形时居中取方（前端给的是 1:1，这里兜住异常入参，避免拉伸变形）
        if (sw != sh) {
            val side = Math.min(sw, sh);
            crop = crop.getSubimage((sw - side) / 2, (sh - side) / 2, side, side);
        }

        val out = new BufferedImage(target, target, BufferedImage.TYPE_INT_RGB);
        val g = out.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,
                    RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            g.setColor(Color.WHITE);
            g.fillRect(0, 0, target, target);
            g.drawImage(crop, 0, 0, target, target, null);
        } finally {
            g.dispose();
        }

        byte[] bytes;
        try {
            bytes = toJpegUnder(out, limit);
        } catch (IOException e) {
            log.warn("[图片] 封面 JPEG 编码失败（源 id={}）：{}", sourceId, e.getMessage());
            return null;
        }

        val image = new Image();
        image.setFilename("share-cover-" + System.currentTimeMillis() + ".jpg");
        image.setFileType("image/jpeg");
        image.setFileSize((long) bytes.length);
        image.setFileData(bytes);
        // 封面不是照片墙内容：大屏轮播只放显式勾选的那批
        image.setScreenEnabled(false);
        // 标成内部产物：相册 / 照片墙 / 媒体库分页都会把它挡在外面（见 GROUP_SHARE_COVER）
        image.setGroupName(GROUP_SHARE_COVER);
        image.setTags("");

        if (!save(image)) return null;
        /*
          旧封面的清理**不在这里做**：必须等调用方把站点配置改指新图之后再删
          （先改指再删），否则配置会短暂指向一张已删除的图 —— 那正是
          「裁完没点保存，封面 404」的来路。见 cropCover 的 javadoc 与
          AdminController#imageCrop 的编排。
        */
        return image;
    }

    /**
     * 封面边长入参的夹紧（null = 用默认值）。
     *
     * <p><b>为什么抽成公共静态</b>：裁切本身要按夹紧后的值画图，而
     * {@code CoverCropVo} 又要把它回报给前端 —— 两处各写一遍
     * {@code min(max(edge,64),1280)} 就会漂移，VO 汇报一个没被使用的边长，
     * 管理台上的数字就成了「说得很好听但没照做」的谎言。单一来源在这里。
     */
    public static int clampCoverEdge(Integer edge) {
        return Math.min(Math.max(edge == null ? COVER_DEFAULT_EDGE : edge, 64), 1280);
    }

    /** 封面字节上限入参的夹紧（null = 用默认值，下限 4KB），见 {@link #clampCoverEdge(Integer)} */
    public static int clampCoverMaxBytes(Integer maxBytes) {
        return Math.max(maxBytes == null ? COVER_DEFAULT_MAX_BYTES : maxBytes, 4 * 1024);
    }

    /**
     * 编码 JPEG 并把体积压到 {@code maxBytes} 以内：质量从 0.88 起步逐档下调。
     *
     * <p><b>为什么不用 {@code ImageIO.write(out,"jpg",...)}</b>：它只能用默认质量（0.75），
     * 体积随内容漂（实测 300px 下 20–40KB），压不压得进 32KB 全看运气 —— 而微信对超限的
     * 处理是「不显示」而不是「压缩显示」，这里必须自己把字节数卡死。
     *
     * @return 满足上限的那一版；一路压到 0.40 仍超限就返回<b>最小的那一版</b>
     *         （宁可糊一点，也不给一张超限必然裂的图）
     */
    private byte[] toJpegUnder(BufferedImage img, int maxBytes) throws IOException {
        byte[] best = null;
        for (int q = 88; q >= 40; q -= 6) {
            val data = writeJpeg(img, q / 100f);
            if (best == null || data.length < best.length) best = data;
            if (data.length <= maxBytes) return data;
        }
        return best;
    }

    /** 按指定质量编码 JPEG（显式压缩参数，见 {@link #toJpegUnder}） */
    private byte[] writeJpeg(BufferedImage img, float quality) throws IOException {
        val writer = ImageIO.getImageWritersByFormatName("jpg").next();
        val param = writer.getDefaultWriteParam();
        param.setCompressionMode(javax.imageio.ImageWriteParam.MODE_EXPLICIT);
        param.setCompressionQuality(quality);
        val out = new ByteArrayOutputStream();
        try (val ios = ImageIO.createImageOutputStream(out)) {
            writer.setOutput(ios);
            writer.write(null, new javax.imageio.IIOImage(img, null, null), param);
        } finally {
            writer.dispose();
        }
        return out.toByteArray();
    }

    private static double clamp01(double v) {
        return v < 0 ? 0 : v > 1 ? 1 : v;
    }

    private static int clampInt(int v, int lo, int hi) {
        return v < lo ? lo : v > hi ? hi : v;
    }
}
