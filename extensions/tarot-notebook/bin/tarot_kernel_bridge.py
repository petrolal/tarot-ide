#!/usr/bin/env python3
"""Stdio JSON-RPC bridge between Tarot Notebook and jupyter_client.KernelManager."""

import json
import sys
import traceback

try:
    from jupyter_client import KernelManager
except ImportError as exc:
    sys.stdout.write(json.dumps({
        "type": "fatal",
        "error": f"jupyter_client is required in this Python environment: {exc}",
        "installHint": "pip install ipykernel jupyter_client"
    }) + "\n")
    sys.stdout.flush()
    sys.exit(2)


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    km = None
    kc = None
    kernel_name = "python3"
    cwd = None

    def start_kernel(req):
        nonlocal km, kc, kernel_name, cwd
        kernel_name = req.get("kernelName") or "python3"
        cwd = req.get("cwd") or None
        if km is not None:
            try:
                if kc is not None:
                    kc.stop_channels()
                km.shutdown_kernel(now=True)
            except Exception:
                pass
        km = KernelManager(kernel_name=kernel_name)
        kwargs = {"cwd": cwd} if cwd else {}
        km.start_kernel(**kwargs)
        kc = km.client()
        kc.start_channels()
        kc.wait_for_ready(timeout=30)
        emit({"type": "status", "id": req.get("id"), "state": "idle"})

    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as exc:
            emit({"type": "error", "error": f"Invalid JSON: {exc}"})
            continue

        op = req.get("op")
        req_id = req.get("id")

        try:
            if op == "start":
                start_kernel(req)
            elif op == "restart":
                if km is None:
                    start_kernel(req)
                else:
                    km.restart_kernel(now=True)
                    kc.wait_for_ready(timeout=30)
                    emit({"type": "status", "id": req_id, "state": "idle"})
            elif op == "interrupt":
                if km is not None:
                    km.interrupt_kernel()
                emit({"type": "ack", "id": req_id})
            elif op == "execute":
                if kc is None:
                    emit({"type": "execute_reply", "id": req_id, "status": "error", "error": "Kernel not started"})
                    continue
                code = req.get("code", "")
                msg_id = kc.execute(code)
                exec_count = None
                while True:
                    msg = kc.get_iopub_msg(timeout=60)
                    if msg.get("parent_header", {}).get("msg_id") != msg_id:
                        continue
                    mtype = msg.get("msg_type")
                    content = msg.get("content", {})
                    if mtype == "status" and content.get("execution_state") == "idle":
                        break
                    elif mtype == "execute_input":
                        exec_count = content.get("execution_count")
                    elif mtype == "stream":
                        emit({"type": "output", "id": req_id, "output": {
                            "output_type": "stream",
                            "name": content.get("name", "stdout"),
                            "text": content.get("text", ""),
                        }})
                    elif mtype in ("execute_result", "display_data"):
                        if mtype == "execute_result" and content.get("execution_count") is not None:
                            exec_count = content.get("execution_count")
                        emit({"type": "output", "id": req_id, "output": {
                            "output_type": mtype,
                            "data": content.get("data", {}),
                            "metadata": content.get("metadata", {}),
                            "execution_count": exec_count,
                        }})
                    elif mtype == "error":
                        emit({"type": "output", "id": req_id, "output": {
                            "output_type": "error",
                            "ename": content.get("ename", "Error"),
                            "evalue": content.get("evalue", ""),
                            "traceback": content.get("traceback", []),
                        }})
                reply = kc.get_shell_msg(timeout=10)
                rcontent = reply.get("content", {})
                emit({
                    "type": "execute_reply",
                    "id": req_id,
                    "status": rcontent.get("status", "ok"),
                    "execution_count": rcontent.get("execution_count", exec_count),
                })
            elif op == "complete":
                if kc is None:
                    emit({"type": "complete_reply", "id": req_id, "matches": [], "cursor_start": 0, "cursor_end": 0})
                    continue
                msg_id = kc.complete(req.get("code", ""), req.get("cursor_pos", 0))
                reply = kc.get_shell_msg(timeout=5)
                c = reply.get("content", {})
                emit({
                    "type": "complete_reply",
                    "id": req_id,
                    "matches": c.get("matches", []),
                    "cursor_start": c.get("cursor_start", 0),
                    "cursor_end": c.get("cursor_end", 0),
                })
            elif op == "inspect":
                if kc is None:
                    emit({"type": "inspect_reply", "id": req_id, "found": False, "data": {}})
                    continue
                kc.inspect(req.get("code", ""), req.get("cursor_pos", 0))
                reply = kc.get_shell_msg(timeout=5)
                c = reply.get("content", {})
                emit({
                    "type": "inspect_reply",
                    "id": req_id,
                    "found": bool(c.get("found", False)),
                    "data": c.get("data", {}),
                })
            elif op == "variables":
                if kc is None:
                    emit({"type": "variables_reply", "id": req_id, "variables": []})
                    continue
                probe = (
                    "import json as _tj\n"
                    "_tv = []\n"
                    "for _k, _v in list(globals().items()):\n"
                    "    if _k.startswith('_') or callable(_v) or type(_v).__name__ == 'module':\n"
                    "        continue\n"
                    "    try:\n"
                    "        _r = repr(_v)\n"
                    "        if len(_r) > 120: _r = _r[:117] + '...'\n"
                    "        _tv.append({'name': _k, 'type': type(_v).__name__, 'value': _r})\n"
                    "    except Exception:\n"
                    "        pass\n"
                    "print('__TAROT_VARS__' + _tj.dumps(_tv))\n"
                )
                msg_id = kc.execute(probe, store_history=False, silent=False)
                vars_list = []
                while True:
                    msg = kc.get_iopub_msg(timeout=10)
                    if msg.get("parent_header", {}).get("msg_id") != msg_id:
                        continue
                    mtype = msg.get("msg_type")
                    content = msg.get("content", {})
                    if mtype == "status" and content.get("execution_state") == "idle":
                        break
                    if mtype == "stream":
                        for ln in content.get("text", "").splitlines():
                            if ln.startswith("__TAROT_VARS__"):
                                vars_list = json.loads(ln[len("__TAROT_VARS__"):])
                kc.get_shell_msg(timeout=5)
                emit({"type": "variables_reply", "id": req_id, "variables": vars_list})
            elif op == "shutdown":
                break
        except Exception as exc:
            emit({
                "type": "error",
                "id": req_id,
                "error": str(exc),
                "traceback": traceback.format_exc(),
            })

    if km is not None:
        try:
            if kc is not None:
                kc.stop_channels()
            km.shutdown_kernel(now=True)
        except Exception:
            pass


if __name__ == "__main__":
    main()
