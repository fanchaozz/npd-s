import { isDesktop } from "./ipc";

/**
 * WebView2 refuses both `execCommand("copy")` and `navigator.clipboard` without a
 * permission prompt, so desktop builds go through the native clipboard plugin.
 */
export async function copyText(text: string): Promise<boolean> {
  if (isDesktop) {
    try {
      const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
      await writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.top = "-1000px";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}
