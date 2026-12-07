import argparse
import functools
import http.server
import os
import socket
import sys
import threading
import webbrowser

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def find_free_port(start_port=8765, end_port=8850):
    for port in range(start_port, end_port + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise RuntimeError(f"未找到可用本地端口 ({start_port}-{end_port})")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        # 仅保留简短非刷屏日志或静默 200
        if len(args) >= 2 and str(args[1]) not in ("200", "304"):
            super().log_message(format, *args)


def main():
    parser = argparse.ArgumentParser(description="潮音电车箱本地静态服务启动器")
    parser.add_argument("target", nargs="?", default="index.html", help="默认打开的 HTML 文件")
    parser.add_argument("--port", type=int, default=0, help="指定端口（0 为自动探测）")
    parser.add_argument("--no-browser", action="store_true", help="仅启动服务，不自动弹开浏览器")
    args = parser.parse_args()

    os.chdir(BASE_DIR)
    port = args.port if args.port > 0 else find_free_port(8765, 8850)
    handler = functools.partial(QuietHandler, directory=BASE_DIR)

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    target_url = f"http://127.0.0.1:{port}/{args.target.lstrip('/')}"

    print("=" * 56)
    print("  潮音电车箱 · 本地服务已就绪")
    print(f"  当前打开 : {target_url}")
    print(f"  3D 原版  : http://127.0.0.1:{port}/index.html")
    print(f"  切片版   : http://127.0.0.1:{port}/sprite_stack.html")
    print("  游玩结束后直接关闭本窗口（或按 Ctrl+C）即可停止。")
    print("=" * 56)

    if not args.no_browser:
        threading.Timer(0.35, lambda: webbrowser.open(target_url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已收到退出信号，正在关闭服务...")
    finally:
        server.server_close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"\n[启动失败] {exc}", file=sys.stderr)
        try:
            input("按回车键退出...")
        except EOFError:
            pass
        sys.exit(1)
