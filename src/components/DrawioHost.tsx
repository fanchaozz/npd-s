import { useEffect, useRef, useState } from "react";
import type { Tab } from "../types";
import { BLANK_DRAWIO_XML } from "../lib/drawio";

interface DrawioHostProps {
  /** 当前激活的 drawio 标签；激活的是其它类型标签时为 null。 */
  tab: Tab | null;
  /** 当前标签最近一次从磁盘重载的 token。 */
  reloadToken: number;
  /** 近期/分组里有 drawio 文件时提前预热，第一次打开即秒开。 */
  warm: boolean;
  dark: boolean;
  onReady: (id: string, getText: () => string) => void;
  onDirty: (id: string) => void;
  onSettledText: (id: string, text: string) => void;
  /** 编辑器里按 Ctrl+S 时请求宿主保存到磁盘。 */
  onRequestSave: (id: string) => void;
}

/** draw.io 嵌入模式：完整编辑器界面，JSON 协议走 postMessage，无保存/退出按钮。 */
const EMBED_QUERY = "embed=1&proto=json&spin=1&libraries=1&noSaveBtn=1&noExitBtn=1&saveAndExit=0&themes=1&lang=zh";

/** 预热延迟：让启动阶段（恢复会话、读文件）先完成，再在后台起 drawio。 */
const WARM_DELAY = 1200;
/** 改动落定后回写 tab.text 的防抖，避免每次拖拽都触发 React 重渲染。 */
const SETTLE_DELAY = 500;

interface EditorMessage {
  event?: string;
  xml?: string;
}

function parseMessage(data: unknown): EditorMessage | null {
  if (typeof data !== "string") return null;
  try {
    const parsed = JSON.parse(data) as EditorMessage;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 全应用共用一个 drawio 编辑器 iframe：
 * 第一个 drawio 标签打开时才加载 drawio webapp（或按近期记录后台预热），
 * 之后新建/打开/切换 drawio 标签只是给同一个编辑器发 load，不再重新加载整个 webapp。
 */
export function DrawioHost({
  tab,
  reloadToken,
  warm,
  dark,
  onReady,
  onDirty,
  onSettledText,
  onRequestSave,
}: DrawioHostProps) {
  const [mounted, setMounted] = useState(false);
  const [ready, setReady] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const tabRef = useRef(tab);
  tabRef.current = tab;
  const tokenRef = useRef(reloadToken);
  tokenRef.current = reloadToken;
  const hooks = useRef({ onReady, onDirty, onSettledText, onRequestSave });
  hooks.current = { onReady, onDirty, onSettledText, onRequestSave };

  /** 每个标签最新的 XML（编辑器里改过的、尚未落盘的内容都在这里）。 */
  const xmlById = useRef(new Map<string, string>());
  /** 最近一次通过 load 灌进编辑器的内容，用来过滤「撤销回原样」这类回显。 */
  const loadedById = useRef(new Map<string, string>());
  /** 编辑器当前装的标签 id；预热空白文档时为 null。 */
  const currentId = useRef<string | null>(null);
  /** 当前标签已按哪个 reloadToken 装过，避免重复 load。 */
  const loadedToken = useRef<number | null>(null);
  const timers = useRef(new Map<string, number>());

  const send = (message: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(JSON.stringify(message), "*");
  };

  const flushSettle = (id?: string) => {
    const flushOne = (target: string) => {
      const timer = timers.current.get(target);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timers.current.delete(target);
      }
      const xml = xmlById.current.get(target);
      if (xml !== undefined) hooks.current.onSettledText(target, xml);
    };
    if (id) {
      if (timers.current.has(id)) flushOne(id);
      return;
    }
    for (const target of Array.from(timers.current.keys())) flushOne(target);
  };

  const scheduleSettle = (id: string) => {
    const previous = timers.current.get(id);
    if (previous !== undefined) window.clearTimeout(previous);
    timers.current.set(
      id,
      window.setTimeout(() => {
        timers.current.delete(id);
        const xml = xmlById.current.get(id);
        if (xml !== undefined) hooks.current.onSettledText(id, xml);
      }, SETTLE_DELAY),
    );
  };

  /** 把某个标签的内容装进编辑器（只发 load，不重新加载 webapp）。 */
  const loadTab = (target: Tab, xml: string, token: number) => {
    flushSettle();
    xmlById.current.set(target.id, xml);
    loadedById.current.set(target.id, xml);
    currentId.current = target.id;
    loadedToken.current = token;
    hooks.current.onReady(target.id, () => xmlById.current.get(target.id) ?? "");
    send({ action: "load", xml, autosave: 1 });
  };

  // 决定何时挂载 iframe：有 drawio 标签立刻挂；否则按近期记录延迟预热；一旦挂载本次会话不再卸载
  useEffect(() => {
    if (mounted) return;
    if (tab) {
      setMounted(true);
      return;
    }
    if (!warm) return;
    const timer = window.setTimeout(() => setMounted(true), WARM_DELAY);
    return () => window.clearTimeout(timer);
  }, [mounted, tab, warm]);

  // 编辑器消息：init / autosave / save
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const message = parseMessage(event.data);
      if (!message) return;

      if (message.event === "init") {
        setReady(true);
        const active = tabRef.current;
        if (active) {
          const xml = xmlById.current.get(active.id) ?? active.text;
          loadTab(active, xml, tokenRef.current);
        } else {
          // 预热：灌一份空白文档让编辑器完成初始化，之后打开文件只需再发一次 load
          currentId.current = null;
          loadedToken.current = null;
          send({ action: "load", xml: BLANK_DRAWIO_XML, autosave: 1 });
        }
        return;
      }

      const id = currentId.current;
      if (!id) return;

      if (message.event === "autosave" || message.event === "save") {
        if (typeof message.xml === "string" && message.xml !== xmlById.current.get(id)) {
          xmlById.current.set(id, message.xml);
          // 与载入内容一致（比如撤销回刚打开时的样子）不算改动
          if (message.xml !== loadedById.current.get(id)) {
            hooks.current.onDirty(id);
            scheduleSettle(id);
          }
        }
        if (message.event === "save") {
          flushSettle(id);
          hooks.current.onRequestSave(id);
        }
      }
    };

    window.addEventListener("message", onMessage);
    const pendingTimers = timers.current;
    return () => {
      window.removeEventListener("message", onMessage);
      for (const timer of pendingTimers.values()) window.clearTimeout(timer);
      pendingTimers.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 主题切换：iframe 会重挂载，等它重新 init 后再把当前内容灌回去
  useEffect(() => {
    setReady(false);
    currentId.current = null;
    loadedToken.current = null;
  }, [dark]);

  // 激活的 drawio 标签变化 / 磁盘重载 / 编辑器就绪后，决定要不要 load
  useEffect(() => {
    if (!mounted || !ready) return;
    if (!tab) {
      flushSettle();
      return;
    }
    const sameTab = currentId.current === tab.id;
    if (sameTab && loadedToken.current === reloadToken) return;
    // 同一标签被磁盘重载：以磁盘内容为准；否则用内存里最新的（可能含未保存改动）
    const xml = sameTab && loadedToken.current !== reloadToken ? tab.text : (xmlById.current.get(tab.id) ?? tab.text);
    loadTab(tab, xml, reloadToken);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, ready, tab?.id, reloadToken]);

  if (!mounted) return null;
  const src = `/drawio/index.html?${EMBED_QUERY}&dark=${dark ? 1 : 0}`;

  return (
    <div className={`drawio-host${tab ? "" : " drawio-host-idle"}`} aria-hidden={!tab}>
      <iframe
        key={dark ? "dark" : "light"}
        ref={iframeRef}
        className="drawio-frame"
        src={src}
        title={tab ? `${tab.name} - draw.io` : "draw.io 编辑器"}
      />
    </div>
  );
}
