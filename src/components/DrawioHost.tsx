import { useEffect, useRef } from "react";
import type { Tab } from "../types";

interface DrawioHostProps {
  tab: Tab;
  /** Bumped when the file was reloaded from disk. */
  reloadToken: number;
  dark: boolean;
  onReady: (id: string, getText: () => string) => void;
  onDirty: (id: string) => void;
  onSettledText: (id: string, text: string) => void;
  /** 编辑器里按 Ctrl+S 时请求宿主保存到磁盘。 */
  onRequestSave: () => void;
}

/** draw.io 嵌入模式：完整编辑器界面，JSON 协议走 postMessage，无保存/退出按钮。 */
const EMBED_QUERY = "embed=1&proto=json&spin=1&libraries=1&noSaveBtn=1&noExitBtn=1&saveAndExit=0&themes=1&lang=zh";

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
 * 内嵌 draw.io 编辑器（drawio webapp 打包在 public/drawio，随应用一起分发）。
 * 编辑器通过 postMessage 的 embed 协议与宿主同步：init → load；autosave/save → 回写内容。
 */
export function DrawioHost({
  tab,
  reloadToken,
  dark,
  onReady,
  onDirty,
  onSettledText,
  onRequestSave,
}: DrawioHostProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  /** 编辑器里最新的 XML（保存时取它）；载入完成前等于初始文本。 */
  const xmlRef = useRef(tab.text);
  /** 最近一次通过 load 发给编辑器的 XML，用来过滤「撤销回原样」这类回显。 */
  const loadedRef = useRef(tab.text);
  const readyRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);
  const hooks = useRef({ onReady, onDirty, onSettledText, onRequestSave, id: tab.id });
  hooks.current = { onReady, onDirty, onSettledText, onRequestSave, id: tab.id };

  useEffect(() => {
    const send = (message: Record<string, unknown>) => {
      iframeRef.current?.contentWindow?.postMessage(JSON.stringify(message), "*");
    };
    const load = (xml: string) => {
      loadedRef.current = xml;
      send({ action: "load", xml, autosave: 1 });
    };

    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const message = parseMessage(event.data);
      if (!message) return;

      if (message.event === "init") {
        readyRef.current = true;
        load(xmlRef.current);
        hooks.current.onReady(hooks.current.id, () => xmlRef.current);
        return;
      }

      if (message.event === "save") {
        if (typeof message.xml === "string" && message.xml !== xmlRef.current) {
          xmlRef.current = message.xml;
          hooks.current.onDirty(hooks.current.id);
          window.clearTimeout(timerRef.current);
          timerRef.current = window.setTimeout(() => {
            hooks.current.onSettledText(hooks.current.id, xmlRef.current);
          }, 300);
        }
        hooks.current.onRequestSave();
        return;
      }

      if (message.event === "autosave") {
        if (typeof message.xml !== "string" || message.xml === xmlRef.current) return;
        xmlRef.current = message.xml;
        // 与载入内容一致（比如撤销回刚打开时的样子）不算改动
        if (message.xml === loadedRef.current) return;
        hooks.current.onDirty(hooks.current.id);
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
          hooks.current.onSettledText(hooks.current.id, xmlRef.current);
        }, 500);
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timerRef.current);
    };
  }, []);

  // 主题切换：iframe 会重新加载，等它重新发 init 后把最新内容灌回去
  useEffect(() => {
    readyRef.current = false;
  }, [dark]);

  // 磁盘上重新加载：把新内容推给编辑器
  useEffect(() => {
    if (reloadToken === 0) return;
    xmlRef.current = tab.text;
    loadedRef.current = tab.text;
    if (readyRef.current) {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ action: "load", xml: tab.text, autosave: 1 }),
        "*",
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadToken]);

  const src = `/drawio/index.html?${EMBED_QUERY}&dark=${dark ? 1 : 0}`;

  return (
    <div className="drawio-host">
      <iframe
        key={dark ? "dark" : "light"}
        ref={iframeRef}
        className="drawio-frame"
        src={src}
        title={`${tab.name} - draw.io`}
      />
    </div>
  );
}
