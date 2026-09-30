'use client';

/**
 * 百度地图选点（PORT-AD-4 / docs/06 §8.3）。
 *
 * 为什么套一层 iframe：百度地图的主脚本内部用 `document.write` 加载实现脚本，
 * 而浏览器会拦截「解析结束后由异步脚本触发的跨域 document.write」。管理台是单页
 * 应用，AK 要等配置请求回来才知道，那时早已过了解析阶段 → 地图永远空白。iframe
 * 有自己的解析过程、AK 经 URL 参数在解析阶段就带进去了，正好绕开这个坑。
 *
 * 父子同源，直接挂 `window.__mapPickerBus` 回调（map-picker.html 语义）：
 *   onReady  地图就绪 → 把已保存坐标定位过去
 *   onPick   拖动/点击地图 → {lng,lat,zoom}（BD-09，无需换算）
 *   onSearchResults / onReverse / onError
 * 反向调用 iframe 内的 `__pickerApi.search / locate / reverse`。
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/** 选点结果（BD-09，无需坐标换算，docs/06 §13.3） */
export interface PickedPoint {
  lng: number;
  lat: number;
  zoom: number;
}

/** iframe 内 map-picker.html 暴露的反向接口 */
interface PickerApi {
  setPoint: (lng: number, lat: number) => boolean;
  locate: (lng: number, lat: number, zoom: number) => boolean;
  search: (keyword: string) => boolean;
  reverse: () => boolean;
  getState: () => {
    inited: boolean;
    error: string;
    point: { lng: number; lat: number } | null;
    zoom: number | null;
  };
}

/** 搜索 POI 结果条目 */
interface SearchResult {
  title: string;
  address: string;
  lng: number | null;
  lat: number | null;
}

interface MapPickerProps {
  /** 百度地图浏览器端 AK（缺失时给出说明文案，不白屏） */
  ak: string;
  lng: number;
  lat: number;
  zoom: number;
  /** 选点（拖动 / 点击地图）回调 */
  onPick: (point: PickedPoint) => void;
  /** 逆地理编码结果（地点名 / 地址）回调 */
  onReverse?: (info: { name: string; address: string }) => void;
  /** 地图不可用（AK 被拒 / 未就绪）时回调 */
  onError?: (message: string) => void;
}

/** 页面级总线（与 map-picker.html 约定的全局名一致） */
const BUS_NAME = '__mapPickerBus';

/** 坐标是否可用（0,0 视为「未配置」，后端默认值） */
function hasPoint(lng: number, lat: number): boolean {
  return Number.isFinite(lng) && Number.isFinite(lat) && (lng !== 0 || lat !== 0);
}

export default function MapPicker({ ak, lng, lat, zoom, onPick, onReverse, onError }: MapPickerProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const readyRef = useRef(false);

  /** 用 ref 保存最新回调，避免每次 render 重挂总线（总线只需挂一次） */
  const pickRef = useRef(onPick);
  const reverseRef = useRef(onReverse);
  const errorRef = useRef(onError);
  useEffect(() => {
    pickRef.current = onPick;
    reverseRef.current = onReverse;
    errorRef.current = onError;
  }, [onPick, onReverse, onError]);

  const [searchText, setSearchText] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [status, setStatus] = useState('正在加载地图…');

  const api = useCallback((): PickerApi | null => {
    try {
      const win = frameRef.current?.contentWindow as (Window & { __pickerApi?: PickerApi }) | null;
      return win?.__pickerApi ?? null;
    } catch {
      return null;
    }
  }, []);

  /** 把已保存坐标定位过去（就绪后调一次；无坐标则保持默认视角） */
  const syncSavedPoint = useCallback(() => {
    if (!hasPoint(lng, lat)) return;
    const picker = api();
    if (picker) picker.locate(lng, lat, zoom || 15);
  }, [api, lng, lat, zoom]);

  // 挂总线：onReady 时定位到已保存坐标
  useEffect(() => {
    let disposed = false;
    const bus = {
      onReady: () => {
        if (disposed) return;
        readyRef.current = true;
        setStatus('地图已就绪 · 点击或拖动标记选点，右上角可搜索地点');
        syncSavedPoint();
      },
      onPick: (point: PickedPoint) => {
        if (disposed) return;
        if (typeof point?.lng === 'number' && typeof point?.lat === 'number') {
          pickRef.current({ lng: point.lng, lat: point.lat, zoom: point.zoom ?? zoom ?? 15 });
        }
      },
      onSearchResults: (list: SearchResult[]) => {
        if (disposed) return;
        setResults(Array.isArray(list) ? list : []);
        if (!list || !list.length) setStatus('没找到匹配的地点，换个关键词试试');
      },
      onReverse: (info: { name: string; address: string }) => {
        if (disposed) return;
        reverseRef.current?.(info);
      },
      onError: (message: string) => {
        if (disposed) return;
        setStatus(message || '地图加载失败');
        errorRef.current?.(message || '地图加载失败');
      },
    };
    (window as unknown as Record<string, unknown>)[BUS_NAME] = bus;
    return () => {
      disposed = true;
      const current = (window as unknown as Record<string, unknown>)[BUS_NAME];
      if (current === bus) delete (window as unknown as Record<string, unknown>)[BUS_NAME];
    };
  }, [syncSavedPoint, zoom]);

  // 外部坐标变化（如「用当前标记」回填）时同步到地图
  useEffect(() => {
    if (!readyRef.current) return;
    syncSavedPoint();
  }, [syncSavedPoint]);

  function doSearch() {
    const keyword = searchText.trim();
    if (!keyword) return;
    const picker = api();
    if (picker && picker.search(keyword)) {
      setStatus('搜索中…');
      setResults([]);
    } else {
      setStatus('地图还没准备好，稍等片刻再试');
    }
  }

  function gotoResult(item: SearchResult) {
    if (item.lng === null || item.lat === null) return;
    const picker = api();
    if (picker) {
      picker.locate(item.lng, item.lat, zoom || 16);
      pickRef.current({ lng: item.lng, lat: item.lat, zoom: zoom || 16 });
      setStatus(`已定位到「${item.title || item.address}」`);
    }
  }

  const noAk = !ak || !ak.trim();

  return (
    <div className="flex flex-col gap-2">
      {noAk ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          尚未配置百度地图 AK（<code>map.ak</code>）。请先在上方「AK」一项填入浏览器端密钥并保存，
          选点地图才会加载；当前只能手工填写经纬度。
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  doSearch();
                }
              }}
              placeholder="搜索地点（如：杭州 西湖）"
              className="min-w-[12rem] flex-1 rounded border border-gray-300 px-3 py-1.5 text-sm"
            />
            <button
              type="button"
              onClick={doSearch}
              className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-100"
            >
              搜索
            </button>
            <button
              type="button"
              onClick={() => {
                const picker = api();
                if (picker && picker.reverse()) setStatus('正在解析地点名称…');
                else setStatus('地图还没准备好，稍等片刻再试');
              }}
              className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-100"
            >
              取当前地点名
            </button>
          </div>

          {results.length > 0 && (
            <ul className="max-h-40 overflow-auto rounded border border-gray-200 bg-white">
              {results.map((item, index) => (
                <li key={`${item.title}-${index}`}>
                  <button
                    type="button"
                    onClick={() => gotoResult(item)}
                    className="block w-full px-3 py-2 text-left text-xs text-gray-700 transition-colors hover:bg-rose-50"
                  >
                    <span className="font-medium">{item.title || '未命名地点'}</span>
                    {item.address ? <span className="ml-2 text-gray-400">{item.address}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="relative h-[320px] overflow-hidden rounded-md border border-gray-200">
            <iframe
              ref={frameRef}
              title="地图选点"
              src={`/invite/map-picker.html?ak=${encodeURIComponent(ak)}`}
              className="h-full w-full"
            />
          </div>
          <p className="text-xs text-gray-400">{status}</p>
        </>
      )}
    </div>
  );
}
