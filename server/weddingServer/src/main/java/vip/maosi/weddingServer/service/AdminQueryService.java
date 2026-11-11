package vip.maosi.weddingServer.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import lombok.val;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.domain.Activity;
import vip.maosi.weddingServer.domain.ActivityJoin;
import vip.maosi.weddingServer.domain.ActivityPrize;
import vip.maosi.weddingServer.domain.ActivityWin;
import vip.maosi.weddingServer.domain.Bullet;
import vip.maosi.weddingServer.domain.Image;
import vip.maosi.weddingServer.domain.InviteRsvp;
import vip.maosi.weddingServer.domain.Media;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.ActivityAdminDto;
import vip.maosi.weddingServer.dto.AdminOverviewDto;
import vip.maosi.weddingServer.dto.BulletManageDto;
import vip.maosi.weddingServer.dto.ImageMetaDto;
import vip.maosi.weddingServer.dto.InviteRsvpManageDto;
import vip.maosi.weddingServer.dto.InviteRsvpStatVo;
import vip.maosi.weddingServer.dto.JoinAdminDto;
import vip.maosi.weddingServer.dto.PageResultDto;
import vip.maosi.weddingServer.dto.WinnerAdminDto;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 管理台的聚合查询（移植自主仓库 AdminService 语义，docs/06 §3.2）。
 *
 * <p>放这里而不是塞进 Controller：这些方法都要跨 5、6 张表，
 * 混在接口层会让「校验 / 鉴权 / 组装」三件事糊在一起。
 *
 * <p>与主仓库的差异（均已在 docs/06 定案）：
 * <ul>
 *   <li>{@code winPage / joinPage} 输出 {@link PageResultDto}（入参 page/size），
 *       组装逻辑与主仓库 {@code winnerList / joinList} 逐条一致，只是多了手动分页；</li>
 *   <li>{@code csvExport} 直接返回 CSV 字节（含 BOM），Controller 只负责响应头。</li>
 * </ul>
 *
 * @author Alex（工程师，移植）
 */
@Service
public class AdminQueryService {

    @Autowired
    ActivityService activityService;
    @Autowired
    ActivityPrizeService activityPrizeService;
    @Autowired
    ActivityJoinService activityJoinService;
    @Autowired
    ActivityWinService activityWinService;
    @Autowired
    BulletService bulletService;
    @Autowired
    InviteRsvpService inviteRsvpService;
    @Autowired
    ImageService imageService;
    @Autowired
    MediaService mediaService;
    @Autowired
    UserService userService;

    // ------------------------------------------------------------------
    //  概览
    // ------------------------------------------------------------------

    /**
     * 首页概览：一次请求把管理台要看的数字都取回来。
     *
     * <p>2026-11-11 扩充：加了回执（条数 / 出席人数合计）、照片墙上墙数、
     * 音乐数、视频数、奖品数 —— 婚礼当天真正会被问到的就是这几个数字
     * （「来多少人」「墙上多少张」），不用再翻到各子页去数。
     */
    public AdminOverviewDto overview() {
        val rsvp = inviteRsvpService.stat();
        return new AdminOverviewDto()
                .setActivityCount(activityService.count())
                .setJoinCount(activityJoinService.count())
                .setWinCount(activityWinService.count())
                .setGotCount(activityWinService.count(
                        Wrappers.<ActivityWin>lambdaQuery().eq(ActivityWin::getIsGet, true)))
                .setBulletCount(bulletService.count())
                .setImageCount(imageService.countVisible())
                .setUserCount(userService.count())
                .setBannedUserCount(userService.count(
                        Wrappers.<User>lambdaQuery().eq(User::getBan, true)))
                .setRsvpTotal(rsvp.total)
                .setRsvpPeople(rsvp.people)
                .setScreenImageCount(imageService.countVisibleOnScreen())
                .setMusicCount(mediaService.count(
                        Wrappers.<Media>lambdaQuery().eq(Media::getMediaKind, "audio")))
                .setVideoCount(mediaService.count(
                        Wrappers.<Media>lambdaQuery().eq(Media::getMediaKind, "video")))
                .setPrizeCount(activityPrizeService.count());
    }

    // ------------------------------------------------------------------
    //  活动与奖品
    // ------------------------------------------------------------------

    /** 活动列表，附带奖品数、参与人数、中奖数、是否已开奖 */
    public List<ActivityAdminDto> activityList() {
        val activities = activityService.list(Wrappers.<Activity>lambdaQuery().orderByDesc(Activity::getId));
        val list = new ArrayList<ActivityAdminDto>(activities.size());
        for (Activity activity : activities) {
            long winCount = activityWinService.count(Wrappers.<ActivityWin>lambdaQuery()
                    .eq(ActivityWin::getActivityId, activity.getId()));
            list.add(new ActivityAdminDto()
                    .setId(activity.getId())
                    .setActivityName(activity.getActivityName())
                    .setCode(activity.getCode())
                    .setActivityEndDate(activity.getActivityEndDate())
                    .setWinNum(activity.getWinNum())
                    .setActivityDesc(activity.getActivityDesc())
                    .setPrizeCount(activityPrizeService.count(Wrappers.<ActivityPrize>lambdaQuery()
                            .eq(ActivityPrize::getActivityId, activity.getId())))
                    .setJoinCount(activityJoinService.count(Wrappers.<ActivityJoin>lambdaQuery()
                            .eq(ActivityJoin::getActivityId, activity.getId())))
                    .setWinCount(winCount)
                    .setDrawn(winCount > 0));
        }
        return list;
    }

    /** 按活动查奖品，按排序码升序（与小程序端奖品列表同序） */
    public List<ActivityPrize> prizeList(Integer activityId) {
        return activityPrizeService.list(Wrappers.<ActivityPrize>lambdaQuery()
                .eq(ActivityPrize::getActivityId, activityId)
                .orderByAsc(ActivityPrize::getOrder)
                .orderByAsc(ActivityPrize::getId));
    }

    // ------------------------------------------------------------------
    //  中奖名单
    // ------------------------------------------------------------------

    /**
     * 中奖名单（不分页，组装逻辑与主仓库一致）。
     * {@link ScreenController} 推送大屏中奖名单与 CSV 导出都从这里取数。
     */
    public List<WinnerAdminDto> winnerList(Integer activityId) {
        val query = Wrappers.<ActivityWin>lambdaQuery().orderByDesc(ActivityWin::getDate);
        if (activityId != null) query.eq(ActivityWin::getActivityId, activityId);
        val wins = activityWinService.list(query);

        val list = new ArrayList<WinnerAdminDto>(wins.size());
        for (ActivityWin win : wins) {
            val user = userService.getById(win.getUid());
            if (user == null) continue; // 用户被清掉了，跳过这条脏数据
            val dto = new WinnerAdminDto()
                    .setId(win.getId())
                    .setUserId(win.getUid())
                    .setUserName(user.getNickName())
                    .setOpenid(user.getOpenid())
                    .setAvatarUrl(user.getAvatarUrl())
                    .setPrizeId(win.getActivityPrizeId())
                    .setDate(win.getDate())
                    .setIsGet(win.getIsGet() != null && win.getIsGet());
            val prize = activityPrizeService.getById(win.getActivityPrizeId());
            dto.setPrizeName(prize == null ? "（奖品已删除）" : prize.getPrizeName());
            list.add(dto);
        }
        return list;
    }

    /** 中奖名单分页：组装后再切页，total 反映「能展示出来的条数」（脏数据已剔除） */
    public PageResultDto<WinnerAdminDto> winPage(Integer activityId, int page, int size) {
        val all = winnerList(activityId);
        return pageOf(all, page, size);
    }

    // ------------------------------------------------------------------
    //  参与名单
    // ------------------------------------------------------------------

    /** 参与名单（不分页，组装逻辑与主仓库一致）：谁参加了、有没有中奖 */
    public List<JoinAdminDto> joinList(Integer activityId) {
        val query = Wrappers.<ActivityJoin>lambdaQuery().orderByDesc(ActivityJoin::getId);
        if (activityId != null) query.eq(ActivityJoin::getActivityId, activityId);
        val joins = activityJoinService.list(query);
        if (joins.isEmpty()) return new ArrayList<>();

        // 一次把中奖的 (activityId, uid) 组合捞出来做字典，避免在循环里逐条查库
        val winQuery = Wrappers.<ActivityWin>lambdaQuery();
        if (activityId != null) winQuery.eq(ActivityWin::getActivityId, activityId);
        val wonKeys = new HashSet<String>();
        for (val win : activityWinService.list(winQuery)) {
            wonKeys.add(win.getActivityId() + "#" + win.getUid());
        }

        // 用户、活动名各自批量取一次
        val uids = joins.stream().map(ActivityJoin::getUid).filter(Objects::nonNull)
                .collect(Collectors.toSet());
        val users = uids.isEmpty() ? Map.<Integer, User>of()
                : userService.listByIds(uids).stream()
                .collect(Collectors.toMap(User::getId, u -> u, (a, b) -> a));
        val activityNames = joins.stream().map(ActivityJoin::getActivityId).filter(Objects::nonNull)
                .collect(Collectors.toSet()).stream()
                .collect(Collectors.toMap(id -> id, id -> {
                    val a = activityService.getById(id);
                    return a == null ? "（活动已删除）" : a.getActivityName();
                }));

        val list = new ArrayList<JoinAdminDto>(joins.size());
        for (val join : joins) {
            val user = users.get(join.getUid());
            list.add(new JoinAdminDto()
                    .setId(join.getId())
                    .setActivityId(join.getActivityId())
                    .setActivityName(activityNames.get(join.getActivityId()))
                    .setUserId(join.getUid())
                    // 用户行已不存在时给出显式占位，别让管理台出现空白单元格
                    .setUserName(user == null ? "（用户已注销）" : user.getNickName())
                    .setAvatarUrl(user == null ? null : user.getAvatarUrl())
                    .setIsWin(wonKeys.contains(join.getActivityId() + "#" + join.getUid()))
                    .setDate(join.getDate()));
        }
        return list;
    }

    /** 参与名单分页（组装后再切页，理由同 {@link #winPage}） */
    public PageResultDto<JoinAdminDto> joinPage(Integer activityId, int page, int size) {
        return pageOf(joinList(activityId), page, size);
    }

    // ------------------------------------------------------------------
    //  图片墙
    // ------------------------------------------------------------------

    /** 图片列表分页（仅元信息，{@code file_data} 绝不带出来；url 指向 /image/raw/{id}） */
    public PageResultDto<ImageMetaDto> imagePage(int page, int size) {
        // 从「排除头像」的构造器起手：媒体库是婚礼方挑照片的地方，
        // 历史那批宾客头像（group_name='avatar'）一屏自拍夹在婚礼照片中间，
        // 既慢又容易选错。新头像已不进图片库，这里挡的是历史行。
        val query = imageService.queryExcludingAvatar()
                .select(Image::getId, Image::getFilename, Image::getFileType, Image::getFileSize,
                        Image::getScreenEnabled, Image::getGroupName, Image::getTags)
                .orderByDesc(Image::getId);
        val result = imageService.page(new Page<>(page, size), query);
        val list = new ArrayList<ImageMetaDto>(result.getRecords().size());
        for (Image image : result.getRecords()) {
            // 统一经 ImageService.toMeta 组装（groupName/tags null 归一为空串），与媒体库保持一致
            list.add(imageService.toMeta(image));
        }
        return PageResultDto.of(list, result.getTotal(), result.getCurrent(), result.getSize());
    }

    // ------------------------------------------------------------------
    //  弹幕与用户
    // ------------------------------------------------------------------

    /**
     * 弹幕分页。
     *
     * @param keyword    模糊匹配弹幕内容或发布者昵称，可空
     * @param onlyNormal 只看未封禁用户的内容
     */
    public PageResultDto<BulletManageDto> bulletPage(int pageNum, int pageSize, String keyword, boolean onlyNormal) {
        val query = Wrappers.<Bullet>lambdaQuery().orderByDesc(Bullet::getDate);

        if (StringUtils.isNotBlank(keyword)) {
            // 昵称不在 bullet 表上，先按昵称把候选 uid 捞出来，再和内容一起做 OR
            val matchedUids = userService.list(Wrappers.<User>lambdaQuery()
                            .like(User::getNickName, keyword)).stream()
                    .map(User::getId).collect(Collectors.toList());
            val kw = keyword.trim();
            query.and(w -> {
                w.like(Bullet::getText, kw);
                if (!matchedUids.isEmpty()) w.or().in(Bullet::getUid, matchedUids);
            });
        }

        if (onlyNormal) {
            // 关键：封禁过滤必须放在分页之前。先分页再逐条剔除会让每页越翻越少、总数失真。
            val bannedUids = bannedUserIds();
            if (!bannedUids.isEmpty()) query.notIn(Bullet::getUid, bannedUids);
        }

        val result = bulletService.page(new Page<>(pageNum, pageSize), query);
        val list = new ArrayList<BulletManageDto>(result.getRecords().size());
        for (Bullet bullet : result.getRecords()) {
            val user = userService.getById(bullet.getUid());
            if (user == null) continue;
            // BulletManageDto 继承 Bullet，链式 setter 在父类处会变回 Bullet，因此逐条赋值
            val dto = new BulletManageDto();
            dto.setId(bullet.getId());
            dto.setDate(bullet.getDate());
            dto.setText(bullet.getText());
            dto.setUid(bullet.getUid());
            dto.setIsUserBan(user.getBan() != null && user.getBan());
            dto.setNickName(user.getNickName());
            dto.setAvatarUrl(user.getAvatarUrl());
            list.add(dto);
        }
        return PageResultDto.of(list, result.getTotal(), result.getCurrent(), result.getSize());
    }

    /** 用户分页，可按昵称/openid 搜索、可只看封禁用户 */
    public PageResultDto<User> userPage(int pageNum, int pageSize, String keyword, boolean onlyBanned) {
        val query = Wrappers.<User>lambdaQuery().orderByDesc(User::getId);
        if (StringUtils.isNotBlank(keyword)) {
            val kw = keyword.trim();
            query.and(w -> w.like(User::getNickName, kw).or().like(User::getOpenid, kw));
        }
        if (onlyBanned) query.eq(User::getBan, true);

        val result = userService.page(new Page<>(pageNum, pageSize), query);
        return PageResultDto.of(result.getRecords(), result.getTotal(), result.getCurrent(), result.getSize());
    }

    /** 被封禁用户的 id 集合（弹幕清理与列表过滤共用） */
    public Set<Integer> bannedUserIds() {
        return userService.list(Wrappers.<User>lambdaQuery()
                        .select(User::getId).eq(User::getBan, true)).stream()
                .map(User::getId).collect(Collectors.toSet());
    }

    // ------------------------------------------------------------------
    //  CSV 导出
    // ------------------------------------------------------------------

    /**
     * 中奖名单导出的 CSV 字节（docs/06 §3.2 {@code csvExport}）。
     *
     * <p>两点细节：开头加 UTF-8 BOM，否则 Excel 打开中文会乱码；
     * 字段里的逗号与引号按 CSV 规范转义，防止昵称里的标点把列冲散。
     *
     * @param activityId   活动过滤；null = 全部活动
     * @param activityName CSV「活动」列的文案（活动名或「全部活动」）
     * @return 带 BOM 的 CSV 字节，交由 Controller 以附件形式下载
     */
    public byte[] csvExport(Integer activityId, String activityName) {
        val winners = winnerList(activityId);
        val format = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss");
        val sb = new StringBuilder("\uFEFF");
        sb.append("序号,活动,中奖人,奖品,中奖时间,领取状态\n");
        int index = 1;
        for (val w : winners) {
            sb.append(index++).append(',')
                    .append(csvCell(activityName)).append(',')
                    .append(csvCell(StringUtils.defaultIfBlank(w.getUserName(), "（无昵称）"))).append(',')
                    .append(csvCell(w.getPrizeName())).append(',')
                    .append(w.getDate() == null ? "" : format.format(w.getDate())).append(',')
                    .append(Boolean.TRUE.equals(w.getIsGet()) ? "已领取" : "待领取")
                    .append('\n');
        }
        return sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    /** CSV 单元格转义：含逗号/引号/换行时用双引号包裹，内部引号翻倍 */
    private String csvCell(String value) {
        if (value == null) return "";
        if (value.contains(",") || value.contains("\"") || value.contains("\n")) {
            return '"' + value.replace("\"", "\"\"") + '"';
        }
        return value;
    }

    // ------------------------------------------------------------------
    //  出席回执（RSVP）
    // ------------------------------------------------------------------

    /**
     * 回执分页：可按出席意向过滤，最近修改的在前。
     *
     * <p>列名一律字符串（{@code orderByDesc("update_date")}）而不是方法引用 ——
     * Lambda 在没有 Spring 上下文的 standalone 单测里解析不了，见
     * {@code InviteRsvpService} 的类注释。
     */
    public PageResultDto<InviteRsvpManageDto> rsvpPage(int pageNum, int pageSize, String attend) {
        val query = Wrappers.<InviteRsvp>query().orderByDesc("update_date");
        if (StringUtils.isNotBlank(attend)) query.eq("attend", attend.trim());
        val result = inviteRsvpService.page(new Page<>(pageNum, pageSize), query);
        val list = new ArrayList<InviteRsvpManageDto>(result.getRecords().size());
        for (val r : result.getRecords()) {
            list.add(new InviteRsvpManageDto()
                    .setId(r.getId())
                    .setName(r.getName())
                    .setAttend(r.getAttend())
                    .setCount(r.getCount())
                    .setNote(r.getNote())
                    .setCreateTime(r.getCreateDate() == null ? null : r.getCreateDate().getTime())
                    .setUpdateTime(r.getUpdateDate() == null ? null : r.getUpdateDate().getTime()));
        }
        return PageResultDto.of(list, result.getTotal(), result.getCurrent(), result.getSize());
    }

    /** 回执汇总（卡片四数字 + 总人数） */
    public InviteRsvpStatVo rsvpStat() {
        val s = inviteRsvpService.stat();
        return new InviteRsvpStatVo()
                .setTotal(s.total)
                .setConfirmed(s.yes)
                .setUnsure(s.unsure)
                .setAbsent(s.no)
                .setPeople(s.people);
    }

    /**
     * 回执导出 CSV（BOM + 转义，同 {@link #csvExport}）。
     *
     * <p>导<b>全部</b>不做筛选分页：回执量级就是宾客数（一场婚礼几百条封顶），
     * 导出一半名单比不导出更坏——按名单订酒席时没人会去点第二页。
     */
    public byte[] rsvpCsv() {
        val all = inviteRsvpService.list(Wrappers.<InviteRsvp>query().orderByDesc("update_date"));
        val format = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss");
        val sb = new StringBuilder("\uFEFF");
        sb.append("称呼,出席意向,出席人数,祝福,首次提交,最近修改\n");
        for (val r : all) {
            sb.append(csvCell(r.getName())).append(',')
                    .append(attendLabel(r.getAttend())).append(',')
                    .append(r.getCount() == null ? "" : r.getCount()).append(',')
                    .append(csvCell(r.getNote())).append(',')
                    .append(r.getCreateDate() == null ? "" : format.format(r.getCreateDate())).append(',')
                    .append(r.getUpdateDate() == null ? "" : format.format(r.getUpdateDate())).append('\n');
        }
        return sb.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    /** 出席意向三态的中文列名（空值给空串，别在 CSV 里留 null） */
    private static String attendLabel(String attend) {
        if (attend == null) return "";
        return switch (attend) {
            case InviteRsvp.ATTEND_YES -> "如约出席";
            case InviteRsvp.ATTEND_UNSURE -> "需要考虑";
            case InviteRsvp.ATTEND_NO -> "遗憾错过";
            default -> attend;
        };
    }

    // ------------------------------------------------------------------
    //  内部工具
    // ------------------------------------------------------------------

    /** 对已组装好的列表做手动分页（size<=0 视为 10；越界返回空页） */
    private static <T> PageResultDto<T> pageOf(List<T> all, int page, int size) {
        int pageNum = Math.max(page, 1);
        int pageSize = size <= 0 ? 10 : size;
        int from = Math.min((pageNum - 1) * pageSize, all.size());
        int to = Math.min(from + pageSize, all.size());
        return PageResultDto.of(new ArrayList<>(all.subList(from, to)), all.size(), pageNum, pageSize);
    }
}
