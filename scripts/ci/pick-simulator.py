# Print the UDID of an available simulator whose name matches argv[1] (a regular
# expression matched from the start, e.g. "iPhone", "iPad", "iPhone SE", ".*Pro Max").
# Prefers the newest iOS runtime; pass "oldest" as argv[2] for the oldest one installed.
import json
import re
import subprocess
import sys

want = re.compile(sys.argv[1])
oldest = len(sys.argv) > 2 and sys.argv[2] == "oldest"
devices = json.loads(subprocess.check_output(["xcrun", "simctl", "list", "devices", "available", "-j"]))["devices"]


def version(runtime):
    m = re.search(r"iOS-(\d+)-(\d+)", runtime)
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)


for runtime in sorted(devices, key=version, reverse=not oldest):
    if "iOS" not in runtime:
        continue
    for d in devices[runtime]:
        if want.match(d["name"]):
            v = version(runtime)
            # "<udid>" alone, or "<udid> <iOS version>" when asked for with "--with-version"
            print(d["udid"] + (f" {v[0]}.{v[1]}" if "--with-version" in sys.argv else ""))
            print(f"{d['name']} on {runtime.split('.')[-1]}", file=sys.stderr)
            sys.exit(0)
sys.exit(f"no simulator matching {sys.argv[1]} available")
