"""Provision only the preapproved synthetic Git source; never replace an existing store."""
import sys
import zlib
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import git_source
import launcher

try:
    for fixture in git_source.FIXTURES:
        git_source.provision(launcher.ROOT, git_source.descriptor(launcher.ROOT, fixture),
                             launcher.fixture(fixture.removeprefix("git-")), fixture)
except (OSError, ValueError, TypeError, KeyError, launcher.Refused, zlib.error):
    sys.exit("Cannot verify or provision the approved synthetic Git source.")
print("Approved synthetic Git source verified")
