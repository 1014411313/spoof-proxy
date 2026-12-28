import pathlib
import subprocess
import sys

root = pathlib.Path(__file__).resolve().parents[1]
script = root / 'scripts' / 'phase1-check.mjs'
result = subprocess.run(['node', str(script)], cwd=root, check=False)
sys.exit(result.returncode)
