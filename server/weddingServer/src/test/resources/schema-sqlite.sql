-- ============================================================
-- SQLite 本地调试建表脚本（与 schema-h2.sql / 仓库根 wedding_show.sql 表结构等价）
--
-- 与 H2 版的**唯一重要差别**：这里**不做 DROP TABLE**。
--   H2 版是 DROP + CREATE 全量重建（内存库，本就随进程消失）；
--   而 SQLite 是**文件库**，调试期要的就是「数据跨重启保留」，
--   所以改成 `CREATE TABLE IF NOT EXISTS` —— 已存在的表与数据原样保留。
--   想从零重建：删掉 data/wedding_show.db 再启动即可。
--
-- SQLite 方言适配点（逐条说明，避免以后误改）：
--   1. 自增主键：MySQL/H2 的 `INT NOT NULL AUTO_INCREMENT` → SQLite 必须写成
--      `INTEGER PRIMARY KEY AUTOINCREMENT`；
--      （注：只写 `INT PRIMARY KEY` 也不行——SQLite 仅把**字面 INTEGER** 主键当 rowid 别名，
--        `INT` 不算，自增会失效。）
--   2. 去掉 H2 的 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` 兜底语句：
--      SQLite 的 ADD COLUMN **不支持 IF NOT EXISTS**，写了会直接报错；
--      这里的 `CREATE TABLE IF NOT EXISTS` 已是幂等建表，无需兜底。
--   3. `BOOLEAN` / `CLOB` / `VARCHAR(n)` / `BLOB` 保留原样：SQLite 用类型亲和性处理，
--      语义可用（BOOLEAN→NUMERIC 亲和、CLOB→TEXT 亲和、BLOB→BLOB）；
--      反引号标识符 SQLite 也支持（MySQL 兼容），故与其它脚本保持一致的写法。
-- ============================================================

CREATE TABLE IF NOT EXISTS `user` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `openid` VARCHAR(100) NULL,
  `sign_date` DATETIME NULL,
  `avatar_url` VARCHAR(5000) NULL,
  `nick_name` VARCHAR(255) NULL,
  `last_login_date` DATETIME NULL,
  `gender` VARCHAR(255) NULL,
  `province` VARCHAR(255) NULL,
  `country` VARCHAR(255) NULL,
  `city` VARCHAR(255) NULL,
  `ban` BOOLEAN NULL,
  `ban_date` DATETIME NULL
);

CREATE TABLE IF NOT EXISTS `activity` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `activity_name` VARCHAR(255) NULL,
  `activity_end_date` DATETIME NULL,
  `win_num` INT NULL,
  `code` VARCHAR(255) NULL,
  `activity_desc` VARCHAR(255) NULL
);

CREATE TABLE IF NOT EXISTS `activity_join` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `uid` INT NULL,
  `activity_id` INT NULL,
  `date` DATETIME NULL
);

CREATE TABLE IF NOT EXISTS `activity_prize` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `prize_name` VARCHAR(255) NULL,
  `count` INT NULL,
  `activity_id` INT NULL,
  `order` VARCHAR(255) NULL
);

CREATE TABLE IF NOT EXISTS `activity_win` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `uid` INT NULL,
  `activity_id` INT NULL,
  `activity_prize_id` INT NULL,
  `date` DATETIME NULL,
  `memo` VARCHAR(255) NULL,
  `is_get` BOOLEAN NULL
);

CREATE TABLE IF NOT EXISTS `bullet` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `date` DATETIME NULL,
  `text` VARCHAR(255) NULL,
  `uid` INT NULL
);

CREATE TABLE IF NOT EXISTS `image` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `filename` VARCHAR(255) NOT NULL,
  `file_type` VARCHAR(100) NOT NULL,
  `file_size` BIGINT NOT NULL,
  `file_data` BLOB NOT NULL,
  `screen_enabled` BOOLEAN DEFAULT FALSE,
  `group_name` VARCHAR(255) DEFAULT '',
  `tags` VARCHAR(500) DEFAULT ''
);

CREATE TABLE IF NOT EXISTS `site_setting` (
  `setting_key` VARCHAR(64) NOT NULL PRIMARY KEY,
  `setting_value` CLOB NULL,
  `update_date` DATETIME NULL
);

CREATE TABLE IF NOT EXISTS `media` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `name` VARCHAR(255) NULL,
  `filename` VARCHAR(255) NULL,
  `file_type` VARCHAR(100) NULL,
  `file_size` BIGINT NULL,
  `media_kind` VARCHAR(16) NULL,
  `file_data` BLOB NULL,
  `group_name` VARCHAR(255) DEFAULT '',
  `tags` VARCHAR(500) DEFAULT '',
  `screen_enabled` BOOLEAN DEFAULT FALSE,
  `duration_ms` BIGINT NULL,
  `create_date` DATETIME NULL
);

-- RSVP 出席回执（docs/05 N6 本轮补全）。guest_key 表内唯一约束 =
-- 「一人一条、重复提交覆盖」的数据库级保障（与前端 guestKey() 规则对齐）。
CREATE TABLE IF NOT EXISTS `invite_rsvp` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `guest_key` VARCHAR(64) NOT NULL UNIQUE,
  `name` VARCHAR(50) NULL,
  `attend` VARCHAR(16) NULL,
  `count` INT NULL,
  `note` VARCHAR(200) NULL,
  `create_date` DATETIME NULL,
  `update_date` DATETIME NULL
);
