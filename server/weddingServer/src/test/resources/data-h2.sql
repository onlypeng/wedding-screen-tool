-- ============================================================
-- H2 本地演示种子数据（仅配合 schema-h2.sql 使用）
-- 目的：本机无 MySQL / 无真实微信 AppID 时，让 /admin 后台与公开接口
--       （getActivityPrizes / getActivityWinList / getBulletList / image/list）
--       有可视数据。生产环境请勿使用。
-- ============================================================

-- 活动主表（code 固定 timePrize；开奖时间设为过去，与已种入的中奖记录一致）
INSERT INTO `activity` (`id`, `activity_name`, `activity_end_date`, `win_num`, `code`, `activity_desc`) VALUES
  (1, '婚礼现场抽奖', '2026-09-28 12:00:00', 3, 'timePrize', '恭喜发财，新婚快乐！参与即有机会赢取精美礼品~');

-- 奖品
INSERT INTO `activity_prize` (`id`, `prize_name`, `count`, `activity_id`, `order`) VALUES
  (1, '一等奖 · 金色对杯', 1, 1, '1'),
  (2, '二等奖 · 婚纱照相框', 2, 1, '2'),
  (3, '三等奖 · 喜糖礼盒', 3, 1, '3');

-- 演示用户（openid 为占位，仅用于展示关联数据；真实用户由小程序静默登录创建）
INSERT INTO `user` (`id`, `openid`, `sign_date`, `avatar_url`, `nick_name`, `last_login_date`, `gender`, `ban`) VALUES
  (1, 'demo-openid-001', '2026-09-28 09:10:00', NULL, '张伟', '2026-09-28 09:10:00', '男', FALSE),
  (2, 'demo-openid-002', '2026-09-28 09:12:00', NULL, '李娜', '2026-09-28 09:12:00', '女', FALSE),
  (3, 'demo-openid-003', '2026-09-28 09:15:00', NULL, '王强', '2026-09-28 09:15:00', '男', TRUE);

-- 报名记录
INSERT INTO `activity_join` (`uid`, `activity_id`, `date`) VALUES
  (1, 1, '2026-09-28 09:11:00'),
  (2, 1, '2026-09-28 09:13:00'),
  (3, 1, '2026-09-28 09:16:00');

-- 中奖记录（uid 1 → 一等奖，uid 2 → 三等奖；均未领取）
INSERT INTO `activity_win` (`uid`, `activity_id`, `activity_prize_id`, `date`, `memo`, `is_get`) VALUES
  (1, 1, 1, '2026-09-28 12:00:01', '现场颁发', FALSE),
  (2, 1, 3, '2026-09-28 12:00:02', '现场颁发', FALSE);

-- 弹幕
INSERT INTO `bullet` (`uid`, `text`, `date`) VALUES
  (1, '新婚快乐，百年好合！', '2026-09-28 09:20:00'),
  (2, '祝你们永远幸福~', '2026-09-28 09:25:00'),
  (3, '早生贵子！', '2026-09-28 09:30:00'),
  (1, '今天的新娘真漂亮！', '2026-09-28 09:35:00');

-- 曲库 / 视频 / 照片演示数据：一律不种入（docs/08 §5.3 定案）。
-- 原因：P1 曾种两条「有元数据无磁盘文件」的 media 记录，导致 /media/raw/{id} 404、
-- 曲库列表出现「能看不能听」的假数据。故所有演示二进制（音乐 / 视频 / 照片）都不种子，
-- 改由管理台「曲库 / 图片墙」Tab 上传：上传即落盘（media 落 site.media.storage-path、
-- image 入库 BLOB），raw 直链必然有真实文件，杜绝坏链接。
-- image 表建表已含 screen_enabled 列，既有种子行默认 FALSE（不进大屏照片墙轮播）。
--
-- 环节台（cue）演示数据：同样不种子（docs/08 §4.3 / §5.3 定案）。
-- site_setting 表不插任何行 —— public 覆盖值为空即「全走 application.yaml 默认」，
-- 而 cue 的 yaml 默认就是空 list（无环节），正是「零配置」基线：管理台「编辑环节」
-- 保存后才写入 site_setting.public.cue.list（数组整体替换，派生字段 musicUrl/musicName 剔除）。
-- 这样 H2 演示库里 /admin/api/cue/list 开局为 {list:[], active:""}，不会凭空冒出脏环节。
