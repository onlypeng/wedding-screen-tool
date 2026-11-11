import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '婚礼大屏工具',
  description: '婚礼邀请函 · 现场大屏 · 互动小程序的一体化工具',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
