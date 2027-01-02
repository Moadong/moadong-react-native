"""Check version-only PRs before installing Android build dependencies."""

import json
import os
import re
import subprocess
import sys

APP = "app.json"
PLIST = "ios/app/Info.plist"
PROJECT = "ios/app.xcodeproj/project.pbxproj"
FILES = {APP, PLIST, PROJECT}


def split_versions(files):
    config = json.loads(files[APP])
    expo = config["expo"]
    version = expo.pop("version")
    build = expo["android"].pop("versionCode")
    ios = {"buildNumber": expo["ios"].pop("buildNumber")}

    # Only mask the values. Changes to keys, other settings or files keep the build.
    plist, project = files[PLIST], files[PROJECT]
    for key in ("CFBundleShortVersionString", "CFBundleVersion"):
        pattern = rf"(<key>{key}</key>\s*<string>)([^<]*)(</string>)"
        ios[key] = [match[1] for match in re.findall(pattern, plist)]
        plist = re.sub(pattern, r"\1\3", plist)
    for key in ("MARKETING_VERSION", "CURRENT_PROJECT_VERSION"):
        pattern = rf"^([ \t]*{key} = )([^;\n]*);"
        ios[key] = [match[1] for match in re.findall(pattern, project, re.MULTILINE)]
        project = re.sub(pattern, r"\1;", project, flags=re.MULTILINE)
    return (json.dumps(config), plist, project), (version, build, ios)


def version_only(base, head):
    if set(base) != FILES or set(head) != FILES:
        return False
    before, old = split_versions(base)
    after, new = split_versions(head)
    if before != after or old == new:
        return False

    version, build, ios = new
    _, old_build, _ = old
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError(f"Invalid Expo version: {version}")
    if type(build) is not int or build <= old_build:
        raise ValueError(f"Android versionCode must exceed {old_build}: {build}")

    # Xcode stores one value for Debug and one for Release.
    expected = {
        "buildNumber": str(build),
        "CFBundleShortVersionString": [version],
        "CFBundleVersion": [str(build)],
        "MARKETING_VERSION": [version, version],
        "CURRENT_PROJECT_VERSION": [str(build), str(build)],
    }
    for key, value in expected.items():
        if ios[key] != value:
            raise ValueError(f"iOS {key}: expected {value}, got {ios[key]}")
    return True


def git(*args):
    return subprocess.check_output(["git", *args]).decode()


def check_pr(base):
    changes = git("diff", "--no-renames", "--name-only", "-z", base, "HEAD").split("\0")[:-1]
    if not changes or not set(changes) <= FILES or git("diff", "--summary", base, "HEAD"):
        return False
    before = {path: git("show", f"{base}:{path}") for path in FILES}
    after = {path: git("show", f"HEAD:{path}") for path in FILES}
    return version_only(before, after)


if __name__ == "__main__":
    only = check_pr(sys.argv[1])
    print("Version and build numbers verified. Skipping Android build." if only else "Running Android build.")
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"only={str(only).lower()}", file=output)
