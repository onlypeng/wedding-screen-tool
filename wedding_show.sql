/*
 Navicat Premium Data Transfer

 Source Server         : 150
 Source Server Type    : MySQL
 Source Server Version : 80024
 Source Host           : 150.158.84.131:3306
 Source Schema         : wedding_show

 Target Server Type    : MySQL
 Target Server Version : 80024
 File Encoding         : 65001

 Date: 29/06/2023 13:56:54
*/

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ----------------------------
-- Table structure for activity
-- ----------------------------
DROP TABLE IF EXISTS `activity`;
CREATE TABLE `activity`  (
  `id` int(0) NOT NULL AUTO_INCREMENT,
  `activity_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '活动名称',
  `activity_end_date` datetime(0) NULL DEFAULT NULL COMMENT '活动结束时间,开奖时间',
  `win_num` int(0) NULL DEFAULT NULL COMMENT '中奖人数',
  `code` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT 'Lucky draw，抽奖code',
  `activity_desc` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '活动描述',
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB AUTO_INCREMENT = 2 CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

-- ----------------------------
-- Table structure for activity_join
-- ----------------------------
DROP TABLE IF EXISTS `activity_join`;
CREATE TABLE `activity_join`  (
  `id` int(0) NOT NULL AUTO_INCREMENT,
  `uid` int(0) NULL DEFAULT NULL COMMENT '用户id',
  `activity_id` int(0) NULL DEFAULT NULL COMMENT '活动id',
  `date` datetime(0) NULL DEFAULT NULL COMMENT '加入时间',
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB AUTO_INCREMENT = 2 CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

-- ----------------------------
-- Table structure for activity_prize
-- ----------------------------
DROP TABLE IF EXISTS `activity_prize`;
CREATE TABLE `activity_prize`  (
  `id` int(0) NOT NULL AUTO_INCREMENT COMMENT 'id',
  `prize_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '奖品名称',
  `count` int(0) NULL DEFAULT NULL COMMENT '数量',
  `activity_id` int(0) NULL DEFAULT NULL COMMENT '活动id',
  `order` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '排序码',
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB AUTO_INCREMENT = 3 CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

-- ----------------------------
-- Table structure for activity_win
-- ----------------------------
DROP TABLE IF EXISTS `activity_win`;
CREATE TABLE `activity_win`  (
  `id` int(0) NOT NULL AUTO_INCREMENT,
  `uid` int(0) NULL DEFAULT NULL COMMENT '中奖人id',
  `activity_id` int(0) NULL DEFAULT NULL COMMENT '活动id',
  `activity_prize_id` int(0) NULL DEFAULT NULL COMMENT '奖品id',
  `date` datetime(0) NULL DEFAULT NULL COMMENT '中奖时间',
  `memo` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '额外说明',
  `is_get` tinyint(1) NULL DEFAULT NULL COMMENT '是否已领取',
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB AUTO_INCREMENT = 2 CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

-- ----------------------------
-- Table structure for bullet
-- ----------------------------
DROP TABLE IF EXISTS `bullet`;
CREATE TABLE `bullet`  (
  `id` int(0) NOT NULL AUTO_INCREMENT,
  `date` datetime(0) NULL DEFAULT NULL COMMENT '时间',
  `text` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '内容',
  `uid` int(0) NULL DEFAULT NULL COMMENT '用户id',
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB AUTO_INCREMENT = 55 CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

-- ----------------------------
-- Table structure for image
-- ----------------------------
DROP TABLE IF EXISTS `image`;
CREATE TABLE `image`  (
  `id` int(0) NOT NULL AUTO_INCREMENT,
  `filename` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `file_type` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `file_size` bigint(0) NOT NULL,
  `file_data` longblob NOT NULL,
  `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT '是否进大屏照片墙轮播',
  `group_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT '' COMMENT '分组（空串=未分组）',
  `tags` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT '' COMMENT '标签（逗号分隔）',
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB AUTO_INCREMENT = 25 CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

-- ----------------------------
-- Table structure for user
-- ----------------------------
DROP TABLE IF EXISTS `user`;
CREATE TABLE `user`  (
  `id` int(0) NOT NULL AUTO_INCREMENT COMMENT '用户uid',
  `openid` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT 'openid',
  `sign_date` datetime(0) NULL DEFAULT NULL COMMENT '注册时间',
  `avatar_url` varchar(5000) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '头像',
  `nick_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '昵称',
  `last_login_date` datetime(0) NULL DEFAULT NULL COMMENT '上次登录时间',
  `gender` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '性别',
  `province` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '省',
  `country` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '国家',
  `city` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '城市',
  `ban` tinyint(1) NULL DEFAULT NULL COMMENT '是否禁用',
  `ban_date` datetime(0) NULL DEFAULT NULL COMMENT '禁用时间',
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB AUTO_INCREMENT = 11 CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

SET FOREIGN_KEY_CHECKS = 1;

-- ----------------------------
-- Table structure for site_setting（P1 新增；CREATE IF NOT EXISTS 幂等）
-- 存两组 key：public=管理台配置覆盖值（JSON patch），runtime=大屏运行态（v2 格式）
-- ----------------------------
CREATE TABLE IF NOT EXISTS `site_setting`  (
  `setting_key` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL COMMENT '设置项标识：public / runtime',
  `setting_value` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL COMMENT 'JSON 字符串',
  `update_date` datetime(0) NULL DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`setting_key`) USING BTREE
) ENGINE = InnoDB CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

-- ----------------------------
-- Table structure for media（P1 新增；CREATE IF NOT EXISTS 幂等）
-- 曲库元数据；音频一律落盘（site.media.storage-path），file_data 保留同构列但存空值（Q11）
-- ----------------------------
CREATE TABLE IF NOT EXISTS `media`  (
  `id` int(0) NOT NULL AUTO_INCREMENT COMMENT '媒体id',
  `name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '展示名',
  `filename` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '原始文件名',
  `file_type` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT 'MIME 类型',
  `file_size` bigint(0) NULL DEFAULT NULL COMMENT '字节数',
  `media_kind` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT 'audio / video',
  `file_data` longblob NULL COMMENT '保留列（音频一律落盘，恒空值，Q11）',
  `group_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT '' COMMENT '分组（空串=未分组）',
  `tags` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT '' COMMENT '标签（逗号分隔）',
  `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT '是否加入大屏专用库',
  `duration_ms` bigint(0) NULL DEFAULT NULL COMMENT '时长（毫秒），null=未探测',
  `create_date` datetime(0) NULL DEFAULT NULL COMMENT '上传时间',
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

-- ----------------------------
-- 老库幂等迁移：image.screen_enabled（docs/08 §5.1，SC1-BE-1）
-- 新库由上面的 image 建表语句直接带出该列；老库用 info_schema 保护的动态 SQL 追加。
-- 注意：MySQL 8 **不支持** ALTER TABLE ... ADD COLUMN IF NOT EXISTS（那是 MariaDB 语法），
-- 故先查 information_schema.COLUMNS，列不存在才执行 ALTER，避免重复执行报错。
-- ----------------------------
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'image' AND COLUMN_NAME = 'screen_enabled'
);
SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `image` ADD COLUMN `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT ''是否进大屏照片墙轮播''',
  'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ----------------------------
-- 老库幂等迁移：image.group_name / image.tags（统一媒体库，docs/11 §1.4）
-- 与 media 表同名同义（分组/标签），为将来合表留平滑路径。
-- 同样受 MySQL 8 不支持 ADD COLUMN IF NOT EXISTS 限制，用 information_schema 守护
-- 动态 SQL：检查 group_name 是否存在，不存在才一次追加两列；存在则走 SELECT 1 空操作。
-- ----------------------------
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'image' AND COLUMN_NAME = 'group_name'
);
SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `image` ADD COLUMN `group_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT '''' COMMENT ''分组（空串=未分组）'', ADD COLUMN `tags` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT '''' COMMENT ''标签（逗号分隔）''',
  'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ----------------------------
-- Table structure for invite_rsvp（RSVP 出席回执，docs/05 N6 本轮补全）
-- 宾客免注册：浏览器 localStorage 自生成 guest_key（请求头 X-Guest-Key），
-- 一人一条（guest_key 唯一），重复提交覆盖更新；与小程序 JWT 体系无关。
-- ----------------------------
CREATE TABLE IF NOT EXISTS `invite_rsvp`  (
  `id` int(0) NOT NULL AUTO_INCREMENT COMMENT '自增id',
  `guest_key` varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL COMMENT '宾客匿名标识（X-Guest-Key 头）',
  `name` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '称呼（宾客自填）',
  `attend` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '出席意向：yes/unsure/no',
  `count` int(0) NULL DEFAULT NULL COMMENT '出席人数（1~20）',
  `note` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT NULL COMMENT '祝福/备注',
  `create_date` datetime(0) NULL DEFAULT NULL COMMENT '首次提交时间',
  `update_date` datetime(0) NULL DEFAULT NULL COMMENT '最近修改时间',
  PRIMARY KEY (`id`) USING BTREE,
  UNIQUE KEY `uk_invite_rsvp_guest` (`guest_key`) USING BTREE
) ENGINE = InnoDB CHARACTER SET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci ROW_FORMAT = DYNAMIC;

SET FOREIGN_KEY_CHECKS = 1;
