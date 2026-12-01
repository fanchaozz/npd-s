import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * 渲染异常时给出提示而不是整窗白屏：桌面应用没有浏览器地址栏，白屏等于应用卡死。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("界面渲染失败", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash-panel">
        <h2>界面出了点问题</h2>
        <p className="crash-message">{error.message}</p>
        <div className="crash-actions">
          <button type="button" className="primary" onClick={() => this.setState({ error: null })}>
            重试
          </button>
          <button type="button" className="ghost bordered" onClick={() => location.reload()}>
            重新加载界面
          </button>
        </div>
        <p className="crash-hint">文件内容没有被修改；重新加载只会重建界面。</p>
      </div>
    );
  }
}
