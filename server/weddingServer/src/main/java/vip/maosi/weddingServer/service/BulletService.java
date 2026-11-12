package vip.maosi.weddingServer.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import lombok.val;
import org.apache.commons.lang3.tuple.Pair;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import com.baomidou.mybatisplus.extension.service.impl.ServiceImpl;
import vip.maosi.weddingServer.domain.Bullet;
import vip.maosi.weddingServer.domain.User;
import vip.maosi.weddingServer.dto.BulletDto;
import vip.maosi.weddingServer.mapper.BulletMapper;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;

@Service
public class BulletService extends ServiceImpl<BulletMapper, Bullet> {

    @Autowired
    UserService userService;

    /**
     * 回放时间窗：只回放最近 6 小时的弹幕。
     *
     * <p>不限时间窗的话，第二天早上开机、或者彩排后重开大屏，会把昨天的弹幕再飘一遍——
     * 那些「请大家入座」「马上切蛋糕」在当下是错的信息。婚礼从迎宾到敬酒撑不到 6 小时，
     * 这个窗口足够覆盖当天全部有效内容。
     */
    private static final long PLAYBACK_WINDOW_MS = 6L * 3600 * 1000;

    /** 回放条数硬上限：默认 20 条足够铺满一屏，防止被随手改成 1000 条拖垮大屏 */
    private static final int PLAYBACK_MAX = 50;

    /**
     * 大屏刷新 / 断线重连后的弹幕回放数据源。
     *
     * <p>为什么需要：实时弹幕走 WS 广播，只投给「当时在线」的连接。现场调分辨率、切全屏、
     * Wi-Fi 抖一下，连接一断，这段时间的弹幕对这块屏就永久丢失了——屏上静止一片，看着像坏了。
     *
     * <p>只返回**正序（旧 → 新）**：回放要按时间推进才像弹幕一条条飘来，倒序会让人看到
     * 「最新的先出现、越放越旧」。
     *
     * <p>被禁用用户的弹幕一律不回放：管理台禁用某人后，他的历史弹幕不该在重连时借尸还魂。
     *
     * @param limit   期望条数（会被夹到 1 ~ {@link #PLAYBACK_MAX}）
     * @param afterMs 早于此时刻（epoch 毫秒）的弹幕不回放。司仪按过「清屏」后这条线会被抬到
     *                清屏时刻——否则现场刚清完屏、随便谁刷新一下大屏，被清掉的弹幕又全飘回来了，
     *                清屏等于没清
     */
    public List<BulletDto> recentForPlayback(int limit, long afterMs) {
        val size = Math.min(Math.max(limit, 1), PLAYBACK_MAX);
        val floorMs = Math.max(afterMs, System.currentTimeMillis() - PLAYBACK_WINDOW_MS);
        /*
         * ★ 时间过滤**不能交给 SQL**：`date` 在 SQLite 里是文本（"2026-11-12 20:11:41"），
         * 而 MyBatis 绑定 `java.util.Date` 参数时按**数字（毫秒）**下发，
         * SQLite 的跨类型比较规则是「数字恒小于文本」——
         * 于是 `date >= ?` 永远为真，时间窗与清屏下界全部失效，而且**不报错、结果看起来也「有数据」**。
         * 现象：司仪清完屏，随便刷新一下大屏，被清掉的弹幕又全飘回来了。
         *
         * 所以这里只让 SQL 负责「按时间倒序取最近若干条」，时间判定全部在内存里用毫秒比较。
         * 多取 size*4+40 条是为了给「跳过过期/已清屏/被禁用用户」留出余量。
         */
        val rows = list(Wrappers.<Bullet>lambdaQuery()
                .orderByDesc(Bullet::getDate)
                .last("LIMIT " + (size * 4 + 40)));
        /*
         * 再按毫秒在内存里排一遍：`date` 列在 SQLite 里是「无类型」的，历史数据里同时存在
         * 文本（种子数据 "2026-09-28 09:20:00"）与整数毫秒（`sendBullet` 用 new Date() 写进去的），
         * SQLite 的跨类型排序规则是「整数恒小于文本」，混排时会得到与时间无关的顺序。
         * 真实现场的数据都是整数毫秒、SQL 排序本身是对的，这里只是兜一道，成本可忽略。
         */
        rows.sort((a, b) -> Long.compare(
                b.getDate() == null ? 0L : b.getDate().getTime(),
                a.getDate() == null ? 0L : a.getDate().getTime()));
        val out = new ArrayList<BulletDto>(size);
        for (val bullet : rows) {
            if (out.size() >= size) break;
            if (bullet.getDate() == null || bullet.getDate().getTime() < floorMs) continue;
            val user = bullet.getUid() == null ? null : userService.getById(bullet.getUid());
            if (user == null) continue;
            if (Boolean.TRUE.equals(user.getBan())) continue;
            out.add(new BulletDto()
                    .setNickName(user.getNickName())
                    .setUrl(user.getAvatarUrl())
                    .setText(bullet.getText()));
        }
        // 上面是「新 → 旧」，回放要「旧 → 新」才像弹幕一条条飘来
        Collections.reverse(out);
        return out;
    }

    public Pair<Integer, String> banUserByBulletId(Integer bulletId) {
        val bullet = getById(bulletId);
        val user = userService.getById(bullet.getUid());
        if (user == null) return Pair.of(-1, "用户不存在");
        if (user.getBan() != null && user.getBan()) return Pair.of(-1, "已禁用");
        val update = userService.update(Wrappers.<User>lambdaUpdate()
                .eq(User::getId, bullet.getUid())
                .set(User::getBan, true)
                .set(User::getBanDate, new Date()));
        if (update) return Pair.of(0, "禁用成功");
        else return Pair.of(-1, "禁用失败");
    }

    public Pair<Integer, String> runUserByBulletId(Integer bulletId) {
        val bullet = getById(bulletId);
        val user = userService.getById(bullet.getUid());
        if (user == null) return Pair.of(-1, "用户不存在");
        val update = userService.update(Wrappers.<User>lambdaUpdate()
                .eq(User::getId, bullet.getUid())
                .set(User::getBan, false));
        if (update) return Pair.of(0, "启用成功");
        else return Pair.of(-1, "启用失败");
    }
}
