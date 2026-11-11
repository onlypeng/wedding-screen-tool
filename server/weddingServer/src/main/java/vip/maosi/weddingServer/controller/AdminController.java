package vip.maosi.weddingServer.controller;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.databind.JsonNode;
import lombok.extern.slf4j.Slf4j;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import vip.maosi.weddingServer.domain.Activity;
import vip.maosi.weddingServer.domain.ActivityPrize;
import vip.maosi.weddingServer.domain.ActivityWin;
import vip.maosi.weddingServer.domain.Bullet;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.ActivityAdminDto;
import vip.maosi.weddingServer.dto.CoverCropVo;
import vip.maosi.weddingServer.dto.AdminOverviewDto;
import vip.maosi.weddingServer.dto.BulletManageDto;
import vip.maosi.weddingServer.dto.DbBackupVo;
import vip.maosi.weddingServer.dto.ImageMetaDto;
import vip.maosi.weddingServer.dto.JoinAdminDto;
import vip.maosi.weddingServer.dto.MediaMetaDto;
import vip.maosi.weddingServer.dto.PageResultDto;
import vip.maosi.weddingServer.dto.WinnerAdminDto;
import vip.maosi.weddingServer.meta.SessionKeys;
import vip.maosi.weddingServer.response.DefinedCode;
import vip.maosi.weddingServer.response.RGenerator;
import vip.maosi.weddingServer.response.ResEntity;
import vip.maosi.weddingServer.service.AdminQueryService;
import vip.maosi.weddingServer.service.ActivityService;
import vip.maosi.weddingServer.service.ActivityPrizeService;
import vip.maosi.weddingServer.service.ActivityWinService;
import vip.maosi.weddingServer.service.BulletService;
import vip.maosi.weddingServer.service.DbBackupService;
import vip.maosi.weddingServer.service.ImageService;
import vip.maosi.weddingServer.service.MediaService;
import vip.maosi.weddingServer.service.SitePublicConfigService;
import vip.maosi.weddingServer.service.SiteSettingService;
import vip.maosi.weddingServer.service.UserService;
import vip.maosi.weddingServer.util.SessionManagerUtils;

import java.io.IOException;
import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;

/**
 * Web 管理台接口（docs/06 §4.1，23 端点）。
 *
 * <p>统一前缀 {@code /admin/api}，全部由 {@code JwtAuthFilter} 的 ADMIN 角色规则
 * （{@code /admin/api/**}）保护；登录沿用 {@code GET /manage/login?pwd=}（P1-03：
 * 不新增 /admin/api/login）。USER Token 访问 → HTTP 403，未带 Token → HTTP 401。
 *
 * <p>覆盖范围：概览统计、活动与奖品维护、手动开奖与重置、中奖名单与领取核销、
 * CSV 导出、参与名单、弹幕审核与清理、用户封禁、图片墙管理与投放。
 *
 * <p>与主仓库的形状差异（docs/06 §4.1 定案）：分页入参 {@code page/size}、
 * 出参 {@link PageResultDto}；activity/save 与 prize/save 用 JSON body；
 * user/ban 参数名 {@code banned}（兼容主仓库 {@code isBan}）。
 *
 * @author Alex（工程师，移植）
 */
@Slf4j
@RestController
@RequestMapping("/admin/api")
public class AdminController {

    private static final String[] DATE_PATTERNS = {
            "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd"
    };

    /**
     * 封面直链里的图片 id：兼容 {@code /image/raw/{id}} 与
     * {@code https://域名/image/raw/{id}} 两种填法（管理台两种都认，见 ShareCard）。
     */
    private static final java.util.regex.Pattern RAW_IMAGE_ID =
            java.util.regex.Pattern.compile("/image/raw/(\\d+)\\s*$");

    /**
     * 分享封面裁切的互斥锁：把「生成新图 → 改站点配置 → 删旧图」整段串行化，
     * 见 {@link #imageCrop}。控制器是单例，这个实例字段就是全站唯一的锁。
     */
    private final Object coverCropLock = new Object();

    @Autowired
    AdminQueryService adminQueryService;
    @Autowired
    ActivityService activityService;
    @Autowired
    ActivityPrizeService activityPrizeService;
    @Autowired
    ActivityWinService activityWinService;
    @Autowired
    BulletService bulletService;
    @Autowired
    ImageService imageService;
    /** 数据库备份（sqlite VACUUM INTO；见 DbBackupService） */
    @Autowired
    DbBackupService dbBackupService;
    @Autowired
    MediaService mediaService;
    @Autowired
    UserService userService;
    @Autowired
    SessionManagerUtils sessionManagerUtils;
    /** 读当前生效配置（分享封面指到哪张图） */
    @Autowired
    SitePublicConfigService sitePublicConfigService;
    /** 必要时把站点配置改指新封面（见 {@link #imageCrop}） */
    @Autowired
    SiteSettingService siteSettingService;

    // ==================== 1. 概览 ====================

    @GetMapping("/overview")
    public ResEntity<AdminOverviewDto> overview() {
        return RGenerator.resSuccess(adminQueryService.overview());
    }

    // ==================== 2~6. 活动 ====================

    @GetMapping("/activity/list")
    public ResEntity<List<ActivityAdminDto>> activityList() {
        return RGenerator.resSuccess(adminQueryService.activityList());
    }

    /**
     * 新建或更新活动。body 为 Activity JSON：新增不带 id，修改带 id。
     * {@code activityEndDate} 以字符串传入，兼容 {@code yyyy-MM-dd HH:mm[:ss]} 与
     * {@code yyyy-MM-dd}（含 T 分隔），避免前端时区与格式来回踩坑——因此这里手动
     * 摘字段组装而不是整实体反序列化（全局 ObjectMapper 的日期格式是带时刻的）。
     */
    @PostMapping("/activity/save")
    public ResEntity<Activity> activitySave(@RequestBody JsonNode bodyNode) {
        if (bodyNode == null || !bodyNode.isObject()) return RGenerator.resCustom(-1, "请求体必须是一个 JSON 对象");
        val body = new Activity();
        if (bodyNode.hasNonNull("id")) body.setId(bodyNode.get("id").asInt());
        body.setActivityName(bodyNode.path("activityName").asText(null));
        body.setCode(bodyNode.path("code").asText(null));
        body.setActivityDesc(bodyNode.path("activityDesc").asText(null));
        if (bodyNode.hasNonNull("winNum")) body.setWinNum(bodyNode.get("winNum").asInt());
        if (StringUtils.isBlank(body.getActivityName())) return RGenerator.resCustom(-1, "活动名称不能为空");
        if (StringUtils.isBlank(body.getCode())) return RGenerator.resCustom(-1, "活动 code 不能为空");
        JsonNode endDateNode = bodyNode.get("activityEndDate");
        Date endDate = parseDate(endDateNode == null || endDateNode.isNull() ? null : endDateNode.asText());
        if (endDate == null) return RGenerator.resCustom(-1, "结束时间格式不正确");

        // code 是前台查询活动的唯一键，必须唯一
        val duplicated = activityService.getOne(Wrappers.<Activity>lambdaQuery()
                .eq(Activity::getCode, body.getCode()));
        if (duplicated != null && (body.getId() == null || !duplicated.getId().equals(body.getId()))) {
            return RGenerator.resCustom(-1, "活动 code「" + body.getCode() + "」已被占用");
        }

        body.setActivityEndDate(endDate);
        if (body.getId() == null) {
            activityService.save(body);
            return RGenerator.resSuccess("新建成功", body);
        }
        if (activityService.getById(body.getId()) == null) return RGenerator.resCustom(-1, "活动不存在");
        if (!activityService.updateById(body)) return RGenerator.resCustom(-1, "更新失败");
        return RGenerator.resSuccess("更新成功", body);
    }

    @PostMapping("/activity/delete")
    public ResEntity<String> activityDelete(@RequestParam Integer id) {
        val activity = activityService.getById(id);
        if (activity == null) return RGenerator.resCustom(-1, "活动不存在");
        // 连带清掉奖品、中奖与参与记录，避免留下孤儿数据
        activityPrizeService.remove(Wrappers.<ActivityPrize>lambdaQuery()
                .eq(ActivityPrize::getActivityId, id));
        activityService.resetActivity(id, true);
        if (!activityService.removeById(id)) return RGenerator.resCustom(-1, "删除失败");
        return RGenerator.resSuccess("删除成功");
    }

    /** 手动开奖；force=true 时先清空旧结果重开（重复开奖按主仓库语义拒绝） */
    @PostMapping("/activity/draw")
    public ResEntity<List<WinnerAdminDto>> activityDraw(@RequestParam Integer activityId,
                                                        @RequestParam(defaultValue = "false") Boolean force) {
        val pair = activityService.drawActivity(activityId, Boolean.TRUE.equals(force));
        if (pair.getLeft() != 0) return RGenerator.resCustom(pair.getLeft(), pair.getRight());
        return RGenerator.resSuccess("开奖成功", adminQueryService.winnerList(activityId));
    }

    /** 重置开奖结果；clearJoin=true 时同时清空参与记录 */
    @PostMapping("/activity/reset")
    public ResEntity<String> activityReset(@RequestParam Integer activityId,
                                           @RequestParam(defaultValue = "false") Boolean clearJoin) {
        val pair = activityService.resetActivity(activityId, Boolean.TRUE.equals(clearJoin));
        if (pair.getLeft() == 0) return RGenerator.resSuccess(pair.getRight());
        return RGenerator.resCustom(pair.getLeft(), pair.getRight());
    }

    // ==================== 7~9. 奖品 ====================

    @GetMapping("/prize/list")
    public ResEntity<List<ActivityPrize>> prizeList(@RequestParam Integer activityId) {
        return RGenerator.resSuccess(adminQueryService.prizeList(activityId));
    }

    /** 新建或更新奖品。body 为 ActivityPrize JSON：新增不带 id，修改带 id。 */
    @PostMapping("/prize/save")
    public ResEntity<ActivityPrize> prizeSave(@RequestBody ActivityPrize body) {
        if (body == null) return RGenerator.resCustom(-1, "请求体不能为空");
        if (StringUtils.isBlank(body.getPrizeName())) return RGenerator.resCustom(-1, "奖品名称不能为空");
        if (body.getCount() == null || body.getCount() < 0) return RGenerator.resCustom(-1, "数量不能为负数");
        if (body.getActivityId() == null || activityService.getById(body.getActivityId()) == null) {
            return RGenerator.resCustom(-1, "活动不存在");
        }
        if (body.getOrder() == null || body.getOrder().isBlank()) body.setOrder("0");
        if (body.getId() == null) {
            body.setId(null);
            activityPrizeService.save(body);
            return RGenerator.resSuccess("新建成功", body);
        }
        if (activityPrizeService.getById(body.getId()) == null) return RGenerator.resCustom(-1, "奖品不存在");
        if (!activityPrizeService.updateById(body)) return RGenerator.resCustom(-1, "更新失败");
        return RGenerator.resSuccess("更新成功", body);
    }

    @PostMapping("/prize/delete")
    public ResEntity<String> prizeDelete(@RequestParam Integer id) {
        if (activityPrizeService.getById(id) == null) return RGenerator.resCustom(-1, "奖品不存在");
        val used = activityWinService.count(Wrappers.<ActivityWin>lambdaQuery()
                .eq(ActivityWin::getActivityPrizeId, id));
        if (used > 0) {
            return RGenerator.resCustom(-1, "该奖品已被 " + used + " 位中奖者占用，请先重置开奖结果");
        }
        if (!activityPrizeService.removeById(id)) return RGenerator.resCustom(-1, "删除失败");
        return RGenerator.resSuccess("删除成功");
    }

    // ==================== 10~13. 中奖名单 ====================

    @GetMapping("/win/list")
    public ResEntity<PageResultDto<WinnerAdminDto>> winList(@RequestParam(required = false) Integer activityId,
                                                            @RequestParam(defaultValue = "1") Integer page,
                                                            @RequestParam(defaultValue = "10") Integer size) {
        return RGenerator.resSuccess(adminQueryService.winPage(activityId,
                page == null ? 1 : page, size == null ? 10 : size));
    }

    /** 标记 / 取消领取 */
    @PostMapping("/win/got")
    public ResEntity<String> winGot(@RequestParam Integer id, @RequestParam Boolean got) {
        val win = activityWinService.getById(id);
        if (win == null) return RGenerator.resCustom(-1, "中奖记录不存在");
        win.setIsGet(got);
        if (!activityWinService.updateById(win)) return RGenerator.resCustom(-1, "更新失败");
        return RGenerator.resSuccess(Boolean.TRUE.equals(got) ? "已标记为已领取" : "已取消领取标记");
    }

    /** 撤销某条中奖记录（名额可通过重新开奖回收） */
    @PostMapping("/win/revoke")
    public ResEntity<String> winRevoke(@RequestParam Integer id) {
        if (activityWinService.getById(id) == null) return RGenerator.resCustom(-1, "中奖记录不存在");
        if (!activityWinService.removeById(id)) return RGenerator.resCustom(-1, "撤销失败");
        return RGenerator.resSuccess("已撤销");
    }

    /**
     * 导出中奖名单为 CSV（附件下载）。UTF-8 带 BOM（Excel 中文兼容）；
     * 中文文件名用 RFC 5987 的 {@code filename*} 形式。
     */
    @GetMapping("/win/export")
    public ResponseEntity<byte[]> winExport(@RequestParam(required = false) Integer activityId)
            throws UnsupportedEncodingException {
        String activityName = "全部活动";
        if (activityId != null) {
            val activity = activityService.getById(activityId);
            if (activity != null) activityName = activity.getActivityName();
        }
        byte[] body = adminQueryService.csvExport(activityId, activityName);
        String filename = "中奖名单-" + activityName + ".csv";
        String encoded = URLEncoder.encode(filename, StandardCharsets.UTF_8).replace("+", "%20");
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"winners.csv\"; filename*=UTF-8''" + encoded)
                .body(body);
    }

    // ==================== 14. 参与名单 ====================

    @GetMapping("/join/list")
    public ResEntity<PageResultDto<JoinAdminDto>> joinList(@RequestParam(required = false) Integer activityId,
                                                           @RequestParam(defaultValue = "1") Integer page,
                                                           @RequestParam(defaultValue = "10") Integer size) {
        return RGenerator.resSuccess(adminQueryService.joinPage(activityId,
                page == null ? 1 : page, size == null ? 10 : size));
    }

    // ==================== 15~17. 弹幕 ====================

    /**
     * 弹幕分页。
     *
     * @param flag 传 1 表示只看未封禁用户的内容（参数名与语义照主仓库）
     */
    @GetMapping("/bullet/list")
    public ResEntity<PageResultDto<BulletManageDto>> bulletList(@RequestParam(defaultValue = "1") Integer page,
                                                                @RequestParam(defaultValue = "10") Integer size,
                                                                @RequestParam(required = false) String keyword,
                                                                @RequestParam(required = false) Integer flag) {
        boolean onlyNormal = Integer.valueOf(1).equals(flag);
        return RGenerator.resSuccess(adminQueryService.bulletPage(page, size, keyword, onlyNormal));
    }

    @PostMapping("/bullet/delete")
    public ResEntity<String> bulletDelete(@RequestParam Integer id) {
        if (bulletService.getById(id) == null) return RGenerator.resCustom(-1, "弹幕不存在");
        if (!bulletService.removeById(id)) return RGenerator.resCustom(-1, "删除失败");
        return RGenerator.resSuccess("删除成功");
    }

    /**
     * 批量清理弹幕。
     *
     * @param scope   all=全部；banned=仅发过弹幕的被封禁用户（默认）；keyword=仅内容匹配 keyword 的
     * @param keyword scope=keyword 时必填
     */
    @PostMapping("/bullet/clear")
    public ResEntity<Integer> bulletClear(@RequestParam(defaultValue = "banned") String scope,
                                          @RequestParam(required = false) String keyword) {
        com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper<Bullet> query = Wrappers.lambdaQuery();
        if ("banned".equalsIgnoreCase(scope)) {
            val bannedUids = adminQueryService.bannedUserIds();
            if (bannedUids.isEmpty()) return RGenerator.resSuccess("没有被封禁用户，无需清理", 0);
            query.in(Bullet::getUid, bannedUids);
        } else if ("keyword".equalsIgnoreCase(scope)) {
            if (StringUtils.isBlank(keyword)) return RGenerator.resCustom(-1, "请提供要清理的关键词");
            query.like(Bullet::getText, keyword.trim());
        } else if (!"all".equalsIgnoreCase(scope)) {
            return RGenerator.resCustom(-1, "scope 只支持 all / banned / keyword");
        }

        long before = bulletService.count();
        if (!bulletService.remove(query)) return RGenerator.resCustom(-1, "清理失败");
        long removed = before - bulletService.count();
        return RGenerator.resSuccess("已清理 " + removed + " 条弹幕", (int) removed);
    }

    // ==================== 18~19. 用户 ====================

    @GetMapping("/user/list")
    public ResEntity<PageResultDto<User>> userList(@RequestParam(defaultValue = "1") Integer page,
                                                   @RequestParam(defaultValue = "10") Integer size,
                                                   @RequestParam(required = false) String keyword,
                                                   @RequestParam(defaultValue = "false") Boolean onlyBanned) {
        return RGenerator.resSuccess(adminQueryService.userPage(page, size, keyword,
                Boolean.TRUE.equals(onlyBanned)));
    }

    /**
     * 封禁 / 解禁用户。两种定位方式：传 {@code uid} 直接定位；或传 {@code bulletId}
     * 通过弹幕反查发布者（从弹幕行直接禁言）。参数名 {@code banned}（docs/06 §4.1 #19），
     * 兼容主仓库的 {@code isBan}。
     */
    @PostMapping("/user/ban")
    public ResEntity<String> userBan(@RequestParam(required = false) Integer uid,
                                     @RequestParam(required = false) Integer bulletId,
                                     @RequestParam(required = false) Boolean banned,
                                     @RequestParam(required = false) Boolean isBan) {
        Boolean target = banned != null ? banned : isBan;
        if (target == null) return RGenerator.resCustom(-1, "请提供 banned 参数");
        Integer targetUid = uid;
        if (targetUid == null && bulletId != null) {
            val bullet = bulletService.getById(bulletId);
            if (bullet == null) return RGenerator.resCustom(-1, "弹幕不存在");
            targetUid = bullet.getUid();
        }
        if (targetUid == null) return RGenerator.resCustom(-1, "请提供 uid 或 bulletId");
        val user = userService.getById(targetUid);
        if (user == null) return RGenerator.resCustom(-1, "用户不存在");

        // 显式列名的 UpdateWrapper：不依赖 MP 实体缓存，standalone 单测可直接跑
        val update = Wrappers.<User>update()
                .eq("`id`", targetUid)
                .set("`ban`", target)
                .set("`ban_date`", target ? new Date() : null);
        if (!userService.update(update)) return RGenerator.resCustom(-1, "操作失败");
        return RGenerator.resSuccess(target ? "已封禁" : "已解禁");
    }

    // ==================== 20~23. 图片墙 ====================

    @GetMapping("/image/list")
    public ResEntity<PageResultDto<ImageMetaDto>> imageList(@RequestParam(defaultValue = "1") Integer page,
                                                            @RequestParam(defaultValue = "10") Integer size) {
        return RGenerator.resSuccess(adminQueryService.imagePage(page, size));
    }

    /**
     * 控制台专用：**与大屏拿到同一份照片墙清单**（{@link ImageService#screenWallMeta()}）。
     *
     * <p>为什么不复用 {@code /admin/api/image/list}：那是「图片库分页」（id 倒序、含未标记的照片），
     * 而大屏按 <b>照片墙集合</b> 的下标翻页。两者集合不同、顺序不同，控制台按分页下标高亮
     * 「当前张」就会与大屏正在放的那张对不上（正是「控制台当前图片与大屏不一致」的根因）。
     * 这里直接给照片墙清单，控制台无需再 filter，下标即大屏下标。
     */
    @GetMapping("/image/screen-list")
    public ResEntity<List<ImageMetaDto>> imageScreenList() {
        return RGenerator.resSuccess(imageService.screenWallMeta());
    }

    /** 复用既有 ImageService 存储链路（BLOB 入库；响应形状与既有 /image/upload 一致） */
    @PostMapping("/image/upload")
    public ResEntity<String> imageUpload(@RequestParam("file") MultipartFile file) throws IOException {
        if (file.isEmpty()) return RGenerator.resCustom(-1, "图片不能为空");
        if (!imageService.saveImage(file)) return RGenerator.resCustom(-1, "上传失败");
        return RGenerator.resSuccess("上传成功");
    }

    /**
     * 存量一键治理（P0-2 收尾）：把库里超限的图按上传同一套规则<b>原地重编码</b>。
     *
     * <p>为什么要它：上传链路在 P0-2 加了「超限即夹」，但治理之前入库的老图
     * （含一张 21MB 的 PNG）还躺在库里 —— 显示侧虽然全走 thumb，BLOB 本身
     * 仍占着库文件体积，备份/迁移都要为它付代价。这个端点补上「存量」这一半。
     *
     * <p><b>id 不变所以引用不断</b>：原地更新 {@code file_data/file_type/file_size/filename}，
     * {@code share.imageUrl} / {@code invite.photos[].url} / 大屏勾选全部照旧有效
     * （删了重传会拿到新 id，三处引用全部悬空 404）。规则与幂等性见
     * {@link ImageService#clampExisting()}。
     */
    @PostMapping("/image/clamp-existing")
    public ResEntity<ImageService.ExistingClampReport> imageClampExisting() {
        return RGenerator.resSuccess(imageService.clampExisting());
    }

    /**
     * 立即备份数据库（sqlite：{@code VACUUM INTO} 在线一致性备份；
     * MySQL：明确返回 unsupported，备份归数据库侧职责）。
     *
     * <p>为什么值得一个端点：项目是 sqlite 单文件，此前零备份策略 ——
     * 库一坏全站历史（回执/弹幕/抽奖记录）全没。见 {@link DbBackupService}。
     */
    @PostMapping("/db/backup")
    public ResEntity<DbBackupVo> dbBackup() {
        return RGenerator.resSuccess(dbBackupService.backup());
    }

    /** 已有备份列表（新的在前，管理台「概览 → 数据备份」卡展示）。 */
    @GetMapping("/db/backups")
    public ResEntity<List<DbBackupVo>> dbBackups() {
        return RGenerator.resSuccess(dbBackupService.list());
    }

    /**
     * 分享封面裁切：按选区<b>真裁一张</b>并压到微信缩略图上限，存为新图（docs：微信分享卡片）。
     *
     * <p><b>为什么不能沿用邀请函那套焦点（focal）</b>：微信抓的是 {@code og:image} 指向的
     * 那张图本身，它不认识「显示哪一块」的约定 —— 不真裁，卡片上就还是整张原图
     * （现场照片动辄 2MB），而微信对超过 32KB 的缩略图是<b>不显示</b>，不是显示得慢，
     * 表现上跟「压根没配图」一模一样，极难排查。
     *
     * <p>源图保持不动：照片墙 / 邀请函槽位还在用它，覆盖等于把库里那张也毁了。
     *
     * <p><b>三步的编排顺序不能换</b>（这是「裁完封面裂了」类事故的唯一防线）：
     * <ol>
     *   <li>生成新封面（此时旧封面还活着，一切可回退）；</li>
     *   <li>站点配置改指新图 —— <b>先改指</b>；</li>
     *   <li>才删旧封面 —— <b>后删</b>。</li>
     * </ol>
     * 反过来的话，配置会先指向一张已删除的图（404 裂图，且界面上不报错）；
     * 而改指这一步万一失败，<b>旧封面一张都不删</b>，用户重试一次就能自愈。
     *
     * @param id       源图 id
     * @param x,y,w,h  选区（相对原图的比例，0–1），由前端 {@code cropRectOf(1, nr, focal)} 算出
     * @param edge     目标边长（默认 300，夹到 64–1280，见 {@code ImageService#clampCoverEdge}）
     * @param maxBytes 字节上限（默认 28KB，见 {@code ImageService#clampCoverMaxBytes}）
     */
    @PostMapping("/image/crop")
    public ResEntity<CoverCropVo> imageCrop(@RequestParam Integer id,
                                            @RequestParam double x,
                                            @RequestParam double y,
                                            @RequestParam double w,
                                            @RequestParam double h,
                                            @RequestParam(required = false) Integer edge,
                                            @RequestParam(required = false) Integer maxBytes) {
        // 夹紧后的值才是真正画图的那个：VO 必须照它汇报，否则管理台上的数字会说谎
        val limit = ImageService.clampCoverMaxBytes(maxBytes);
        val target = ImageService.clampCoverEdge(edge);

        /*
          整段加锁：这一步是「生成新图 + 改站点配置 + 删旧图」三个动作，
          两个管理 tab 同时裁封面会让它们交叉 —— 某一方会把另一方刚生成的封面
          当成「旧封面」删掉。锁放控制器这一层：ImageService 不知道配置的事，
          而配置读写在另一个 Service 里，跨服务的锁只能由编排方持有。
        */
        synchronized (coverCropLock) {
            val image = imageService.cropCover(id, x, y, w, h, edge, maxBytes);
            if (image == null) {
                return RGenerator.resCustom(-1,
                        "裁切失败：源图不存在，或格式服务端解不了（HEIC 等浏览器能传、ImageIO 读不了的图）");
            }

            /*
              ⚠️ 为什么这里要回头改一次站点配置：
              「保存」是前端另一步动作 —— 若用户裁完直接关页面，配置里 share.imageUrl
              仍指着旧封面，而旧封面紧接着就被删掉，于是封面 404（微信卡片表现为
              「没有图」，界面上还不会报错）。所以只要配置指的正是被清掉的旧封面，
              就在这里直接改成新的：前端随后保存时提交的也是这个新值，两边一致。

              两个条件任一满足就改指（不能只比「本次快照」）：
              ① 配置正指着即将被删掉的旧封面；
              ② 配置指的图<b>已经不存在</b>了 —— 这是上一次改指失败留下的烂摊子。
                 按快照比永远修不回来（旧封面早删了，快照是空的），按存在性判断，
                 重试一次就能自愈。这就是「重试不能自愈」的修法。
            */
            val beforeIds = imageService.coverIds();
            val currentUrl = currentShareImageUrl();
            val currentId = parseRawImageId(currentUrl);
            val dangling = currentId != null && !imageService.existsByIdLite(currentId);
            val repoint = currentId != null
                    && !currentId.equals(image.getId())
                    && (dangling || beforeIds.contains(currentId));

            val synced = repoint && patchShareCoverUrl("/image/raw/" + image.getId());
            if (repoint && !synced) {
                /*
                  改指失败**绝不删旧封面**：配置此刻仍指向一张活着的旧图，重试即可自愈；
                  硬着头皮删下去，才是把「裁坏了」变成「封面裂了、还修不回来」。
                  新封面已落库（share-cover 组，不进任何列表），下次裁切会顺手清掉它。
                */
                return RGenerator.resCustom(-1,
                        "新封面已生成，但更新站点配置失败 —— 旧封面仍在正常使用，请重试");
            }

            // 配置已经指向新图，此刻删旧封面才是安全的
            imageService.dropPreviousCovers(image.getId());

            val size = image.getFileSize() == null ? 0 : image.getFileSize().intValue();
            val vo = new CoverCropVo()
                    .setId(image.getId())
                    .setUrl("/image/raw/" + image.getId())
                    .setBytes(size)
                    .setEdge(target)
                    .setWithinLimit(size <= limit)
                    .setConfigSynced(synced);
            return RGenerator.resSuccess(size <= limit
                    ? "已生成封面（" + size + " 字节，在 32KB 以内）"
                    : "已生成封面，但压到最小仍有 " + size + " 字节，微信可能不显示图", vo);
        }
    }

    /**
     * 把站点配置的分享封面改指到 {@code newUrl}。
     *
     * @return 是否写成功（失败由调用方决定「不删旧图、报错等重试」）
     */
    private boolean patchShareCoverUrl(String newUrl) {
        try {
            siteSettingService.savePatch(
                    "{\"share\":{\"imageUrl\":\"" + newUrl + "\"}}");
            return true;
        } catch (Exception e) {
            log.warn("[封面] 改指站点配置失败（{}）：{}", newUrl, e.getMessage());
            return false;
        }
    }

    /**
     * 从封面地址里取图片 id：兼容 {@code /image/raw/{id}} 直链与
     * {@code https://域名/image/raw/{id}} 绝对地址（两种填法管理台都认）。
     *
     * @return 图片 id；不是本站图片直链（外链 / 空 / 占位值）返回 {@code null}
     */
    private Integer parseRawImageId(String url) {
        if (url == null || url.isBlank()) return null;
        val m = RAW_IMAGE_ID.matcher(url.trim());
        return m.find() ? Integer.valueOf(m.group(1)) : null;
    }

    /**
     * 当前生效的分享封面地址（读不到就返回 null，绝不因此中断裁切）。
     *
     * <p>走 {@code effectiveShare()} 而不是直接读 yaml：覆盖值只深合并进 DTO、
     * 从不回写，读原始配置会拿到「上一次保存前」的旧值，判断就错了。
     */
    private String currentShareImageUrl() {
        try {
            val share = sitePublicConfigService.effectiveShare();
            return share == null ? null : share.getImageUrl();
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 站点配置的分享封面正指着这张图时，先把它摘掉再删图。
     *
     * <p><b>为什么必须先摘再删</b>：{@code og:image} 就是 {@code share.imageUrl}，
     * 删完不摘就是一条 404 的 og:image —— 微信对 404 的处理是「卡片没图」，
     * 与没配图一模一样，界面上同样不报错。顺序反了就意味着配置曾指向一张
     * 已不存在的图，正是这套链路一直在防的事。
     *
     * <p>失败只记日志：此刻图还没删，最坏结果是留下一条指向活图的引用（不裂）；
     * 若因为改不了配置就拒绝删图，管理台会连图都删不掉。
     */
    private void detachShareReferenceIfNeeded(int imageId) {
        try {
            val currentId = parseRawImageId(currentShareImageUrl());
            if (currentId == null || currentId != imageId) return;
            if (patchShareCoverUrl("")) {
                log.info("删除图片 {} 时顺手清掉了分享封面引用", imageId);
            }
        } catch (Exception e) {
            log.warn("清理分享封面引用失败（图片 {}）：{}", imageId, e.getMessage());
        }
    }

    @PostMapping("/image/delete")
    public ResEntity<String> imageDelete(@RequestParam Integer id) {
        if (imageService.getById(id) == null) return RGenerator.resCustom(-1, "图片不存在");
        // 先摘分享封面引用（og:image 指着这张图的话，删完就是 404 裂图），再删图
        detachShareReferenceIfNeeded(id);
        if (!imageService.removeById(id)) return RGenerator.resCustom(-1, "删除失败");
        // 图片没了，但用户表上可能还留着 /image/raw/{id} 这类历史头像 ——
        // 不摘掉就是「头像区一块透明方块」，而它不会报错，看的人只会以为头像功能坏了
        imageService.detachAvatarReferences(id);
        return RGenerator.resSuccess("删除成功");
    }

    /**
     * 通知大屏刷新图片墙（广播 code 2）。id 参数为兼容 docs/06 契约保留，
     * worktree 的图片墙没有「单张展示位」概念，广播语义与既有 /image/sendImgsToDisplay 一致。
     */
    @PostMapping("/image/display")
    public ResEntity<String> imageDisplay(@RequestParam(required = false) Integer id) {
        val pair = sessionManagerUtils.sendMessageToAll(SessionKeys.WEDDING_SHOW.name(), "更新图片",
                null, DefinedCode.UPDATE_IMG);
        if (pair.getLeft() == 0) {
            return RGenerator.resSuccess("已通知大屏刷新图片墙", null);
        }
        return RGenerator.resSuccess("当前没有大屏在线，大屏打开时会自动拉取最新照片", null);
    }

    /**
     * 批量把图片设 / 取消「进大屏照片墙轮播」（docs/08 §2.4 #18，G7-1 必需）。
     *
     * <p>与 {@code POST /media/screen-batch} 对称（Q3 定案：用 image 表 {@code screen_enabled}
     * 标记，而不是 {@code PublicScreen.photos[]}）。勾选 = 进大屏照片墙轮播集合，
     * 取消勾选即移出；大屏照片墙 = {@code screen_enabled=true} 的图片集合。
     *
     * @param ids     逗号分隔的图片 id
     * @param enabled true 加入 / false 移出
     * @return 受影响的图片条数
     */
    @PostMapping("/image/screen-batch")
    public ResEntity<Integer> imageScreenBatch(@RequestParam String ids,
                                               @RequestParam(defaultValue = "true") Boolean enabled) {
        val idList = parseIds(ids);
        val affected = imageService.setScreenEnabled(idList, Boolean.TRUE.equals(enabled));
        return RGenerator.resSuccess(Boolean.TRUE.equals(enabled)
                ? "已把 " + affected + " 张照片加入大屏照片墙轮播"
                : "已把 " + affected + " 张照片移出大屏照片墙轮播", affected);
    }

    // ==================== 24~26. 统一媒体库（docs/11 §1.3，挂 /admin/api/** 自动 ADMIN） ====================

    /**
     * 改图片分组 / 标签 / 大屏可用（契约 C-1，docs/11 §1.3）。
     *
     * <p>语义铁律「**省略=不动，空串=清空**」：`groupName`/`tags` 省略（null）表示这次不动，
     * 传空串表示清空；`screenEnabled` 省略则不触碰。只 set 点名列，绝不回写 `file_data` 整图。
     *
     * @return 更新后的 {@link ImageMetaDto}；图片不存在 → {@code code:-1}
     */
    @PostMapping("/image/meta")
    public ResEntity<ImageMetaDto> imageMeta(@RequestParam Integer id,
                                             @RequestParam(required = false) String groupName,
                                             @RequestParam(required = false) String tags,
                                             @RequestParam(required = false) Boolean screenEnabled) {
        boolean touchAny = groupName != null || tags != null || screenEnabled != null;
        if (touchAny && !imageService.updateMeta(id, groupName, tags, screenEnabled)) {
            return RGenerator.resCustom(-1, "图片不存在");
        }
        val meta = imageService.metaOf(id);
        if (meta == null) return RGenerator.resCustom(-1, "图片不存在");
        return RGenerator.resSuccess("已更新", meta);
    }

    /**
     * 改图片文件名（契约 C-2，docs/11 §1.3）。
     *
     * <p>只改**展示文件名**，{@code /image/raw/{id}} 直链不变（引用它的照片槽位不受影响）。
     *
     * @return 更新后的 {@link ImageMetaDto}；文件名空 → {@code code:-1}；id 不存在 → {@code code:-1}
     */
    @PostMapping("/image/rename")
    public ResEntity<ImageMetaDto> imageRename(@RequestParam Integer id,
                                               @RequestParam(required = false) String filename) {
        if (StringUtils.isBlank(filename)) return RGenerator.resCustom(-1, "文件名不能为空");
        if (!imageService.rename(id, filename)) return RGenerator.resCustom(-1, "图片不存在");
        return RGenerator.resSuccess("已改名", imageService.metaOf(id));
    }

    /**
     * 改媒体（音/视频）分组 / 标签 / 大屏可用（契约 C-3，docs/11 §1.3）。
     *
     * <p>语义同 C-1（省略=不动，空串=清空）。复用既有
     * {@code MediaService.updateMeta(id, groupName, tags, screenEnabled)}。
     * 注意此路径为 **POST**，与公开 {@code GET /media/meta}（单条元信息）不冲突。
     *
     * @return 更新后的 {@link MediaMetaDto}；资源不存在 → {@code code:-1}
     */
    @PostMapping("/media/meta")
    public ResEntity<MediaMetaDto> mediaMeta(@RequestParam Integer id,
                                             @RequestParam(required = false) String groupName,
                                             @RequestParam(required = false) String tags,
                                             @RequestParam(required = false) Boolean screenEnabled) {
        boolean touchAny = groupName != null || tags != null || screenEnabled != null;
        if (touchAny && !mediaService.updateMeta(id, groupName, tags, screenEnabled)) {
            return RGenerator.resCustom(-1, "资源不存在");
        }
        val media = mediaService.getById(id);
        if (media == null) return RGenerator.resCustom(-1, "资源不存在");
        return RGenerator.resSuccess("已更新", mediaService.toMeta(media));
    }

    // ==================== 内部工具 ====================

    /** 解析逗号分隔的 id 串（脏数据跳过，不整批失败） */
    private static List<Integer> parseIds(String raw) {
        if (StringUtils.isBlank(raw)) return List.of();
        val out = new java.util.ArrayList<Integer>();
        for (String part : raw.split(",")) {
            try {
                out.add(Integer.valueOf(part.trim()));
            } catch (NumberFormatException ignored) {
                // 前端传了脏数据就跳过这一项
            }
        }
        return out;
    }

    /** 依次尝试几种常见格式，都失败返回 null（主仓库 AdminController 惯例，照搬） */
    private Date parseDate(String text) {
        if (StringUtils.isBlank(text)) return null;
        val normalized = text.trim().replace('T', ' ');
        for (String pattern : DATE_PATTERNS) {
            try {
                return new SimpleDateFormat(pattern).parse(normalized);
            } catch (ParseException ignored) {
                // 继续试下一种
            }
        }
        return null;
    }
}
