package vip.maosi.weddingServer.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import java.util.Date;
import lombok.val;
import org.springframework.stereotype.Service;
import vip.maosi.weddingServer.domain.InviteRsvp;
import vip.maosi.weddingServer.mapper.InviteRsvpMapper;

/**
 * 宾客出席回执（RSVP）：邀请函 H5 提交、本人回显、汇总统计。
 *
 * <p><b>为什么 Service 里一律用字符串列名而不是 {@code InviteRsvp::getGuestKey} 这类
 * 方法引用</b>：MP 的 Lambda 解析在没有 Spring 上下文 / MyBatis 配置的 standalone
 * 单测里会抛 {@code can not find lambda cache}（本仓库 {@code detachAvatarReferences}
 * 当年就踩过），而这里每条查询都要在单测里直跑。写法统一，也少一类环境差异。
 */
@Service
public class InviteRsvpService extends ServiceImpl<InviteRsvpMapper, InviteRsvp> {

    /**
     * 提交 / 修改回执：按 {@code guest_key} <b>一人一条</b>，重复提交覆盖
     * （保留首次 {@code create_date}，只刷新内容与 {@code update_date}）。
     *
     * <p>为什么不是「插入优先、冲突再更新」之外更复杂的方案：婚礼场景同一宾客
     * 两部手机同时提交的概率约等于零，先查后写足够；真正要防的是<b>同一个人
     * 被写成两行</b>（汇总人数会虚高），唯一约束 + 覆盖语义已经挡住。
     *
     * @return true = 落库成功
     */
    public boolean submit(String guestKey, String name, String attend, Integer count, String note) {
        val now = new Date();
        val safeName = trimToNull(name);
        val safeNote = trimToNull(note);
        val safeCount = count == null ? 1 : Math.min(Math.max(count, 1), 20);

        val existing = getOne(Wrappers.<InviteRsvp>query()
                .eq("guest_key", guestKey)
                .select("id", "guest_key"), false);
        if (existing != null && existing.getId() != null) {
            return update(null, Wrappers.<InviteRsvp>update()
                    .eq("guest_key", guestKey)
                    .set("name", safeName)
                    .set("attend", attend)
                    .set("count", safeCount)
                    .set("note", safeNote)
                    .set("update_date", now));
        }
        return save(new InviteRsvp()
                .setGuestKey(guestKey)
                .setName(safeName)
                .setAttend(attend)
                .setCount(safeCount)
                .setNote(safeNote)
                .setCreateDate(now)
                .setUpdateDate(now));
    }

    /** 我的回执（未提交过返回 null） */
    public InviteRsvp mine(String guestKey) {
        if (guestKey == null || guestKey.isBlank()) return null;
        return getOne(Wrappers.<InviteRsvp>query().eq("guest_key", guestKey), false);
    }

    /**
     * 汇总统计：确认出席组数 / 总人数 / 待定 / 缺席。
     *
     * <p>人数只加 {@code attend='yes'} 的 {@code count} —— 「需要考虑」的人数
     * 还没定，加进去等于给新人一个注定要改的数字。
     */
    public InviteRsvpStat stat() {
        val stat = new InviteRsvpStat();
        // MP 3.5 的 selectCount 回 Long，投影字段是 int，统一过 toInt
        stat.total = toInt(getBaseMapper().selectCount(Wrappers.<InviteRsvp>query()));
        stat.yes = toInt(getBaseMapper().selectCount(Wrappers.<InviteRsvp>query().eq("attend", InviteRsvp.ATTEND_YES)));
        stat.unsure = toInt(getBaseMapper().selectCount(Wrappers.<InviteRsvp>query().eq("attend", InviteRsvp.ATTEND_UNSURE)));
        stat.no = toInt(getBaseMapper().selectCount(Wrappers.<InviteRsvp>query().eq("attend", InviteRsvp.ATTEND_NO)));
        val peopleRows = getBaseMapper().selectObjs(Wrappers.<InviteRsvp>query()
                .select("COALESCE(SUM(`count`), 0)").eq("attend", InviteRsvp.ATTEND_YES));
        stat.people = peopleRows.isEmpty() ? 0 : toInt(peopleRows.get(0));
        return stat;
    }

    /** SQLite/H2 的 SUM 可能回 Integer/Long/BigDecimal，统一成 int */
    private static int toInt(Object value) {
        if (value == null) return 0;
        if (value instanceof Number n) return n.intValue();
        try {
            return Integer.parseInt(value.toString());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static String trimToNull(String value) {
        if (value == null) return null;
        val trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    /** 汇总结果（C 端只取 confirmed/people，管理端取全套） */
    public static class InviteRsvpStat {
        /** 回执总条数（一个人一条，不管出席意向） */
        public int total;
        /** 如约出席的组数 */
        public int yes;
        /** 需要考虑的组数 */
        public int unsure;
        /** 遗憾错过的组数 */
        public int no;
        /** 预计到场总人数（仅统计如约出席） */
        public int people;
    }
}
