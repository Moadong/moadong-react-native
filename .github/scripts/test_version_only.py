import unittest

from version_only import version_only


def files(version, build):
    return {
        "app.json": f'''{{"expo": {{
          "version": "{version}",
          "ios": {{"buildNumber": "{build}"}},
          "android": {{"versionCode": {build}, "package": "com.moadong.moadong"}}
        }}}}''',
        "ios/app/Info.plist": f"""<plist><dict>
            <key>CFBundleShortVersionString</key><string>{version}</string>
            <key>CFBundleVersion</key><string>{build}</string>
        </dict></plist>""",
        "ios/app.xcodeproj/project.pbxproj": (
            f"MARKETING_VERSION = {version};\nCURRENT_PROJECT_VERSION = {build};\n" * 2
        ),
    }


class VersionOnlyTest(unittest.TestCase):
    def setUp(self):
        self.base = files("1.8.0", 24)
        self.head = files("1.8.1", 25)

    def test_release_and_rebuild_skip_android(self):
        self.assertTrue(version_only(self.base, self.head))
        self.assertTrue(version_only(self.base, files("1.8.0", 25)))

    def test_other_changes_keep_android(self):
        for path, text in [
            ("app.json", self.head["app.json"].replace("com.moadong.moadong", "com.example")),
            ("ios/app/Info.plist", self.head["ios/app/Info.plist"].replace("dict>", "dict>\n")),
            ("ios/app.xcodeproj/project.pbxproj", "OTHER_SETTING = YES;"),
            ("app/index.tsx", "export default App;"),
        ]:
            with self.subTest(path=path):
                self.assertFalse(version_only(self.base, {**self.head, path: text}))

    def test_formatting_alone_keeps_android(self):
        self.assertFalse(version_only(self.base, {**self.base, "app.json": self.base["app.json"] + "\n"}))

    def test_android_only_mismatch_fails(self):
        self.head["app.json"] = self.head["app.json"].replace('"versionCode": 25', '"versionCode": 26')
        with self.assertRaises(ValueError):
            version_only(self.base, self.head)

    def test_inconsistent_numbers_fail(self):
        for path in self.head:
            with self.subTest(path=path), self.assertRaises(ValueError):
                version_only(self.base, {**self.head, path: self.base[path]})

    def test_one_stale_xcode_configuration_fails(self):
        path = "ios/app.xcodeproj/project.pbxproj"
        self.head[path] = self.head[path].replace("25", "24", 1)
        with self.assertRaises(ValueError):
            version_only(self.base, self.head)

    def test_reusing_build_number_fails(self):
        with self.assertRaises(ValueError):
            version_only(self.base, files("1.8.1", 24))
