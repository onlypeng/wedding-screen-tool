package vip.maosi.weddingServer.controller;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.databind.JsonNode;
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
import vip.maosi.weddingServer.dto.AdminOverviewDto;
import vip.maosi.weddingServer.dto.BulletManageDto;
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
import vip.maosi.weddingServer.service.ImageService;
import vip.maosi.weddingServer.service.MediaService;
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
@RestController
@RequestMapping("/admin/api")
public class AdminController {

    private static final String[] DATE_PATTERNS = {
            "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd"
    };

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
    @Autowired
    MediaService mediaService;
    @Autowired
    UserService userService;
    @Autowired
    SessionManagerUtils sessionManagerUtils;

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

    @PostMapping("/image/delete")
    public ResEntity<String> imageDelete(@RequestParam Integer id) {
        if (imageService.getById(id) == null) return RGenerator.resCustom(-1, "图片不存在");
        if (!imageService.removeById(id)) return RGenerator.resCustom(-1, "删除失败");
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
