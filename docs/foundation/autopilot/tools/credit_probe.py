"""Whether each rented-machine account still has credit: it starts one 1-core throwaway machine (daytona-small, ephemeral,
stops itself after 5 minutes) and deletes it at once. The provider shows no credit to an API key, and an account that is
out of credit still answers reads (account a4 on 14 Nov 2026: it lists and reports its quota, then refuses a machine with
"Organization is suspended: Depleted credits"), so a machine start is the only proof. About 2 seconds of one core each.

Run by the server repo's rented-machine Python (it holds the daytona module), from preflight.py:
  <venv python> credit_probe.py --secrets <folder with the key files> a5:key-5 a6:key-6

Prints one line per account: "<account> ok <seconds>" or "<account> refused <why>" or "<account> nokey"; a machine
whose delete failed prints "<account> undeleted <machine id>" as well. Never prints or logs a key.
Exit 0 when it ran (the lines say the rest), 3 bad usage.
"""
import sys
import time
from pathlib import Path


def main(argv):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except (AttributeError, OSError):
        pass
    if len(argv) < 3 or argv[0] != '--secrets':
        print(__doc__)
        return 3
    secrets = Path(argv[1])
    for spec in argv[2:]:
        name, _, keyfile = spec.partition(':')
        key = secrets / (keyfile or 'key-' + name.lstrip('a'))
        try:
            api_key = key.read_text(encoding='utf-8').strip()
        except OSError:
            api_key = ''
        if not api_key:
            print(f'{name} nokey', flush=True)
            continue
        sb = None
        t0 = time.time()
        try:
            from daytona import CreateSandboxFromSnapshotParams, Daytona, DaytonaConfig
            client = Daytona(DaytonaConfig(api_key=api_key))
            sb = client.create(CreateSandboxFromSnapshotParams(
                snapshot='daytona-small', ephemeral=True, auto_stop_interval=5,
                labels={'owner': 'shiru-bench', 'job': 'preflight-credit'}), timeout=180)
            print(f'{name} ok {time.time() - t0:.1f}', flush=True)
        except Exception as e:  # noqa: BLE001  (any refusal is the answer)
            why = (str(e).splitlines() or [''])[0][:200].replace(api_key, '<key>')
            print(f'{name} refused {type(e).__name__}: {why}', flush=True)
        finally:
            if sb is not None:
                try:
                    sb.delete()
                except Exception:  # noqa: BLE001
                    print(f'{name} undeleted {getattr(sb, "id", "?")}', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
