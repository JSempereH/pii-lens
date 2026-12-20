"""`python -m pii_eval <command>`: dataset | run | report | calibrate."""

import sys


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "help"
    rest = sys.argv[2:]
    if cmd == "dataset":
        from . import dataset

        sys.argv = ["pii_eval dataset", *rest]
        dataset.main()
    elif cmd == "run":
        from . import run

        run.main(rest)
    elif cmd == "report":
        from . import report

        report.main(rest)
    elif cmd == "calibrate":
        from . import calibrate

        calibrate.main(rest)
    else:
        print("usage: python -m pii_eval {dataset|run|report|calibrate} [options]")
        raise SystemExit(0 if cmd == "help" else 2)


if __name__ == "__main__":
    main()
