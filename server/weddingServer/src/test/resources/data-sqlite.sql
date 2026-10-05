-- ============================================================
-- SQLite 本地调试种子数据（仅配合 schema-sqlite.sql 使用）
--
-- 与 data-h2.sql 的关键差别：SQLite 是**文件库**，每次启动都会重跑本脚本
-- （spring.sql.init.mode=always），所以必须**幂等**：
--   · 一律用 `INSERT OR IGNORE`（主键冲突即跳过，不会重复插入）；
--   · 所有行**显式给 id** —— 没有 id 就没法判断「是否已种过」，重启会翻倍。
--   效果：第一次启动种入演示数据；之后重启保留现场改动（改了 seed 行也不会被覆盖回旧值）。
--
-- 非种子项（与 data-h2.sql 定案一致，勿加）：
--   media / image / site_setting 一律不种 —— 以免出现「有元数据无文件」的坏链接；
--   媒体与照片请在管理台「曲库 / 图片墙」上传，环节在「大屏控制 → 编辑环节」保存。
-- ============================================================

-- 活动主表（code 固定 timePrize；开奖时间设为过去，与已种入的中奖记录一致）
INSERT OR IGNORE INTO `activity` (`id`, `activity_name`, `activity_end_date`, `win_num`, `code`, `activity_desc`) VALUES
  (1, '婚礼现场抽奖', '2026-09-28 12:00:00', 3, 'timePrize', '恭喜发财，新婚快乐！参与即有机会赢取精美礼品~');

-- 奖品
INSERT OR IGNORE INTO `activity_prize` (`id`, `prize_name`, `count`, `activity_id`, `order`) VALUES
  (1, '一等奖 · 金色对杯', 1, 1, '1'),
  (2, '二等奖 · 婚纱照相框', 2, 1, '2'),
  (3, '三等奖 · 喜糖礼盒', 3, 1, '3');

-- 演示用户（openid 为占位；真实用户由小程序静默登录创建）
INSERT OR IGNORE INTO `user` (`id`, `openid`, `sign_date`, `avatar_url`, `nick_name`, `last_login_date`, `gender`, `ban`) VALUES
  (1, 'demo-openid-001', '2026-09-28 09:10:00', NULL, '张伟', '2026-09-28 09:10:00', '男', FALSE),
  (2, 'demo-openid-002', '2026-09-28 09:12:00', NULL, '李娜', '2026-09-28 09:12:00', '女', FALSE),
  (3, 'demo-openid-003', '2026-09-28 09:15:00', NULL, '王强', '2026-09-28 09:15:00', '男', TRUE);

-- 报名记录
INSERT OR IGNORE INTO `activity_join` (`id`, `uid`, `activity_id`, `date`) VALUES
  (1, 1, 1, '2026-09-28 09:11:00'),
  (2, 2, 1, '2026-09-28 09:13:00'),
  (3, 3, 1, '2026-09-28 09:16:00');

-- 中奖记录（uid 1 → 一等奖，uid 2 → 三等奖；均未领取）
INSERT OR IGNORE INTO `activity_win` (`id`, `uid`, `activity_id`, `activity_prize_id`, `date`, `memo`, `is_get`) VALUES
  (1, 1, 1, 1, '2026-09-28 12:00:01', '现场颁发', FALSE),
  (2, 2, 1, 3, '2026-09-28 12:00:02', '现场颁发', FALSE);

-- 弹幕
INSERT OR IGNORE INTO `bullet` (`id`, `uid`, `text`, `date`) VALUES
  (1, 1, '新婚快乐，百年好合！', '2026-09-28 09:20:00'),
  (2, 2, '祝你们永远幸福~', '2026-09-28 09:25:00'),
  (3, 3, '早生贵子！', '2026-09-28 09:30:00'),
  (4, 1, '今天的新娘真漂亮！', '2026-09-28 09:35:00');
