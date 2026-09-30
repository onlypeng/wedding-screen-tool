'use client';

import { useEffect, useMemo, useState } from 'react';

/**
 * 将终端文案片段转换为 HTML（复刻 H5/public/js/type.js 的 Printer.print 规则）。
 *
 * - `\n` → `<br>`
 * - `$` → 开启紫色命令 span（#c77dbb）
 * - `^` → 闭合 span
 * - `!` → 开启灰色注释 span（#6f758c）
 * - `-` → 开启黄色祝福 span（#ffdfa6）
 */
function renderTerminal(fragment: string): string {
  let html = '';
  for (const ch of fragment) {
    if (ch === '\n') html += '<br>';
    else if (ch === '$') html += "<span style='color:#c77dbb'>";
    else if (ch === '^') html += '</span>';
    else if (ch === '!') html += "<span style='color:#6f758c'>";
    else if (ch === '-') html += "<span style='color:#ffdfa6'>";
    else html += ch;
  }
  return html;
}

interface TypewriterProps {
  text: string;
  /** 每字符间隔（毫秒），复刻原 options.speed */
  speed?: number;
  /** 光标字符 */
  cursor?: string;
}

/**
 * 打字机：逐字输出（复刻 Printer.print 的 `speed * (index + 1)` 节奏），带闪烁光标。
 */
export default function Typewriter({ text, speed = 20, cursor = '_' }: TypewriterProps) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    setCount(0);
    const timer = window.setInterval(() => {
      setCount((current) => {
        if (current >= text.length) {
          window.clearInterval(timer);
          return current;
        }
        return current + 1;
      });
    }, speed);
    return () => window.clearInterval(timer);
  }, [text, speed]);

  const html = useMemo(() => renderTerminal(text.slice(0, count)), [text, count]);

  return (
    <div className="inv-terminal">
      <span dangerouslySetInnerHTML={{ __html: html }} />
      <span className="inv-cursor">{cursor}</span>
    </div>
  );
}
