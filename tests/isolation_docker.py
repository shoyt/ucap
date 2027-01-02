"""Disposable Docker tests for the approved bounded sources. No control plane access."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import launcher
import git_source

expected = {
    'ai-good': 'verified',
    'ai-bad': 'failed',
    'good': 'verified',
    'bad': 'failed',
    'contradictory': 'failed',
    'incomplete': 'insufficient',
    'unsupported': 'unsupported',
    'ucap': 'verified',
    'git-good': 'verified',
    'git-bad': 'failed',
}
catalog = launcher.decode(launcher.CATALOG.read_bytes())
image = launcher.runtime()
observed = {}
with launcher.slot() as directory:
    for fixture, state in expected.items():
        job = {'fixture': fixture, 'snapshotDigest': catalog[fixture]}
        result = launcher.evaluate(image, job, directory, lambda: True)
        lineage = {"source": git_source.descriptor(launcher.ROOT, fixture)} if fixture in git_source.FIXTURES else {}
        print(json.dumps({'image': image, **job, **result, **lineage}, sort_keys=True), flush=True)
        if any(row['outcome'] != state for row in result['observations']):
            raise AssertionError(f'Unexpected result for {fixture}')
        observed[fixture] = result
    if observed['contradictory'] != observed['bad']:
        raise AssertionError('A supplied claim changed the independent result')
    if any(directory.iterdir()):
        raise AssertionError('Attempt cleanup incomplete')
