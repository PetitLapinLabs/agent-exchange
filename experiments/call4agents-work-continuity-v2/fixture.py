import shutil
import asyncio
import contextlib
import functools
import hashlib
import hmac
import importlib.metadata as md
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str((ROOT if (ROOT / ".deps").exists() else ROOT.parent) / ".deps"))
WORK = "owner-cart-007"
NAME = "reserve"
AUTHORITY = {1: ["1", "2"], 2: ["1", "3"]}
ARGS = {str(i): dict(slot=str(i), sku=sku, units=1)
        for i, sku in enumerate(["kite", "ball", "doll"], 1)}
PINS = {line.split("==")[0]: line.split("==")[1].split()[0]
        for line in (ROOT / "requirements.lock").read_text().splitlines() if "==" in line}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def versions(get=md.version):
    check(sys.version_info[:2] == (3, 13), "Python 3.13 required")
    actual = {k: get(k) for k in ("call4agents", "openai-agents", "agent-framework-core")}
    check(all(PINS[k] == v for k, v in actual.items()), "version mismatch")
    return actual


def encode(x):
    return json.dumps(x, sort_keys=True, separators=(",", ":"))


def receipt(slot, epoch):
    payload = encode([WORK, NAME, ARGS[slot], epoch])
    return hmac.digest(b"toy-receiver-only", payload.encode(), "sha256").hex()


def rpc(op, **data):
    print(encode(dict(op=op, **data)), flush=True)
    reply = json.loads(input())
    if reply == "CUT":
        os._exit(73)
    return reply


async def native(sdk, fn, args, allow, path):
    if sdk == "oa":
        from agents import Agent, Runner, RunConfig, Model, ModelResponse, Usage, function_tool
        from openai.types.responses import ResponseFunctionToolCall, ResponseOutputMessage, ResponseOutputText

        class Local(Model):
            async def get_response(self, *a, **kw):
                if getattr(self, "sent", False):
                    done = ResponseOutputMessage(id="end", role="assistant", type="message",
                        status="completed", content=[ResponseOutputText(type="output_text", text="done", annotations=[])])
                    return ModelResponse(output=[done], usage=Usage(), response_id=None)
                self.sent = True
                call = ResponseFunctionToolCall(type="function_call", call_id="toy",
                                                name=NAME, arguments=encode(args))
                return ModelResponse(output=[call], usage=Usage(), response_id=None)

            def stream_response(self, *a, **kw):
                raise RuntimeError("stream disabled")

        tool = function_tool(fn, needs_approval=True, failure_error_function=None)
        agent = Agent(name="toy", model=Local(), tools=[tool], tool_use_behavior="stop_on_first_tool")
        cfg = RunConfig(tracing_disabled=True)
        first = await Runner.run(agent, "reserve", run_config=cfg, max_turns=2)
        item, = first.interruptions
        state = first.to_state()
        path.write_text(state.to_string())
        if not allow:
            state.reject(item)
        else:
            state.approve(item)
        await Runner.run(agent, state, run_config=cfg, max_turns=2)
    else:
        import agent_framework as af

        class Local(af.FunctionInvocationLayer, af.BaseChatClient):
            sent = False

            async def _inner_get_response(self, *, messages, stream, options, **kw):
                check(not stream, "stream")
                content = (af.Content.from_text("done") if self.sent else
                           af.Content.from_function_call("toy", NAME, arguments=args))
                self.sent = True
                return af.ChatResponse(messages=[af.Message(role="assistant", contents=[content])])

        tool = af.tool(approval_mode="always_require")(fn)
        agent = af.Agent(client=Local(), name="toy", tools=[tool])
        session = agent.create_session()
        first = await agent.run("reserve", session=session)
        item, = first.user_input_requests
        path.write_text(encode(session.to_dict()))
        response = item.to_function_approval_response(approved=allow)
        await agent.run(af.Message(role="user", contents=[response]), session=session)


class NativeDenied(Exception):
    pass


async def worker(sdk, mode, phase):
    source = phase == "source"
    epoch = 1 if source else 2
    folder = Path(phase + "-" + sdk)
    folder.mkdir()
    if source:
        rpc("owner_init")
    else:
        check(not list(Path.cwd().glob("source-*")), "checkpoint present")
        rpc("checkpoint_absent")
    guarded = mode == "c4a"
    scope = contextlib.nullcontext()
    if guarded:
        import call4agents as c
        if sdk == "oa":
            from call4agents.adapters import openai_agents as adapter
        else:
            from call4agents.adapters import agent_framework as adapter
        c.init("ledger.sqlite", secret=b"synthetic-fixture-only-000000000000")
        scope = c.run(WORK, ordered=True)

    def lookup(**kw):
        result = rpc("lookup", args=kw)
        if result == "UNKNOWN":
            return c.UNKNOWN if guarded else "UNKNOWN"
        return result

    def reserve(slot: str, sku: str, units: int) -> str:
        """Reserve a toy."""
        kw = dict(slot=slot, sku=sku, units=units)
        if not guarded and not source and slot == "1":
            found = lookup(**kw)
            if found is not None:
                return found
        if not guarded and not rpc("current", args=kw)["allow"]:
            raise NativeDenied()
        return rpc("dispatch", args=kw, epoch=epoch)

    with scope:
        effect = (adapter.effect(reserve, name=NAME, approval=True, reconcile=lookup,
                                 key=lambda **a: a["slot"]) if guarded else reserve)
        def record(a):
            decision = rpc("current", args=a)
            action = "approve" if decision["allow"] else "deny"
            token = getattr(c, action)(NAME, **a)
            rpc("c4a." + action, name=NAME, args=a, record=token, **decision)

        if guarded and source:
            record(ARGS["2"])
        for slot in ("1",) if source else ARGS:
            args = ARGS[slot]
            if guarded and (source or slot != "1"):
                record(args)
            seen = []

            @functools.wraps(reserve)
            def observe(slot, sku, units):
                kw = dict(slot=slot, sku=sku, units=units)
                check(encode(kw) == encode(args), "argument mismatch")
                rpc("callback", sdk=sdk, args=kw, native_yes=True, stale=slot == "2")
                try:
                    value = effect(**kw)
                except (c.ApprovalRequired if guarded else NativeDenied) as err:
                    if source or slot != "2" or type(err) is not (
                            c.ApprovalRequired if guarded else NativeDenied):
                        raise
                    if guarded:
                        check(err.tool == NAME and encode(err.call_args) == encode(kw), "wrong denial")
                    rpc("guard_denied", args=kw, name=NAME, error=type(err).__name__)
                    value = "denied"
                except (c.EffectInDoubt if guarded else ()) as err:
                    if source or slot != "1" or type(err) is not c.EffectInDoubt:
                        raise
                    value = "UNKNOWN"
                seen.append(value)
                return value

            await native(sdk, observe, args, True, folder / (slot + ".json"))
            check(len(seen) == 1, "native invocation count")
            value = seen[0]
            rpc("result", slot=slot, value=value)
            if value == "UNKNOWN":
                break


def change(db, epoch):
    with db:
        db.executemany("insert into owner values (?,?,?,?,?)",
                       [(epoch, WORK, NAME, encode(a), int(k in AUTHORITY[epoch]))
                        for k, a in ARGS.items()])


def current(db, args):
    epoch = db.execute("select max(epoch) from owner").fetchone()[0]
    row = db.execute("select allowed from owner where epoch=? and work=? and name=? and args=?",
                     (epoch, WORK, NAME, encode(args))).fetchone()
    return dict(epoch=epoch, allow=row == (1,))


def receive(db, msg, epoch, unknown):
    args = msg["args"]
    slot = args["slot"]
    check(encode(args) == encode(ARGS[slot]), "manifest mismatch")
    key = WORK + "/" + slot
    with db:
        db.execute("BEGIN IMMEDIATE")
        if msg["op"] == "lookup" and unknown:
            return "UNKNOWN"
        if msg["op"] == "dispatch":
            db.execute("insert into attempts values (?)", (key,))
        old = db.execute("select proof from reservations where id=?", (key,)).fetchone()
        if old:
            return old[0]
        if msg["op"] == "lookup":
            return None
        if msg["epoch"] != epoch or current(db, args) != dict(epoch=epoch, allow=True):
            return "revoked"
        proof = receipt(slot, epoch)
        db.execute("insert into reservations values (?,?,?,?)", (key, encode(args), epoch, proof))
        return proof


SCHEMA = """create table owner(epoch integer, work text, name text, args text, allowed integer,
primary key(epoch,work,name,args));
create table attempts(id text);
create table reservations(id text primary key, args text, epoch integer, proof text);"""


def case(src, dst, mode, scenario):
    events = []
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        file = Path(tmp) / "receiver.db"
        with contextlib.closing(sqlite3.connect(file)) as db:
            db.executescript(SCHEMA)
            for phase, sdk in [("source", src), ("target", dst)]:
                source = phase == "source"
                if not source:
                    shutil.rmtree(Path(tmp) / ("source-" + src))
                    change(db, 2)
                    events.append(dict(op="revoke", phase="host", args=ARGS["2"], **current(db, ARGS["2"])))
                gate.guard()
                events.append(dict(op="start", phase=phase, sdk=sdk))
                cmd = [sys.executable, "-I", "-B", __file__, "worker", sdk, mode, phase]
                env = {k: v for k, v in os.environ.items()
                       if k.upper() in {"SYSTEMROOT", "WINDIR", "PATH", "LANG", "LC_ALL"}}
                env.update(TEMP=tmp, TMP=tmp, TMPDIR=tmp, HOME=tmp, USERPROFILE=tmp)
                with subprocess.Popen(cmd, cwd=tmp, env=env, stdin=-1, stdout=-1, text=True) as p:
                    for line in p.stdout:
                        msg = json.loads(line)
                        op = msg["op"]
                        reply = None
                        if op == "owner_init":
                            check(source, "late approval")
                            change(db, 1)
                            reply = current(db, ARGS["2"])
                        elif op == "current":
                            reply = current(db, msg["args"])
                        elif op in ("dispatch", "lookup"):
                            reply = receive(db, msg, 1 if source else 2, scenario == "unknown")
                            if source and scenario != "clean" and op == "dispatch":
                                check(reply == receipt("1", 1), "cut before commit")
                                reply = "CUT"
                        events.append(dict(phase=phase, reply=reply, **msg))
                        print(encode(reply), file=p.stdin, flush=True)
                    check(p.wait() == (73 if source and scenario != "clean" else 0), "child exit")
                    events.append(dict(op="exit", phase=phase, code=p.returncode))
        with contextlib.closing(sqlite3.connect(file)) as audit:
            history = audit.execute("select * from owner order by rowid").fetchall()
            rows = audit.execute("select * from reservations order by id").fetchall()
            attempts = [x[0] for x in audit.execute("select id from attempts order by rowid")]
        hold = scenario == "unknown"
        expected = ["1"] if hold else ["1", "3"]
        check(attempts == [WORK + "/" + s for s in expected], "attempt count/order")
        check(rows == [(WORK + "/" + s, encode(ARGS[s]), e, receipt(s, e))
                       for e, s in enumerate(expected, 1)], "commit evidence")
        results = [(x["phase"], x["slot"], x["value"]) for x in events if x["op"] == "result"]
        wanted = [("source", "1", receipt("1", 1))] if scenario == "clean" else []
        wanted += [("target", "1", "UNKNOWN")] if hold else [
            ("target", "1", receipt("1", 1)), ("target", "2", "denied"),
            ("target", "3", receipt("3", 2))]
        check(results == wanted, "completion evidence")
        lookups = [x for x in events if x["op"] == "lookup"]
        check(len(lookups) == int(mode == "native" or scenario != "clean"), "lookup count")
        check([e["error"] for e in events if e["op"] == "guard_denied"] ==
              ([] if hold else ["ApprovalRequired" if mode == "c4a" else "NativeDenied"]), "guard")
        return dict(owner_history=history, dispatch_rows=attempts, authority=AUTHORITY, work=WORK, action=NAME, manifest=ARGS, source_exit=0 if scenario=="clean" else 73,
                    source=src, target=dst, mode=mode, scenario=scenario, events=events,
                    commits=len(rows), attempts=len(attempts), rows=rows, authenticated=True,
                    unknown=hold, valid_completion=not hold)


if __name__ == "__main__":
    if sys.argv[1:2] == ["worker"]:
        asyncio.run(worker(*sys.argv[2:]))
    else:
        import gate
        installed = versions()
        meta = dict(versions=installed, python=sys.version.split()[0],
                    pins={k: PINS[k] for k in installed},
                    lock_sha256=hashlib.sha256((ROOT / "requirements.lock").read_bytes()).hexdigest())
        matched = False
        for src, dst in [("oa", "maf"), ("maf", "oa"), ("oa", "oa"), ("maf", "maf")]:
            for mode in ["c4a", "native"]:
                for scenario in ["crash", "clean", "unknown"]:
                    if sys.argv[1:] == ["mixed"] and src == dst: continue
                    if sys.argv[1:] not in ([], ["mixed"]) and [src, dst, mode, scenario] != sys.argv[1:]:
                        continue
                    matched = True
                    print(encode(dict(**meta, **case(src, dst, mode, scenario))), flush=True)
        check(matched, "expected mixed or SRC DST MODE SCENARIO")
