-- ============================================================
-- H2 本地演示建表脚本（MODE=MySQL）
-- 与仓库根 wedding_show.sql 表结构完全一致，仅去除 MySQL 方言
-- （ENGINE / CHARACTER SET / 显示宽度 / longblob），供本机无 MySQL 时
-- 以 `--spring.sql.init.mode=always --spring.sql.init.schema-locations=classpath:schema-h2.sql`
-- 启动完整后端使用。生产环境请继续使用 wedding_show.sql。
-- ============================================================

DROP TABLE IF EXISTS `user`;
CREATE TABLE `user` (
  `id` INT NOT NULL AUTO_INCREMENT,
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
  `ban_date` DATETIME NULL,
  PRIMARY KEY (`id`)
);

DROP TABLE IF EXISTS `activity`;
CREATE TABLE `activity` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `activity_name` VARCHAR(255) NULL,
  `activity_end_date` DATETIME NULL,
  `win_num` INT NULL,
  `code` VARCHAR(255) NULL,
  `activity_desc` VARCHAR(255) NULL,
  PRIMARY KEY (`id`)
);

DROP TABLE IF EXISTS `activity_join`;
CREATE TABLE `activity_join` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `uid` INT NULL,
  `activity_id` INT NULL,
  `date` DATETIME NULL,
  PRIMARY KEY (`id`)
);

DROP TABLE IF EXISTS `activity_prize`;
CREATE TABLE `activity_prize` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `prize_name` VARCHAR(255) NULL,
  `count` INT NULL,
  `activity_id` INT NULL,
  `order` VARCHAR(255) NULL,
  PRIMARY KEY (`id`)
);

DROP TABLE IF EXISTS `activity_win`;
CREATE TABLE `activity_win` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `uid` INT NULL,
  `activity_id` INT NULL,
  `activity_prize_id` INT NULL,
  `date` DATETIME NULL,
  `memo` VARCHAR(255) NULL,
  `is_get` BOOLEAN NULL,
  PRIMARY KEY (`id`)
);

DROP TABLE IF EXISTS `bullet`;
CREATE TABLE `bullet` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `date` DATETIME NULL,
  `text` VARCHAR(255) NULL,
  `uid` INT NULL,
  PRIMARY KEY (`id`)
);

DROP TABLE IF EXISTS `image`;
CREATE TABLE `image` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `filename` VARCHAR(255) NOT NULL,
  `file_type` VARCHAR(100) NOT NULL,
  `file_size` BIGINT NOT NULL,
  `file_data` BLOB NOT NULL,
  `screen_enabled` BOOLEAN DEFAULT FALSE,
  `group_name` VARCHAR(255) DEFAULT '',
  `tags` VARCHAR(500) DEFAULT '',
  PRIMARY KEY (`id`)
);

DROP TABLE IF EXISTS `site_setting`;
CREATE TABLE `site_setting` (
  `setting_key` VARCHAR(64) NOT NULL,
  `setting_value` CLOB NULL,
  `update_date` DATETIME NULL,
  PRIMARY KEY (`setting_key`)
);

DROP TABLE IF EXISTS `media`;
CREATE TABLE `media` (
  `id` INT NOT NULL AUTO_INCREMENT,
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
  `create_date` DATETIME NULL,
  PRIMARY KEY (`id`)
);

-- ------------------------------------------------------------
-- 老库兜底：image.screen_enabled（docs/08 §5.1，SC1-BE-1）
-- 本脚本是 DROP + CREATE 全量重建，上面的建表语句已含该列；
-- 这条 ALTER 供「本地保留了旧库文件、未重建」的场景兜底（H2 支持 IF NOT EXISTS）。
-- MySQL 8 不支持 ADD COLUMN IF NOT EXISTS，生产迁移见仓库根 wedding_show.sql 的
-- information_schema 动态 SQL 版本。
-- ------------------------------------------------------------
ALTER TABLE `image` ADD COLUMN IF NOT EXISTS `screen_enabled` BOOLEAN DEFAULT FALSE;

-- ------------------------------------------------------------
-- 老库兜底：image.group_name / image.tags（统一媒体库，docs/11 §1.4）
-- 与 media 表同名同义（分组/标签）。H2 支持 ADD COLUMN IF NOT EXISTS，连跑幂等；
-- 本文件被 DROP+CREATE，新库已由上面的建表语句带出，此两条仅对「旧 H2 库」兜底。
-- ------------------------------------------------------------
ALTER TABLE `image` ADD COLUMN IF NOT EXISTS `group_name` VARCHAR(255) DEFAULT '';
ALTER TABLE `image` ADD COLUMN IF NOT EXISTS `tags` VARCHAR(500) DEFAULT '';

-- RSVP 出席回执（docs/05 N6 本轮补全）。本文件是 DROP+CREATE 全量重建，
-- IF NOT EXISTS 只为重复执行不报错；guest_key 唯一约束即「一人一条」。
CREATE TABLE IF NOT EXISTS `invite_rsvp` (
  `id` INTEGER PRIMARY KEY AUTOINCREMENT,
  `guest_key` VARCHAR(64) NOT NULL,
  `name` VARCHAR(50) NULL,
  `attend` VARCHAR(16) NULL,
  `count` INT NULL,
  `note` VARCHAR(200) NULL,
  `create_date` DATETIME NULL,
  `update_date` DATETIME NULL,
  CONSTRAINT `uk_invite_rsvp_guest` UNIQUE (`guest_key`)
);
