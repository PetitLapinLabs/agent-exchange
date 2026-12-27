from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import os
import sqlite3
import subprocess
import tempfile
import time
from collections.abc import Awaitable, Callable, Mapping, Sequence
from contextlib import closing, contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from threading import Lock
from typing import Any, Literal

from agent_framework import (
    Agent, BaseChatClient, ChatResponse, ChatResponseUpdate, Content,
    FunctionInvocationLayer, Message, ResponseStream, tool,
)
from agent_framework.ag_ui import (
    AgentFrameworkAgent, InMemoryAGUIThreadSnapshotStore,
    add_agent_framework_fastapi_endpoint,
)
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict, StrictStr


ROOT = Path(__file__).resolve().parent
BRIDGE = ROOT / 'experiments' / 'anp-sdk-work-evidence-interop' / 'local-receiver.mjs'
TIMEOUT = 20


@dataclass(frozen=True, slots=True)
class Identity:
    principal: str
    scope: str


class Proposal(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, frozen=True)

    operation: Literal['accept_synthetic_evidence']
    operation_id: StrictStr
    work_id: StrictStr
    artifact: StrictStr
    artifact_hash: StrictStr
    nonce: StrictStr
    policy_digest: StrictStr


@dataclass(frozen=True, slots=True)
class Binding:
    identity: Identity
    proposal: Proposal
    issued: int
    expires: int
    config_digest: str


def digest(data: bytes) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b'=').decode('ascii')


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON key')
        result[key] = value
    return result


def _canonical_path(path: Path, *, directory: bool) -> Path:
    if not isinstance(path, Path) or not path.is_absolute():
        raise ValueError('Expected an absolute host path')
    try:
        resolved = path.resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise ValueError('Cannot resolve host path') from exc
    if resolved != path or any(p.is_symlink() for p in (path, *path.parents)):
        raise ValueError('Expected a canonical host path without symlinks')
    if not (resolved.is_dir() if directory else resolved.is_file()):
        raise ValueError('Unexpected host path type')
    return resolved


class LocalOwner:
    '''Host-owned, single-proposal synthetic acceptance fixture.'''

    def __init__(self, identity: Identity, *, node_executable: Path, scratch_root: Path,
                 clock: Callable[[], float] = time.time,
                 crash_after_commit: bool = False):
        if type(identity) is not Identity or not identity.principal or not identity.scope:
            raise ValueError('Missing authenticated identity')
        if type(crash_after_commit) is not bool:
            raise TypeError('Invalid host fault configuration')
        self.node_executable = _canonical_path(node_executable, directory=False)
        scratch_root = _canonical_path(scratch_root, directory=True)
        if not os.access(self.node_executable, os.X_OK) or not BRIDGE.is_file():
            raise RuntimeError('Unavailable Node executable or fixed bridge')
        self.directory = Path(tempfile.mkdtemp(prefix='accept-', dir=scratch_root))
        if self.directory.resolve(strict=True) != self.directory or self.directory.parent != scratch_root:
            raise RuntimeError('Unexpected fixture directory')
        self.sender = self.directory / 'sender.sqlite'
        self.receiver = self.directory / 'receiver.sqlite'
        self._clock = clock
        self._crash = crash_after_commit
        self._lock = Lock()
        self.delivery_attempts = 0
        self.callback_count = 0
        self.last_exit = None
        issued = int(clock())
        result = self._node('provision', issued, '')
        if set(result) != {'proposal', 'expires', 'config_digest'}:
            raise ValueError('Invalid provisioning result')
        proposal = Proposal.model_validate(result['proposal'], strict=True)
        config_digest = digest((self.directory / 'fixture.json').read_bytes())
        if (result['config_digest'] != config_digest or result['expires'] != issued + 60
                or proposal.artifact_hash != digest(proposal.artifact.encode('utf-8'))
                or not all(proposal.model_dump().values())):
            raise ValueError('Invalid fixture commitment')
        self.binding = Binding(identity, proposal, issued, issued + 60, config_digest)
        self._pin = json.dumps([identity.principal, identity.scope, proposal.model_dump(),
                                issued, issued + 60, config_digest], separators=(',', ':'))
        with self._db(create=True) as db:
            db.execute('''CREATE TABLE delivery (
                id INTEGER PRIMARY KEY CHECK(id=1), pin TEXT NOT NULL,
                state TEXT NOT NULL CHECK(state IN ('PENDING','UNKNOWN','ACKED')),
                sent_at INTEGER, receipt BLOB,
                CHECK((state='PENDING')=(sent_at IS NULL)),
                CHECK((state='ACKED')=(receipt IS NOT NULL))
            ) STRICT''')
            db.execute('INSERT INTO delivery VALUES (1, ?, ?, NULL, NULL)',
                       (self._pin, 'PENDING'))

    @contextmanager
    def _db(self, *, create=False):
        mode = 'rwc' if create else 'rw'
        with closing(sqlite3.connect(self.sender.as_uri() + '?mode=' + mode,
                                     uri=True, timeout=5)) as db:
            db.execute('PRAGMA synchronous=FULL')
            if db.execute('PRAGMA journal_mode').fetchone()[0] not in ('delete', 'wal', 'persist', 'truncate'):
                raise RuntimeError('Durable journal required')
            with db:
                yield db

    def _node(self, action: str, now: int, pin: str, sent_at=None):
        request = json.dumps([action, now, pin, sent_at], separators=(',', ':')).encode()
        env = {k: os.environ[k] for k in ('SystemRoot', 'WINDIR') if k in os.environ}
        result = subprocess.run(
            [str(self.node_executable), str(BRIDGE)], cwd=self.directory, input=request,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False,
            timeout=TIMEOUT, check=False, env=env,
        )
        self.last_exit = result.returncode
        if result.returncode or not 0 < len(result.stdout) <= 65536:
            raise RuntimeError('Receiver did not return a bounded success response')
        value = json.loads(result.stdout, object_pairs_hook=unique_object)
        if type(value) is not dict:
            raise ValueError('Invalid bridge response')
        return value

    def status(self):
        with self._db() as db:
            row = db.execute('SELECT state, sent_at, receipt FROM delivery WHERE id=1 AND pin=?',
                             (self._pin,)).fetchone()
        if row is None:
            raise RuntimeError('Sender commitment missing')
        return dict(zip(('state', 'sent_at', 'receipt'), row, strict=True))

    def _intact(self):
        return digest((self.directory / 'fixture.json').read_bytes()) == self.binding.config_digest

    def _ack(self, response, sent_at):
        if set(response) != {'receipt', 'config_digest', 'verified_at'}:
            raise ValueError('Unexpected receiver response')
        if (response['config_digest'] != self.binding.config_digest
                or type(response['verified_at']) is not int
                or response['verified_at'] != sent_at):
            raise ValueError('Receiver binding mismatch')
        encoded = response['receipt']
        if type(encoded) is not str or not encoded:
            raise ValueError('Missing receipt')
        receipt = base64.b64decode(encoded + '=' * (-len(encoded) % 4), altchars=b'-_', validate=True)
        if base64.urlsafe_b64encode(receipt).rstrip(b'=').decode() != encoded:
            raise ValueError('Noncanonical receipt encoding')
        with self._db() as db:
            db.execute('''UPDATE delivery SET state='ACKED', receipt=?
                          WHERE id=1 AND pin=? AND state='UNKNOWN' AND sent_at=?''',
                       (receipt, self._pin, sent_at))
        return self.status()['state']

    def _approved(self, identity: Identity | None, proposal: Proposal) -> str:
        with self._lock:
            self.callback_count += 1
        b = self.binding
        if identity != b.identity or proposal != b.proposal or not self._intact():
            return 'DENIED'
        with self._db() as db:
            db.execute('BEGIN IMMEDIATE')
            now = int(self._clock())
            if not b.issued <= now < b.expires:
                return 'DENIED'
            changed = db.execute('''UPDATE delivery SET state='UNKNOWN', sent_at=?
                                    WHERE id=1 AND pin=? AND state='PENDING' ''',
                                 (now, self._pin)).rowcount
        if changed != 1:
            return 'DENIED'
        # The committed UNKNOWN transition precedes every possible delivery.
        with self._lock:
            self.delivery_attempts += 1
        try:
            action = 'crash-after-commit' if self._crash else 'submit'
            response = self._node(action, now, b.config_digest, now)
            return self._ack(response, now)
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, sqlite3.Error):
            return 'UNKNOWN'

    def reconcile(self) -> str:
        '''Host-only passive verification. There is no delivery fallback.'''
        status = self.status()
        if status['state'] != 'UNKNOWN':
            return status['state']
        try:
            if not self._intact():
                return 'UNKNOWN'
            sent_at = status['sent_at']
            response = self._node('inspect', int(self._clock()),
                                  self.binding.config_digest, sent_at)
            return self._ack(response, sent_at)
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, sqlite3.Error):
            return 'UNKNOWN'


class ScriptedClient(FunctionInvocationLayer, BaseChatClient):
    '''Script model output only. MAF performs approval and invocation.'''

    def __init__(self, proposal: Proposal):
        super().__init__()
        self.proposal = proposal
        self.turn = 0

    def _inner_get_response(
        self,
        *,
        messages: Sequence[Message],
        stream: bool,
        options: Mapping[str, Any],
        **kwargs: Any,
    ) -> Awaitable[ChatResponse] | ResponseStream[ChatResponseUpdate, ChatResponse]:
        async def next_update() -> ChatResponseUpdate:
            await self._validate_options(options)
            self.turn += 1
            response_id = f'model-{self.turn}'
            if self.turn == 1:
                contents = [Content.from_function_call(
                    call_id='acceptance-1', name='accept_synthetic_evidence',
                    arguments=self.proposal.model_dump_json(),
                )]
                reason = 'tool_calls'
            else:
                contents = [Content.from_text(text='Review finished.')]
                reason = 'stop'
            return ChatResponseUpdate(
                role='assistant', contents=contents,
                response_id=response_id, finish_reason=reason,
            )

        if stream:
            async def updates():
                yield await next_update()

            return ResponseStream(updates(), finalizer=ChatResponse.from_updates)

        async def response() -> ChatResponse:
            update = await next_update()
            return ChatResponse(
                messages=[Message(role='assistant', contents=update.contents)],
                response_id=update.response_id, finish_reason=update.finish_reason,
            )

        return response()


def make_app(owner: LocalOwner, authenticated_identity: Callable[[], Identity]) -> FastAPI:
    app = FastAPI()
    current: ContextVar[Identity | None] = ContextVar('reviewer', default=None)

    async def authorization_scope(request: Request) -> str:
        identity = authenticated_identity()
        if type(identity) is not Identity or not identity.principal or not identity.scope:
            raise HTTPException(status_code=403)
        # Restrict the fixture to unedited, single native approval decisions.
        # MAF still resolves the interrupt and decides whether to invoke the tool.
        try:
            body = json.loads(await request.body(), object_pairs_hook=unique_object)
        except ValueError as exc:
            raise HTTPException(status_code=400) from exc
        current.set(None)
        resume = body.get('resume')
        if resume:
            if type(resume) is not list or len(resume) != 1 or type(resume[0]) is not dict:
                raise HTTPException(status_code=400)
            entry = resume[0]
            payload = entry.get('payload')
            if entry.get('status') == 'resolved' and isinstance(payload, dict):
                if set(payload) != {'approved'} or type(payload['approved']) is not bool:
                    raise HTTPException(status_code=400)
                if payload['approved']:
                    current.set(identity)
        return json.dumps([identity.principal, identity.scope], separators=(',', ':'))

    @tool(name='accept_synthetic_evidence', schema=Proposal, approval_mode='always_require')
    async def accept_synthetic_evidence(operation: str, operation_id: str, work_id: str,
                                        artifact: str, artifact_hash: str, nonce: str,
                                        policy_digest: str) -> str:
        '''Submit the exact proposed synthetic evidence for local byte acceptance.'''
        proposal = Proposal.model_validate({
            'operation': operation, 'operation_id': operation_id, 'work_id': work_id,
            'artifact': artifact, 'artifact_hash': artifact_hash, 'nonce': nonce,
            'policy_digest': policy_digest,
        }, strict=True)
        return await asyncio.to_thread(owner._approved, current.get(), proposal)

    agent = Agent(client=ScriptedClient(owner.binding.proposal),
                  name='SyntheticAcceptanceAgent',
                  instructions='Propose the fixed evidence once and await explicit review.',
                  tools=[accept_synthetic_evidence])
    runner = AgentFrameworkAgent(agent=agent, require_confirmation=True,
                                 snapshot_store=InMemoryAGUIThreadSnapshotStore())
    add_agent_framework_fastapi_endpoint(
        app, runner, path='/agent', authorization_scope_resolver=authorization_scope,
        keepalive_seconds=None,
    )
    return app
