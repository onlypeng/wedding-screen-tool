'use client';

/**
 * 百度 / 高德地图选点（PORT-AD-4 / docs/06 §8.3）。
 *
 * 为什么套一层 iframe：百度地图的主脚本内部用 `document.write` 加载实现脚本，
 * 而浏览器会拦截「解析结束后由异步脚本触发的跨域 document.write」。管理台是单页
 * 应用，AK 要等配置请求回来才知道，那时早已过了解析阶段 → 地图永远空白。iframe
 * 有自己的解析过程、AK 经 URL 参数在解析阶段就带进去了，正好绕开这个坑。
 *
 * 父子同源，直接挂 `window.__mapPickerBus` 回调（map-picker.html 语义）：
 *   onReady  地图就绪 → 把已保存坐标定位过去
 *   onPick   拖动/点击地图 → {lng,lat,zoom}（坐标系跟随 map.provider，无需换算）
 *   onSearchResults / onReverse / onError
 * 反向调用 iframe 内的 `__pickerApi.locate / setPoint / search / reverse`。
 *
 * <h3>★ 地点搜索为什么先走服务端（2026-11-08 修「搜索没结果」）</h3>
 * 高德把 Key 按**服务平台**分类型，JS API 的 `AMap.AutoComplete / PlaceSearch` 只认
 * 「Web端(JS API)」Key；本项目配的那把是「Web 服务」类型 —— 地图能渲染，一搜就
 * `USERKEY_PLAT_NOMATCH`（实测 AutoComplete / PlaceSearch 都回这个）。
 * 所以搜索与逆地理改成调 `/admin/api/map/**`（服务端用同一把 Key 走 REST，那才是它该用的地方），
 * **失败时再退回地图页内的 JS 搜索**：百度的情况正相反（浏览器 AK 调 REST 会 240），
 * 两条路都留着，两类 Key 谁都能用。逆地理（「取当前地点名」）同理。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { mapRegeo, mapSearch, type MapPlaceItem } from '@/lib/adminApi';

/** 选点结果（坐标系跟随 map.provider：高德 GCJ-02 / 百度 BD-09，docs/06 §13.3） */
export interface PickedPoint {
  lng: number;
  lat: number;
  zoom: number;
  /**
   * 顺带带出的地点名（只在「点搜索结果」时有）。
   *
   * <p>★ 为什么要挤进同一个回调、而不是再调一次 `onReverse`：两个回调都会走父组件的
   * `patchMap`，而它是 `{...draft.map, ...patch}` —— 同一次事件里连调两次，第二次读到的是
   * **闭包里的旧 draft**，会把第一次刚写进去的经纬度原样盖回去（实测：地点名对、坐标没动）。
   * 一次写完就没有这个中间态。
   */
  name?: string;
}

/** iframe 内 map-picker.html 暴露的反向接口 */
interface PickerApi {
  setPoint: (lng: number, lat: number) => boolean;
  locate: (lng: number, lat: number, zoom: number) => boolean;
  /** 地图页内 JS 搜索（服务端搜索走不通时的兜底） */
  search: (keyword: string) => boolean;
  reverse: () => boolean;
  getState: () => {
    inited: boolean;
    error: string;
    point: { lng: number; lat: number } | null;
    zoom: number | null;
  };
}

/** 地图页内 JS 搜索推回来的结果条目（`title` 是两家的 POI 字段名） */
interface PickerSearchResult {
  title: string;
  address: string;
  lng: number | null;
  lat: number | null;
}

/** 把「地图页内搜索」的形状抹平成统一的 {@link MapPlaceItem}，两条搜索路径共用一份列表 */
function fromPickerResult(item: PickerSearchResult): MapPlaceItem {
  return {
    name: item.title || '',
    address: item.address || '',
    lng: item.lng,
    lat: item.lat,
  };
}

interface MapPickerProps {
  /** 地图服务商：决定加载哪个选点页、以及坐标属于哪套坐标系 */
  provider: 'baidu' | 'amap';
  /** 百度地图浏览器端 AK（缺失时给出说明文案，不白屏） */
  ak: string;
  /** 高德 Web 端 Key */
  amapKey: string;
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

export default function MapPicker({
  provider,
  ak,
  amapKey,
  lng,
  lat,
  zoom,
  onPick,
  onReverse,
  onError,
}: MapPickerProps) {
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
  const [results, setResults] = useState<MapPlaceItem[]>([]);
  const [status, setStatus] = useState('正在加载地图…');
  /** 搜索/解析进行中（按钮置灰，避免连点叠出一堆请求） */
  const [busy, setBusy] = useState(false);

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
        setStatus('地图已就绪 · 点击或拖动标记选点，上方可搜索地点');
        syncSavedPoint();
      },
      onPick: (point: PickedPoint) => {
        if (disposed) return;
        if (typeof point?.lng === 'number' && typeof point?.lat === 'number') {
          pickRef.current({ lng: point.lng, lat: point.lat, zoom: point.zoom ?? zoom ?? 15 });
        }
      },
      onSearchResults: (list: PickerSearchResult[]) => {
        if (disposed) return;
        const rows = (Array.isArray(list) ? list : []).map(fromPickerResult);
        setResults(rows);
        if (!rows.length) setStatus('没找到匹配的地点，换个关键词试试');
        else setStatus(`找到 ${rows.length} 个地点，点一条即可定位`);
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

  // 换服务商 = 换了一张地图：旧 iframe 的就绪状态必须作废，
  // 否则会拿新坐标系的值去操作还没加载出来的地图（静默不动）
  useEffect(() => {
    readyRef.current = false;
  }, [provider]);

  // 外部坐标变化（如「用当前标记」回填）时同步到地图
  useEffect(() => {
    if (!readyRef.current) return;
    syncSavedPoint();
  }, [syncSavedPoint]);

  /**
   * 搜索：先问服务端（`/admin/api/map/search`），走不通再退回地图页内的 JS 搜索。
   *
   * <p>分工的理由见文件头注释：高德「Web 服务」Key 只服服务端那条路，百度「浏览器端」AK
   * 只服页内 JS 那条路 —— 两条都留着，谁的 Key 都能用。
   *
   * <p>两种「走不通」都要退回：`code !== 200`（Key 平台/权限不对）与**请求本身失败**
   * （接口没起、网络断）。`code === 200` 且空数组是**真的没搜到**，不退回 ——
   * 再搜一次也是空，只会让状态栏闪两下。
   */
  async function doSearch() {
    const keyword = searchText.trim();
    if (!keyword || busy) return;
    setBusy(true);
    setStatus('搜索中…');
    setResults([]);
    try {
      let reason = '';
      try {
        const res = await mapSearch(keyword);
        if (res.code === 200) {
          const rows = (res.data ?? []).filter((it) => it.lng !== null && it.lat !== null);
          setResults(rows);
          setStatus(rows.length
            ? `找到 ${rows.length} 个地点，点一条即可定位`
            : '没找到匹配的地点，换个关键词试试');
          return;
        }
        reason = res.msg || '未知原因';
      } catch (err) {
        reason = err instanceof Error ? err.message : String(err);
      }
      // 服务端这条路走不通 ⇒ 交给地图页内的 JS 搜索（结果仍经 onSearchResults 回来）
      const picker = api();
      if (picker && picker.search(keyword)) {
        setStatus(`改用地图内搜索…（服务端搜索不可用：${reason}）`);
      } else {
        setStatus(`搜索不可用：${reason}`);
      }
    } finally {
      setBusy(false);
    }
  }

  /**
   * 取当前标记处的地点名：同样先走服务端逆地理，失败退回地图页内的 Geocoder。
   *
   * <p>坐标直接取地图上的原始坐标（与 `map.provider` 同一套坐标系），不在前端做换算。
   */
  async function doReverse() {
    if (busy) return;
    const picker = api();
    const point = picker?.getState()?.point ?? null;
    if (!point) {
      setStatus('地图还没准备好，稍等片刻再试');
      return;
    }
    setBusy(true);
    setStatus('正在解析地点名称…');
    try {
      let reason = '';
      try {
        const res = await mapRegeo(point.lng, point.lat);
        if (res.code === 200 && res.data) {
          const name = res.data.name || res.data.address || '';
          reverseRef.current?.({ name, address: res.data.address || '' });
          setStatus(name ? `当前地点：${name}` : '没解析出地点名，可以手动填写');
          return;
        }
        reason = res.msg || '未知原因';
      } catch (err) {
        reason = err instanceof Error ? err.message : String(err);
      }
      if (picker && picker.reverse()) {
        setStatus(`改用地图内解析…（服务端逆地理不可用：${reason}）`);
      } else {
        setStatus(`解析不可用：${reason}`);
      }
    } finally {
      setBusy(false);
    }
  }

  /**
   * 点一条搜索结果：地图移到该点、把坐标（和地点名）一次回填。
   *
   * <p>填名字这一步不能省：搜索结果本身就是最准的「地点名」，让用户再点一次
   * 「取当前地点名」纯属多余（逆地理还可能取到隔壁的店名）。
   *
   * <p>★ 名字必须和坐标**放在同一次 `onPick` 里**，不能再调一次 `onReverse` ——
   * 见 {@link PickedPoint#name} 的说明。
   */
  function gotoResult(item: MapPlaceItem) {
    if (item.lng === null || item.lat === null) return;
    const picker = api();
    if (!picker) {
      setStatus('地图还没准备好，稍等片刻再试');
      return;
    }
    const nextZoom = zoom || 16;
    picker.locate(item.lng, item.lat, nextZoom);
    pickRef.current({ lng: item.lng, lat: item.lat, zoom: nextZoom, name: item.name || undefined });
    setStatus(`已定位到「${item.name || item.address}」`);
  }

  const isAmap = provider === 'amap';
  const noKey = isAmap ? !amapKey || !amapKey.trim() : !ak || !ak.trim();
  const frameSrc = isAmap
    ? `/invite/amap-picker.html?key=${encodeURIComponent(amapKey)}`
    : `/invite/map-picker.html?ak=${encodeURIComponent(ak)}`;

  return (
    <div className="flex flex-col gap-2">
      {noKey ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          尚未配置{isAmap ? '高德 Key（<code>map.amapKey</code>）' : '百度地图 AK（<code>map.ak</code>）'}。
          请先在上方填入{isAmap ? 'Web 端（JS API）' : '浏览器端'}密钥并保存，选点地图才会加载；
          当前只能手工填写经纬度。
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
                  void doSearch();
                }
              }}
              placeholder="搜索地点（如：杭州 西湖）"
              data-map-search-input="1"
              className="min-w-[12rem] flex-1 rounded border border-gray-300 px-3 py-1.5 text-sm"
            />
            <button
              type="button"
              onClick={() => void doSearch()}
              disabled={busy}
              data-map-search-btn="1"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? '搜索中…' : '搜索'}
            </button>
            <button
              type="button"
              onClick={() => void doReverse()}
              disabled={busy}
              data-map-reverse-btn="1"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              取当前地点名
            </button>
          </div>

          {results.length > 0 && (
            <ul className="max-h-40 overflow-auto rounded border border-gray-200 bg-white" data-map-results="1">
              {results.map((item, index) => (
                <li key={`${item.name}-${index}`}>
                  <button
                    type="button"
                    onClick={() => gotoResult(item)}
                    data-map-result={item.name || item.address}
                    className="block w-full px-3 py-2 text-left text-xs text-gray-700 transition-colors hover:bg-rose-50"
                  >
                    <span className="font-medium">{item.name || '未命名地点'}</span>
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
              src={frameSrc}
              className="h-full w-full"
            />
          </div>
          <p className="text-xs text-gray-400" data-map-status="1">{status}</p>
        </>
      )}
    </div>
  );
}
