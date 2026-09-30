import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '魏鹏&陈林 的婚礼邀请函',
  description: '诚挚邀请您参加我们的婚礼',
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
