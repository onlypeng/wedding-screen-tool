import { redirect } from 'next/navigation';

/** 根路由：无副作用重定向到邀请函（移动端优先） */
export default function HomePage(): never {
  redirect('/invitation');
}
