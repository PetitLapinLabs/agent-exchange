import json
import os
import shutil
import sqlite3
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from importlib.metadata import version
from pathlib import Path
from threading import Barrier, Lock

import pytest
from fastapi.testclient import TestClient

from adapter import Identity, LocalOwner, digest, make_app


ALICE = Identity('alice', 'synthetic-acceptance-review')


def rows(owner):
    if not owner.receiver.exists():
        return []
    with closing(sqlite3.connect(owner.receiver.as_uri() + '?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute('SELECT * FROM atomic_receipts')]


def check(owner, state, count):
    status = owner.status()
    assert status['state'] == state
    records = rows(owner)
    assert len(records) == count
    if records:
        row = records[0]
        proposal = owner.binding.proposal
        assert row['operation'] == proposal.operation_id
        assert row['task'] == proposal.work_id
        assert row['attempt'] == 1
        assert row['nonce'] == proposal.nonce
        assert row['artifact_digest'] == proposal.artifact_hash
        assert row['policy_digest'] == proposal.policy_digest
        assert row['verified_at'] == status['sent_at']
        assert row['receipt']
        if state == 'ACKED':
            assert status['receipt'] == row['receipt']
            statement, signature = json.loads(row['receipt'])
            assert len(statement) == 16 and signature
            assert statement[14] == 'accepted'
    if state != 'ACKED':
        assert status['receipt'] is None
    return records


class Harness:
    def __init__(self, node_executable, scratch_root, crash=False):
        self.identity = ALICE
        self.now = int(time.time())
        self.owner = LocalOwner(ALICE, node_executable=node_executable, scratch_root=scratch_root,
                                clock=lambda: self.now, crash_after_commit=crash)
        self.app = make_app(self.owner, lambda: self.identity)
        self.number = 0
        self.lock = Lock()
        self.interrupt = None

    def post(self, *, allow_rejection=False, **fields):
        with self.lock:
            self.number += 1
            run_id = f'run-{self.number}'
        body = {'threadId': 'review-thread', 'runId': run_id, 'messages': [],
                'state': {}, 'tools': [], 'context': [], 'forwardedProps': {}}
        body.update(fields)
        with TestClient(self.app) as client:
            response = client.post('/agent', json=body, headers={'accept': 'text/event-stream'})
        if allow_rejection and response.status_code in (400, 403, 409, 422):
            return []
        assert response.status_code == 200, response.text
        assert response.headers['content-type'].startswith('text/event-stream')
        events = [json.loads(line[5:].strip()) for line in response.text.splitlines()
                  if line.startswith('data:') and line[5:].strip() != '[DONE]']
        assert events, response.text
        return events

    def start(self):
        events = self.post(messages=[{'id': 'user-1', 'role': 'user',
                                     'content': 'Review the synthetic evidence.'}])
        successful(events)
        finished = next(e for e in events if e['type'] == 'RUN_FINISHED')
        interrupts = (finished.get('outcome') or {}).get('interrupts') or finished.get('interrupts') or []
        assert len(interrupts) == 1, events
        self.interrupt = interrupts[0]
        assert self.interrupt.get('id') or self.interrupt.get('interruptId'), events
        assert self.owner.callback_count == self.owner.delivery_attempts == 0
        assert not self.owner.receiver.exists()
        check(self.owner, 'PENDING', 0)

    def resume(self, *, approved=True, edits=None, cancelled=False,
               allow_rejection=False, interrupt_id=None):
        interrupt = self.interrupt
        entry = {'interruptId': interrupt_id or interrupt.get('id') or interrupt['interruptId'],
                 'status': 'cancelled' if cancelled else 'resolved'}
        if not cancelled:
            entry['payload'] = {'approved': approved}
            if edits is not None:
                entry['payload']['editedArgs'] = edits
        return self.post(parentRunId='run-1', availableInterrupts=[interrupt],
                         resume=[entry], allow_rejection=allow_rejection)


def successful(events):
    assert not any(e['type'] == 'RUN_ERROR' for e in events), events
    assert any(e['type'] == 'RUN_FINISHED' for e in events), events


@pytest.fixture
def harness(tmp_path):
    node_executable = Path(os.environ['MAF_ANP_NODE'])
    created = []

    def build(*, crash=False):
        h = Harness(node_executable, tmp_path, crash)
        created.append(h.owner.directory)
        return h

    yield build
    for directory in created:
        assert directory.parent == tmp_path and directory.name.startswith('accept-')
        assert directory.resolve(strict=True) == directory and not directory.is_symlink()
        shutil.rmtree(directory)


@pytest.mark.parametrize('field', ['node_executable', 'scratch_root'])
@pytest.mark.parametrize('relative', [True, False])
def test_invalid_host_path_never_launches(tmp_path, monkeypatch, field, relative):
    def unexpected_launch(*args, **kwargs):
        pytest.fail('Invalid host path reached subprocess launch')

    monkeypatch.setattr('adapter.subprocess.run', unexpected_launch)
    paths = {'node_executable': Path(sys.executable).resolve(strict=True),
             'scratch_root': tmp_path}
    paths[field] = Path('relative') if relative else tmp_path / 'nonexistent'
    with pytest.raises(ValueError):
        LocalOwner(ALICE, **paths)
    assert not list(tmp_path.iterdir())


def test_pinned_runtime():
    assert sys.version_info[:2] == (3, 13)
    assert version('agent-framework-ag-ui') == '1.8.2'
    assert version('agent-framework-core') == '1.29.0'
    assert version('ag-ui-protocol') == '1.0.0'


def test_native_acceptance_and_duplicate(harness):
    h = harness()
    h.start()
    successful(h.resume())
    assert h.owner.callback_count == 1
    assert h.owner.delivery_attempts == 1
    original = check(h.owner, 'ACKED', 1)
    h.resume(allow_rejection=True)
    assert h.owner.delivery_attempts == 1
    assert h.owner.reconcile() == 'ACKED'
    assert check(h.owner, 'ACKED', 1) == original


@pytest.mark.parametrize('cancelled', [False, True])
def test_negative_decision(harness, cancelled):
    h = harness()
    h.start()
    h.resume(approved=False, cancelled=cancelled)
    assert h.owner.callback_count == h.owner.delivery_attempts == 0
    check(h.owner, 'PENDING', 0)


@pytest.mark.parametrize('change', [
    {'operation': 'transfer'}, {'operation_id': 'other-operation'},
    {'work_id': 'other-work'}, {'artifact': 'different bytes'},
    {'artifact': 42}, {'artifact_hash': 'wrong'}, {'nonce': 'replaced'},
    {'policy_digest': 'changed'}, {'receiver': 'untrusted'}, {'privateKey': 'untrusted'},
])
def test_proposal_edits_rejected(harness, change):
    h = harness()
    h.start()
    edits = {**h.owner.binding.proposal.model_dump(), **change}
    assert h.resume(edits=edits, allow_rejection=True) == []
    assert h.owner.delivery_attempts == h.owner.callback_count == 0
    check(h.owner, 'PENDING', 0)


@pytest.mark.parametrize('foreign', [Identity('bob', ALICE.scope), Identity('alice', 'other')])
def test_scope_isolation(harness, foreign):
    h = harness()
    h.start()
    h.identity = foreign
    h.resume(allow_rejection=True)
    assert h.owner.delivery_attempts == 0
    check(h.owner, 'PENDING', 0)


def test_wrong_interrupt(harness):
    h = harness()
    h.start()
    h.resume(interrupt_id='not-issued', allow_rejection=True)
    assert h.owner.delivery_attempts == 0
    check(h.owner, 'PENDING', 0)


def test_expiry(harness):
    h = harness()
    h.start()
    h.now = h.owner.binding.expires
    h.resume()
    assert h.owner.delivery_attempts == 0
    check(h.owner, 'PENDING', 0)


def test_changed_host_commitment(harness):
    h = harness()
    h.start()
    path = h.owner.directory / 'fixture.json'
    path.write_bytes(path.read_bytes() + b' ')
    h.resume()
    assert h.owner.delivery_attempts == 0
    check(h.owner, 'PENDING', 0)


def test_parallel_native_resumes(harness):
    h = harness()
    h.start()
    barrier = Barrier(2)

    def resume():
        barrier.wait(timeout=10)
        return h.resume(allow_rejection=True)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(resume) for _ in range(2)]
        events = [f.result(timeout=45) for f in results]
    assert any(any(e['type'] == 'RUN_FINISHED' for e in run) for run in events)
    assert h.owner.delivery_attempts == 1
    check(h.owner, 'ACKED', 1)


def test_real_after_commit_exit_and_passive_recovery(harness):
    h = harness(crash=True)
    h.start()
    successful(h.resume())
    assert h.owner.last_exit == 73
    assert h.owner.delivery_attempts == 1
    original = check(h.owner, 'UNKNOWN', 1)
    h.resume(allow_rejection=True)
    assert h.owner.delivery_attempts == 1
    assert check(h.owner, 'UNKNOWN', 1) == original
    h.now = h.owner.binding.expires + 100
    assert h.owner.reconcile() == 'ACKED'
    assert check(h.owner, 'ACKED', 1) == original
    assert h.owner.reconcile() == 'ACKED'
    assert h.owner.delivery_attempts == 1


@pytest.mark.parametrize('change', ['signature', 'nonce', 'time', 'missing'])
def test_passive_inspection_fails_closed(harness, change):
    h = harness(crash=True)
    h.start()
    successful(h.resume())
    assert h.owner.last_exit == 73
    original = check(h.owner, 'UNKNOWN', 1)[0]
    with closing(sqlite3.connect(h.owner.receiver)) as db, db:
        if change == 'signature':
            statement, signature = json.loads(original['receipt'])
            signature = ('A' if signature[0] != 'A' else 'B') + signature[1:]
            damaged = json.dumps([statement, signature], separators=(',', ':')).encode()
            db.execute('UPDATE atomic_receipts SET receipt=?', (damaged,))
        elif change == 'nonce':
            db.execute('UPDATE atomic_receipts SET nonce=?', ('wrong-nonce',))
        elif change == 'time':
            db.execute('UPDATE atomic_receipts SET verified_at=verified_at+1')
        else:
            db.execute('DELETE FROM atomic_receipts')
    before = rows(h.owner)
    assert h.owner.reconcile() == 'UNKNOWN'
    assert h.owner.reconcile() == 'UNKNOWN'
    assert rows(h.owner) == before
    assert h.owner.status()['receipt'] is None
    assert h.owner.delivery_attempts == 1
    assert len(before) == (0 if change == 'missing' else 1)


def test_missing_receiver_file_is_never_created_by_recovery(harness):
    h = harness(crash=True)
    h.start()
    successful(h.resume())
    assert h.owner.last_exit == 73
    check(h.owner, 'UNKNOWN', 1)
    h.owner.receiver.rename(h.owner.directory / 'offline.sqlite')
    assert h.owner.reconcile() == 'UNKNOWN'
    assert not h.owner.receiver.exists()
    assert h.owner.delivery_attempts == 1


def test_independent_disposable_fixtures(harness):
    a, b = harness(), harness()
    assert a.owner.directory != b.owner.directory
    assert a.owner.binding.config_digest != b.owner.binding.config_digest
    assert a.owner.binding.proposal.nonce != b.owner.binding.proposal.nonce
    assert a.owner.binding.proposal.policy_digest != b.owner.binding.proposal.policy_digest
    assert a.owner.binding.proposal.artifact_hash == digest(a.owner.binding.proposal.artifact.encode())
    check(a.owner, 'PENDING', 0)
    check(b.owner, 'PENDING', 0)
