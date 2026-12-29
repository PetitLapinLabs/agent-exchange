import unittest
from pathlib import Path
import audit


class Checks(unittest.TestCase):
    def setUp(self):
        self.x = audit.load(Path(__file__).with_name("example"))

    def test_example(self):
        self.assertEqual(audit.check(self.x)["status"], "PASS")

    def test_declaration(self):
        import tempfile, shutil
        with tempfile.TemporaryDirectory() as tmp:
            root=shutil.copytree(self.x,Path(tmp)/"bag")
            (root/"bagit.txt").write_bytes(b"BagIt-Version: 0.97")
            with self.assertRaises(ValueError):
                audit.check(root)

    def test_tamper(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        f.write_bytes(b"x")
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_duplicate(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        m.write_bytes(m.read_bytes()*2)
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_traversal(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        m.write_text(m.read_text().replace("data/a","data/../a"))
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_absolute(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        m.write_text(m.read_text().replace("data/a","/data/a"))
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_extra(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        (f.parent/"b").write_bytes(b"x")
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_missing(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        f.rename(f.parent/"b")
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_encoding(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        m.write_bytes(b"\xff")
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_fetch(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        (x/"fetch.txt").touch()
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_hardlink(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        (f.parent/"b").hardlink_to(f)
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_symlink(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        try: (f.parent/"b").symlink_to(f)
        except OSError:
            from unittest.mock import patch
            import stat
            with patch.object(Path,"lstat",return_value=type("S",(),{"st_mode":stat.S_IFLNK})()):
                with self.assertRaises(ValueError): audit.kind(f)
            return
        with self.assertRaises(ValueError):
            audit.check(x)

    def test_sha512(self):
        x = self.x
        import tempfile, shutil
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        x=shutil.copytree(x,Path(d.name)/"bag")
        m=x/"manifest-sha256.txt"
        f=x/"data"/"a.txt"
        import hashlib
        (x/"manifest-sha512.txt").write_text(hashlib.sha512(b"abc").hexdigest()+"  data/a.txt\n")
        self.assertEqual(audit.check(x)["status"], "PASS")
