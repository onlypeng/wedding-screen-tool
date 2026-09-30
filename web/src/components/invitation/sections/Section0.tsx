'use client';

import { useEffect } from 'react';
import Typewriter from '../Typewriter';

/** 终端文案（复刻 H5/public/js/type.js 的 Printer.init 参数） */
const TERMINAL_TEXT = [
  '❤️❤️正在链接 "幸福服务器"...❤️❤️',
  '❤️❤️链接建立成功❤️❤️',
  '',
  '[root ~]# 请输入密码',
  '[root ~]# *****',
  '[root ~]# 登录成功',
  '',
  '!// AI自动生成邀请函中~^',
  '',
  '$public class UserApplication {',
  '　public static void main(String[] args) {',
  '　　LoveUtils.WeddingShow(invite, love);',
  '　　System.out.println("2023年10月3日");',
  '　}',
  '}^',
  '',
  '!// 生成完成，立即编译执行~^',
  '',
  '[root ~]# $初始化完成...^',
  '[root ~]# $申请运行环境完成...^',
  '[root ~]# $编译完成...^',
  '[root ~]# $打包完成...^',
  '[root ~]# $部署完成...^',
  '[root ~]# $立即执行...^',
  '####################### 100%',
  '',
  '-🤵‍♂️: 我们结婚啦~❤️‍🔥',
  '👰‍♀️: 我们结婚啦~❤️‍🔥^',
  ' ',
  '启动完成......',
  '',
  '上滑继续浏览',
].join('\n');

interface Section0Props {
  active: boolean;
  onNext: () => void;
}

/**
 * 第 0 屏：加载/入场花字（打字机终端），14s 后自动翻到下一屏（等价原 fullpage.moveNext）。
 */
export default function Section0({ active, onNext }: Section0Props) {
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => onNext(), 14000);
    return () => window.clearTimeout(timer);
  }, [active, onNext]);

  return (
    <section className={`inv-section inv-section--dark${active ? ' is-active' : ''}`}>
      <Typewriter text={TERMINAL_TEXT} speed={20} />
    </section>
  );
}
